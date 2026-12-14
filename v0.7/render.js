// 视图层：坐标换算、命中检测、卡片/组/连线渲染、选中态。只画，不绑交互。
import { cards, links, groups, selected, view, state, cardById } from './state.js';
import { cardHeight, AUTO_WIDTH_MAX, ONE_CHAR_WIDTH } from './measure.js';
import { renderMarkdown } from './markdown.js';
import { enhanceMarkdown } from './md-enhance.js';
import { descendantsOf, hiddenSet, childLinkOf, isGroupRep } from './graph.js';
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
  const badge = document.createElement('div');
  badge.className = 'group-rep-badge';
  badge.textContent = '组代表';
  badge.title = '组代表：组外父子关系只连接这个节点';
  el.appendChild(badge);
  return el;
}

/** 文字宽度兜底估算（中文按 13px/字，最长 520）。 */
export function estimateTextWidth(text) {
  return Math.max(60, Math.min(520, 24 + String(text == null ? '' : text).length * 13));
}

/**
 * 文字节点自动调宽（只在节点属性 wManual=false 时生效）：
 *   - 宽度完全由内容决定：内容变多/变少，宽度跟着增/减，上限 30 字（AUTO_WIDTH_MAX），下限 1 个字
 *   - 手动拖过宽度后 wManual=true，从此不再自动
 *   - 始终按 Markdown 源码的行宽量（不看渲染后的样式），用 pre-wrap 的隐形卡片量
 * 量宽用一个挂在 body 下、class 完全一致的隐形卡片，保证内边距/边框/字号和真卡片一样；
 * 之前在 .card-text 外面量少了 28px 内边距，所以总差两个字换行。
 */
export function autoWidthText(card, text) {
  if (!card || card.type !== 'text' || card.wManual) return false;
  if (card.w > AUTO_WIDTH_MAX + 1) return false;   // 超过 30 字的（历史数据）不再自动
  const source = text != null ? text : card.text;
  let target;
  if (!String(source || '').trim()) {
    target = ONE_CHAR_WIDTH;                       // 清空后收回到一个字
  } else {
    const probe = document.createElement('div');
    probe.className = 'card card-text editing';
    probe.style.cssText = 'position:absolute;left:-99999px;top:0;width:max-content;max-width:none;visibility:hidden;';
    const inner = document.createElement('div');
    inner.className = 'body-text';
    inner.textContent = String(source);
    probe.appendChild(inner);
    document.body.appendChild(probe);
    const natural = Math.ceil(probe.offsetWidth) + 2;   // +2px 取整余量，避免最后一个字被挤到下一行
    probe.remove();
    target = Math.max(ONE_CHAR_WIDTH, Math.min(AUTO_WIDTH_MAX, natural));
  }
  if (Math.abs(target - card.w) < 1) return false;
  card.w = target;
  if (card.el) card.el.style.width = target + 'px';
  return true;
}

export function renderText(card) {
  const el = cardShell(card, 'card-text');
  // 宽度是固定值（可拖拽），文字按宽度自动换行、高度随内容长
  const w = card.w > 4 ? card.w : estimateTextWidth(card.text);
  card.w = w;
  el.style.width = w + 'px';
  const body = document.createElement('div');
  body.className = 'body-text';
  body.innerHTML = renderMarkdown(card.text || '');
  enhanceMarkdown(body);
  body.contentEditable = 'false';
  el.appendChild(body);
  card.body = body;

  body.addEventListener('keydown', e => {
    if (state.editingId !== card.id) return;
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); body.blur(); return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'b' || k === 'i' || k === 'e' || k === 'k') { e.preventDefault(); wrapMarkdownSelection(body, k); return; }
      if (e.key === 'Enter') { e.preventDefault(); body.blur(); return; }
    }
    if (e.key === 'Tab' && !e.isComposing) { e.preventDefault(); document.execCommand('insertText', false, '  '); }
  });

  // 边打字边按内容调宽（条件：从未手动调宽 且 宽度未超过 30 字），不用等退出编辑
  body.addEventListener('input', () => {
    if (state.editingId !== card.id) return;
    const src = body.innerText != null && body.innerText !== '' ? body.innerText : body.textContent;
    autoWidthText(card, src);
  });

  requestAnimationFrame(redrawEdges);
}

/** 编辑态下的 Markdown 格式快捷键：Ctrl/⌘+B/I/E(行内代码)/K(链接)。 */
function wrapMarkdownSelection(body, key) {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return false;
  const range = sel.getRangeAt(0);
  if (!body.contains(range.commonAncestorContainer)) return false;
  const specs = {
    b: { before: '**', after: '**', select: 'text' },
    i: { before: '*', after: '*', select: 'text' },
    e: { before: '`', after: '`', select: 'text' },
    k: { before: '[', after: '](url)', select: 'url' },
  };
  const spec = specs[key];
  if (!spec) return false;
  const text = range.toString();
  document.execCommand('insertText', false, spec.before + text + spec.after);
  const s = window.getSelection();
  if (!s || !s.rangeCount || typeof s.modify !== 'function') return true;
  if (spec.select === 'url') {
    for (let i = 0; i < 4; i++) s.modify('move', 'backward', 'character');
    for (let i = 0; i < 3; i++) s.modify('extend', 'forward', 'character');
  } else {
    for (let i = 0; i < spec.after.length; i++) s.modify('move', 'backward', 'character');
    if (text) for (let i = 0; i < text.length; i++) s.modify('extend', 'backward', 'character');
  }
  return true;
}

/** 把 Markdown 源码重新渲染进卡片正文（编辑结束 / 撤销重做时用）。 */
export function refreshTextBody(card) {
  if (card && card.body) {
    card.body.innerHTML = renderMarkdown(card.text || '');
    enhanceMarkdown(card.body);
  }
}

export function renderImage(card) {
  const el = cardShell(card, 'card-image');
  card._domSrc = card.src;
  card._domTitle = (card.title || '') + (card.titleShow ? '\u0001' : '');
  el.style.width = card.w + 'px';
  if (card.title && card.titleShow) {
    const t = document.createElement('div');
    t.className = 'img-title';
    t.textContent = card.title;
    el.appendChild(t);
  }
  const img = document.createElement('img');
  img.src = card.src;
  if (/^(png|assets)\//.test(card.src || '')) {
    loadAsset(card.src).then(url => { if (url && url !== card.src) img.src = url; }).catch(() => {});
  }
  img.style.height = Math.round(card.w / (card.ratio || 1)) + 'px';
  img.draggable = false;
  el.appendChild(img);
  requestAnimationFrame(redrawEdges);
}

/** 把数据层 x/y 刷到屏幕；只写真正变了的卡片。 */
export function applyPositions() {
  for (const c of cards) {
    if (!c.el) continue;
    c.el.style.left = c.x + 'px';
    c.el.style.top = c.y + 'px';
  }
}

// ---------- 绑定组 ----------
export function renderGroupsLayer() {
  for (const c of cards) if (c.el) c.el.classList.toggle('is-group-rep', isGroupRep(c.id));
  for (const g of groups) {
    if (!g.el) { g.el = document.createElement('div'); g.el.className = 'group'; world.appendChild(g.el); }
    positionGroup(g);
  }
}

export function positionGroup(g) {
  const members = g.members.map(cardById).filter(m => m && m.el);
  if (!members.length) { if (g.el) g.el.style.display = 'none'; return; }
  const visible = members.filter(m => m.el.style.display !== 'none');
  if (!visible.length) { if (g.el) g.el.style.display = 'none'; return; }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const m of visible) {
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
  // 组框跟随成员可见性：整组被折叠藏住时一并隐藏，手动模式也能立即生效
  for (const g of groups) if (g.el) positionGroup(g);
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
  card.body.textContent = card.text || '';   // 编辑时显示 Markdown 源码
  card.body.contentEditable = 'true';
  card.body.focus();
  const range = document.createRange();
  range.selectNodeContents(card.body);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges(); sel.addRange(range);

  card.body.addEventListener('blur', function finish() {
    if (state.editingId !== card.id) return;
    try {
      const raw = card.body.innerText != null && card.body.innerText !== ''
        ? card.body.innerText : card.body.textContent;
      const text = raw || '';
      if (text !== card.text) {
        withHistory('编辑文字', () => {
          card.text = text;
          if (afterEditHook) afterEditHook(card);
        });
      }
    } catch (err) {
      console.error('edit commit failed', err);
    } finally {
      // 无论提交是否出错，都要退出编辑态并把 Markdown 渲染出来
      state.editingId = null; state.mode = 'normal';
      card.el.classList.remove('editing');
      card.body.contentEditable = 'false';
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      card.body.innerHTML = renderMarkdown(card.text || '');
      enhanceMarkdown(card.body);
      refreshVisibility(); redrawEdges();
      ensureVisible(card);
      scheduleSave();
    }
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
