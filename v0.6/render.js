// 视图层：坐标换算、命中检测、卡片/组/连线渲染、选中态。只画，不绑交互。
import { cards, links, groups, selected, view, state, cardById } from './state.js';
import { cardHeight } from './measure.js';
import { descendantsOf, hiddenSet, childLinkOf } from './graph.js';
import { scheduleSave, loadAsset } from './io.js';
import { withHistory } from './history.js';

const stage = document.getElementById('stage');
const world = document.getElementById('world');
const edges = document.getElementById('edges');
const zoomLabel = document.getElementById('zoom');
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const rect = () => stage.getBoundingClientRect();

// ---------- 视图变换 ----------
export function applyView() {
  world.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.k})`;
  zoomLabel.textContent = Math.round(view.k * 100) + '%';
}

export function screenToWorld(sx, sy) {
  const r = rect();
  return { x: (sx - r.left - view.x) / view.k, y: (sy - r.top - view.y) / view.k };
}

export function screenRectOf(c) {
  const r = rect(), k = view.k;
  return {
    left: r.left + view.x + c.x * k,
    top: r.top + view.y + c.y * k,
    right: r.left + view.x + (c.x + c.w) * k,
    bottom: r.top + view.y + (c.y + cardHeight(c)) * k,
  };
}

export function cardAtPoint(cx, cy, exclude) {
  let hit = null;
  for (const c of cards) {
    if (exclude && exclude.has(c.id)) continue;
    if (!c.el || c.el.style.display === 'none') continue;
    const q = screenRectOf(c);
    if (cx >= q.left && cx <= q.right && cy >= q.top && cy <= q.bottom) hit = c;
  }
  return hit;
}

export function nearestCard(cx, cy, exclude, radius) {
  let best = null, bestD = Infinity;
  for (const c of cards) {
    if (exclude && exclude.has(c.id)) continue;
    if (!c.el || c.el.style.display === 'none') continue;
    const q = screenRectOf(c);
    const d = Math.hypot(Math.max(q.left - cx, 0, cx - q.right), Math.max(q.top - cy, 0, cy - q.bottom));
    if (d < bestD) { bestD = d; best = c; }
  }
  return { card: best, dist: Math.round(bestD) };
}

// ---------- 卡片 ----------
function cardShell(card, cls) {
  const el = document.createElement('div');
  el.className = 'card ' + cls;
  el.dataset.id = card.id;
  el.style.left = card.x + 'px';
  el.style.top = card.y + 'px';
  world.appendChild(el);
  card.el = el;
  return el;
}

/** 文字宽度兜底估算（中文按 13px/字，最长 520）。 */
export function estimateTextWidth(text) {
  return Math.max(60, Math.min(520, 24 + String(text == null ? '' : text).length * 13));
}

export function renderText(card) {
  const el = cardShell(card, 'card-text');
  const body = document.createElement('div');
  body.className = 'body-text';
  body.textContent = card.text || '';
  body.contentEditable = 'false';
  el.appendChild(body);
  card.body = body;

  // 键盘监听只绑一次（以前每次编辑都加一个，Tab 会插两倍空格）
  body.addEventListener('keydown', e => {
    if (state.editingId !== card.id) return;
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); body.blur(); }
    else if (e.key === 'Tab' && !e.isComposing) { e.preventDefault(); document.execCommand('insertText', false, '  '); }
  });

  requestAnimationFrame(() => {
    const w = el.offsetWidth;
    card.w = w > 4 ? w : estimateTextWidth(card.text);   // 量不到也不能是 0
    redrawEdges();
  });
}

export function renderImage(card) {
  const el = cardShell(card, 'card-image');
  el.style.width = card.w + 'px';
  el.style.height = Math.round(card.w / (card.ratio || 1)) + 'px';
  const img = document.createElement('img');
  img.src = card.src;
  if (/^assets\//.test(card.src || '')) {
    loadAsset(card.src).then(url => { if (url && url !== card.src) img.src = url; }).catch(() => {});
  }
  img.draggable = false;
  el.appendChild(img);
  requestAnimationFrame(redrawEdges);
}

/** 把数据层 x/y 刷到屏幕；只写真正变了的卡片。 */
export function applyPositions() {
  for (const c of cards) {
    if (!c.el || (c._px === c.x && c._py === c.y)) continue;
    c._px = c.x; c._py = c.y;
    c.el.style.left = c.x + 'px';
    c.el.style.top = c.y + 'px';
  }
}

// ---------- 绑定组 ----------
export function renderGroupsLayer() {
  for (const g of groups) {
    if (!g.el) { g.el = document.createElement('div'); g.el.className = 'group'; world.appendChild(g.el); }
    positionGroup(g);
  }
}

export function positionGroup(g) {
  const members = g.members.map(cardById).filter(m => m && m.el);
  if (!members.length) { if (g.el) g.el.style.display = 'none'; return; }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const m of members) {
    minX = Math.min(minX, m.x); minY = Math.min(minY, m.y);
    maxX = Math.max(maxX, m.x + m.w); maxY = Math.max(maxY, m.y + cardHeight(m));
  }
  g.el.style.display = '';
  Object.assign(g.el.style, {
    left: minX - 10 + 'px', top: minY - 10 + 'px',
    width: maxX - minX + 20 + 'px', height: maxY - minY + 20 + 'px',
  });
  let label = g.el.querySelector('.group-label');
  if (!label) { label = document.createElement('div'); label.className = 'group-label'; g.el.appendChild(label); }
  label.textContent = `${Math.round(maxX - minX)} × ${Math.round(maxY - minY)}（${g.members.length} 个）`;
}

// ---------- 连线 ----------
function anchorPoint(card, side) {
  const h = cardHeight(card), w = card.w > 0 ? card.w : 220;
  if (side === 'top') return { x: card.x + w / 2, y: card.y };
  if (side === 'bottom') return { x: card.x + w / 2, y: card.y + h };
  if (side === 'left') return { x: card.x, y: card.y + h / 2 };
  return { x: card.x + w, y: card.y + h / 2 };
}

// 一帧最多画一次；path 按 key 复用，只改 d 和颜色
let edgeFrame = 0;
const edgePaths = new Map();

export function redrawEdges() {
  if (edgeFrame) return;
  edgeFrame = requestAnimationFrame(() => { edgeFrame = 0; drawEdges(); });
}

function drawEdges() {
  const seen = new Set();
  for (const l of links) {
    const p = cardById(l.parent), c = cardById(l.child);
    if (!p || !c || !p.el || !c.el || p.collapsed) continue;
    if (p.el.style.display === 'none' || c.el.style.display === 'none') continue;
    const a = anchorPoint(p, 'right'), b = anchorPoint(c, 'left');
    const reach = Math.max(30, Math.round(Math.abs(b.x - a.x) * 0.5));
    const d = `M ${a.x} ${a.y} C ${Math.round(a.x + reach)} ${a.y}, ${Math.round(b.x - reach)} ${b.y}, ${b.x} ${b.y}`;
    const hot = selected.has(l.parent) || selected.has(l.child);
    const key = l.parent + '>' + l.child;
    let path = edgePaths.get(key);
    if (!path) {
      path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke-linejoin', 'round');
      path.setAttribute('stroke-linecap', 'round');
      edges.appendChild(path);
      edgePaths.set(key, path);
    }
    path.setAttribute('d', d);
    path.setAttribute('stroke', hot ? '#7c9cff' : '#4a6b9c');
    path.setAttribute('stroke-width', hot ? '2.6' : '2');
    seen.add(key);
  }
  for (const [key, path] of [...edgePaths]) {
    if (!seen.has(key)) { path.remove(); edgePaths.delete(key); }
  }
  edges.setAttribute('width', Math.max(2400, ...cards.map(c => c.x + c.w + 400)));
  edges.setAttribute('height', Math.max(1600, ...cards.map(c => c.y + cardHeight(c) + 400)));
}

// ---------- 可见性 ----------
export function refreshVisibility() {
  const hidden = hiddenSet();
  if (state.focusId != null && !cardById(state.focusId)) { state.focusId = null; state.focusView = null; }
  let inFocus = null;
  if (state.focusId != null) { inFocus = descendantsOf(state.focusId); inFocus.add(state.focusId); }
  for (const c of cards) {
    if (!c.el) continue;
    const hide = hidden.has(c.id) || (inFocus != null && !inFocus.has(c.id));
    c.el.style.display = hide ? 'none' : '';
    const n = c.collapsed ? descendantsOf(c.id).size : 0;
    let badge = c.el.querySelector('.fold-badge');
    if (n > 0) {
      if (!badge) { badge = document.createElement('div'); badge.className = 'fold-badge'; c.el.appendChild(badge); }
      badge.textContent = '+' + n;
    } else if (badge) badge.remove();
  }
  redrawEdges();
}

// ---------- 选中 / 状态 ----------
export function refreshSelection() {
  for (const c of cards) if (c.el) c.el.classList.toggle('sel', selected.has(c.id));
}

export function updateStatus() {
  const el = document.getElementById('status');
  if (!el) return;
  el.textContent = state.relMode === 'parent'
    ? (state.parentPick ? '连父子：再点一个当「子」' : '连父子：先点一个当「父」')
    : (selected.size ? `已选中 ${selected.size} 个` : '未选中');
  if (state.focusId != null) {
    const f = cardById(state.focusId);
    const t = f ? String(f.text || '').split('\n')[0].trim().slice(0, 12) : '';
    el.textContent += ` · 聚焦：${t || '节点'}（zb 退出）`;
  }
  const bp = document.getElementById('btnParent');
  if (bp) bp.classList.toggle('on', state.relMode === 'parent');
}

export function selectOnly(id) {
  selected.clear();
  if (id != null) selected.add(id);
  refreshSelection(); updateStatus();
}

export function selectedCard() {
  return selected.size ? cardById([...selected][0]) : null;
}

/** 聚焦路径条：全部 / 根 … / 当前节点，点哪一级跳哪一级。 */
export function renderCrumbs() {
  const bar = document.getElementById('crumb');
  if (!bar) return;
  if (state.focusId == null) { bar.hidden = true; bar.innerHTML = ''; return; }
  const chain = [];
  let cur = cardById(state.focusId), guard = 0;
  while (cur && guard++ < 500) {
    chain.unshift(cur);
    const l = childLinkOf(cur.id);
    cur = l ? cardById(l.parent) : null;
  }
  const label = c => {
    const t = String(c.text || '').split('\n')[0].trim();
    return esc(t.length > 14 ? t.slice(0, 14) + '…' : (t || '未命名'));
  };
  bar.innerHTML = '<button data-focus="none">全部</button>' +
    chain.map(c => `<span class="crumb-sep">/</span><button data-focus="${c.id}">${label(c)}</button>`).join('');
  bar.hidden = false;
}

// ---------- 编辑 ----------
let afterEditHook = null;
export function setAfterEditHook(fn) { afterEditHook = fn; }

export function startEditing(card) {
  if (!card || !card.body || state.mode === 'edit') return;
  state.editingId = card.id;
  state.mode = 'edit';
  card.el.classList.add('editing');
  card.body.contentEditable = 'true';
  card.body.focus();
  const range = document.createRange();
  range.selectNodeContents(card.body);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges(); sel.addRange(range);

  card.body.addEventListener('blur', function finish() {
    if (state.editingId !== card.id) return;
    const text = (card.body.innerText != null ? card.body.innerText : card.body.textContent) || '';
    if (text !== card.text) {
      withHistory('编辑文字', () => {
        card.text = text;
        card.w = card.el.offsetWidth;
        if (afterEditHook) afterEditHook(card);
      });
    }
    state.editingId = null; state.mode = 'normal';
    card.el.classList.remove('editing');
    card.body.contentEditable = 'false';
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    card.w = card.el.offsetWidth;
    refreshVisibility(); redrawEdges();
    ensureVisible(card);
    scheduleSave();
  }, { once: true });
}

// ---------- 视图定位 ----------
export function centerOnCard(card) {
  if (!card || !card.el) return false;
  const r = rect();
  view.x = r.width / 2 - (card.x + card.w / 2) * view.k;
  view.y = r.height / 2 - (card.y + cardHeight(card) / 2) * view.k;
  applyView();
  return true;
}

export function locateRoot() {
  return centerOnCard(cardById(state.focusId != null ? state.focusId : state.ROOT_ID));
}

export function locateNewest() {
  let newest = null;
  for (const c of cards) if (!newest || c.id > newest.id) newest = c;
  return centerOnCard(newest);
}

/** 最小位移让节点完整可见；已在视野里就不动。 */
export function ensureVisible(card, pad) {
  if (!card || !card.el) return false;
  const p = pad == null ? 24 : pad, r = rect(), q = screenRectOf(card);
  let dx = 0, dy = 0;
  if (q.left < r.left + p) dx = (r.left + p) - q.left;
  else if (q.right > r.right - p) dx = (r.right - p) - q.right;
  if (q.top < r.top + p) dy = (r.top + p) - q.top;
  else if (q.bottom > r.bottom - p) dy = (r.bottom - p) - q.bottom;
  if (!dx && !dy) return false;
  view.x += dx; view.y += dy;
  applyView();
  return true;
}

export function fitAll() {
  if (!cards.length) return;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const c of cards) {
    minX = Math.min(minX, c.x); minY = Math.min(minY, c.y);
    maxX = Math.max(maxX, c.x + c.w); maxY = Math.max(maxY, c.y + cardHeight(c));
  }
  const pad = 100, w = maxX - minX + pad * 2, h = maxY - minY + pad * 2;
  view.k = Math.min(1.4, Math.min(window.innerWidth / w, window.innerHeight / h));
  view.x = (window.innerWidth - (maxX - minX) * view.k) / 2 - minX * view.k;
  view.y = (window.innerHeight - (maxY - minY) * view.k) / 2 - minY * view.k;
  applyView();
}
