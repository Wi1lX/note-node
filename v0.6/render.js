// 视图层：世界坐标 ↔ 屏幕坐标、命中检测、卡片/组/连线渲染、选中态与提示。
//
// 这一层只负责“把数据画出来”，不绑定交互。
// 拖动/缩放把手的挂载在 actions.js（那里才知道换父级、推撤销要做什么），
// 这样依赖方向是 actions → render，不会互相 import。

import { cards, links, groups, selected, view, state, cardById } from './state.js';
import { cardHeight } from './measure.js';
import { descendantsOf, hiddenSet, childLinkOf } from './graph.js';
import { scheduleSave, loadAsset } from './io.js';
import { withHistory } from './history.js';

const stage = document.getElementById('stage');
const world = document.getElementById('world');
const edges = document.getElementById('edges');
const zoomLabel = document.getElementById('zoom');

// ---------- 视图变换 ----------
export function applyView() {
  world.style.transform = 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.k + ')';
  zoomLabel.textContent = Math.round(view.k * 100) + '%';
}

export function screenToWorld(sx, sy) {
  const r = stage.getBoundingClientRect();
  return { x: (sx - r.left - view.x) / view.k, y: (sy - r.top - view.y) / view.k };
}

export function screenRectOf(c) {
  const r = stage.getBoundingClientRect();
  const k = view.k, h = cardHeight(c);
  return {
    left: r.left + view.x + c.x * k,
    top: r.top + view.y + c.y * k,
    right: r.left + view.x + (c.x + c.w) * k,
    bottom: r.top + view.y + (c.y + h) * k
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
    const dx = Math.max(q.left - cx, 0, cx - q.right);
    const dy = Math.max(q.top - cy, 0, cy - q.bottom);
    const d = Math.hypot(dx, dy);
    if (d < bestD) { bestD = d; best = c; }
  }
  return { card: best, dist: Math.round(bestD) };
}

// ---------- 卡片 ----------
export function renderText(card) {
  const el = document.createElement('div');
  el.className = 'card card-text';
  el.dataset.id = card.id;
  el.style.left = card.x + 'px';
  el.style.top = card.y + 'px';

  const body = document.createElement('div');
  body.className = 'body-text';
  body.textContent = card.text || '';
  body.contentEditable = 'false';
  el.appendChild(body);

  // 键盘监听只绑这一次（以前每次进编辑都绑一个、从不移除，
  // 编辑过两次的节点按一次 Tab 会插 4 个空格）。
  body.addEventListener('keydown', function (e) {
    if (state.editingId !== card.id) return;
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); body.blur(); return; }
    if (e.key === 'Tab' && !e.isComposing) {
      e.preventDefault();
      document.execCommand('insertText', false, '  ');
    }
  });

  world.appendChild(el);
  card.el = el; card.body = body;
  requestAnimationFrame(function () {
    const w = el.offsetWidth;
    // 量不到（隐藏/未排版）时用文字长度估算，绝不留 0：宽度为 0 会把整棵树压成一条竖线
    card.w = w > 4 ? w : estimateTextWidth(card.text);
    redrawEdges();
  });
}

/** 文字宽度兜底估算（中文按 13px/字，最长 520）。 */
export function estimateTextWidth(text) {
  const n = String(text == null ? '' : text).length;
  return Math.max(60, Math.min(520, 24 + n * 13));
}

export function renderImage(card) {
  const el = document.createElement('div');
  el.className = 'card card-image';
  el.dataset.id = card.id;
  el.style.left = card.x + 'px';
  el.style.top = card.y + 'px';
  el.style.width = card.w + 'px';
  el.style.height = Math.round(card.w / (card.ratio || 1)) + 'px';

  const img = document.createElement('img');
  img.src = card.src;
  // JSON 里存的是 assets/xxx 时，Tauri 下要读文件转成 dataURL；浏览器直接当相对路径用
  if (/^assets\//.test(card.src || '')) {
    loadAsset(card.src).then(function (url) { if (url && url !== card.src) img.src = url; }).catch(function () {});
  }
  img.draggable = false;
  el.appendChild(img);

  world.appendChild(el);
  card.el = el;
  requestAnimationFrame(redrawEdges);
}

/** 把数据层的 x/y 刷到屏幕上（一键整理之后用）。
 *  只写真正变了的卡片：500 节点时一次整理通常只有几张动。 */
export function applyPositions() {
  for (const c of cards) {
    if (!c.el) continue;
    if (c._px === c.x && c._py === c.y) continue;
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
  const members = g.members.map(cardById).filter(function (m) { return m && m.el; });
  if (!members.length) { if (g.el) g.el.style.display = 'none'; return; }
  g.el.style.display = '';
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const m of members) {
    minX = Math.min(minX, m.x); minY = Math.min(minY, m.y);
    maxX = Math.max(maxX, m.x + m.w); maxY = Math.max(maxY, m.y + cardHeight(m));
  }
  g.el.style.left = (minX - 10) + 'px';
  g.el.style.top = (minY - 10) + 'px';
  g.el.style.width = (maxX - minX + 20) + 'px';
  g.el.style.height = (maxY - minY + 20) + 'px';
  let label = g.el.querySelector('.group-label');
  if (!label) { label = document.createElement('div'); label.className = 'group-label'; g.el.appendChild(label); }
  label.textContent = Math.round(maxX - minX) + ' × ' + Math.round(maxY - minY) + '（' + g.members.length + ' 个）';
}

// ---------- 连线 ----------
function anchorPoint(card, side) {
  const h = cardHeight(card);
  const w = card.w > 0 ? card.w : 220;
  if (side === 'top') return { x: card.x + w / 2, y: card.y };
  if (side === 'bottom') return { x: card.x + w / 2, y: card.y + h };
  if (side === 'left') return { x: card.x, y: card.y + h / 2 };
  return { x: card.x + w, y: card.y + h / 2 };
}

// 连线：一帧最多画一次（拖动时 pointermove 很密），path 元素按 key 复用，
// 只改 d 和颜色，不重建。500 条边从"每帧创建 500 个元素"降到"改 500 个属性"。
let edgeFrame = 0;
const edgePaths = new Map();   // 'parent>child' -> <path>

export function redrawEdges() {
  if (edgeFrame) return;
  edgeFrame = requestAnimationFrame(function () {
    edgeFrame = 0;
    drawEdges();
  });
}

function drawEdges() {
  const seen = new Set();
  for (const l of links) {
    const p = cardById(l.parent), c = cardById(l.child);
    if (!p || !c || !p.el || !c.el) continue;
    if (p.collapsed) continue;
    if (p.el.style.display === 'none' || c.el.style.display === 'none') continue;
    const a = anchorPoint(p, 'right');
    const b = anchorPoint(c, 'left');
    // 贝塞尔：两端控制点沿水平方向伸出，保证线从卡片右侧「平着」出来、左侧「平着」进去。
    // 子节点在父节点左边时（手动拖过），控制点方向跟着翻，避免线自己打个圈。
    const reach = Math.max(30, Math.round(Math.abs(b.x - a.x) * 0.5));
    const c1x = Math.round(a.x + reach);
    const c2x = Math.round(b.x - reach);
    const d = 'M ' + a.x + ' ' + a.y +
      ' C ' + c1x + ' ' + a.y + ', ' + c2x + ' ' + b.y + ', ' + b.x + ' ' + b.y;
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

  // 已经不存在的连接，把 path 摘掉
  for (const [key, path] of [...edgePaths]) {
    if (seen.has(key)) continue;
    path.remove();
    edgePaths.delete(key);
  }

  const maxX = Math.max(2400, ...cards.map(function (c) { return c.x + c.w + 400; }));
  const maxY = Math.max(1600, ...cards.map(function (c) { return c.y + cardHeight(c) + 400; }));
  edges.setAttribute('width', maxX);
  edges.setAttribute('height', maxY);
}

// ---------- 折叠后的可见性 ----------
export function refreshVisibility() {
  const hidden = hiddenSet();
  // 聚焦模式：只显示聚焦节点和它的后代
  if (state.focusId != null && !cardById(state.focusId)) {
    state.focusId = null;
    state.focusView = null;
  }
  let inFocus = null;
  if (state.focusId != null) {
    inFocus = descendantsOf(state.focusId);
    inFocus.add(state.focusId);
  }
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

// ---------- 选中/状态 ----------
export function refreshSelection() {
  for (const c of cards) if (c.el) c.el.classList.toggle('sel', selected.has(c.id));
}

/** 聚焦路径条：全部 / 根 … / 当前节点，点哪一级就跳到哪一级。 */
export function renderCrumbs() {
  const bar = document.getElementById('crumb');
  if (!bar) return;
  if (state.focusId == null) {
    bar.hidden = true;
    bar.innerHTML = '';
    return;
  }
  const chain = [];
  let cur = cardById(state.focusId);
  let guard = 0;
  while (cur && guard++ < 500) {
    chain.unshift(cur);
    const l = childLinkOf(cur.id);
    cur = l ? cardById(l.parent) : null;
  }
  const esc = function (s) {
    return String(s || '').replace(/[&<>"]/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
    });
  };
  const label = function (c) {
    const t = String(c.text || '').split('\n')[0].trim();
    return esc(t.length > 14 ? t.slice(0, 14) + '…' : (t || '未命名'));
  };
  bar.innerHTML = '<button data-focus="none">全部</button>' +
    chain.map(function (c) {
      return '<span class="crumb-sep">/</span><button data-focus="' + c.id + '">' + label(c) + '</button>';
    }).join('');
  bar.hidden = false;
}

export function updateStatus() {
  const el = document.getElementById('status');
  if (!el) return;
  if (state.relMode === 'parent') {
    el.textContent = state.parentPick ? '连父子：再点一个当「子」' : '连父子：先点一个当「父」';
  } else {
    el.textContent = selected.size ? ('已选中 ' + selected.size + ' 个') : '未选中';
  }
  if (state.focusId != null) {
    const f = cardById(state.focusId);
    const t = f ? String(f.text || '').split('\n')[0].trim().slice(0, 12) : '';
    el.textContent += ' · 聚焦：' + (t || '节点') + '（zb 退出）';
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
  if (!selected.size) return null;
  return cardById([...selected][0]);
}

// ---------- 编辑 ----------
// actions 在启动时注入：文字提交后顺手整理父级子树。
// 用钩子而不是 import actions，避免 render → actions 的循环依赖。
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

  function finish() {
    if (state.editingId !== card.id) return;
    const text = (card.body.innerText != null ? card.body.innerText : card.body.textContent) || '';
    if (text !== card.text) {
      withHistory('编辑文字', function () {
        card.text = text;
        card.w = card.el.offsetWidth;   // 文字改了宽度也会变，一起记进这一步
        if (afterEditHook) afterEditHook(card);   // 让 actions 顺手整理一下父级子树
      });
    }
    state.editingId = null; state.mode = 'normal';
    card.el.classList.remove('editing');
    card.body.contentEditable = 'false';
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    card.w = card.el.offsetWidth;
    refreshVisibility(); redrawEdges();
    ensureVisible(card);      // 整理可能把它挪走，拉回视野（已在视野内则不动）
    scheduleSave();
  }
  card.body.addEventListener('blur', finish, { once: true });
}

// ---------- 视图定位 ----------
// 居中要以 #stage 为坐标系，不是 window：
// stage 左边让出了 228px 侧边栏，用 window.innerWidth/2 会偏右。
export function centerOnCard(card) {
  if (!card || !card.el) return false;
  const r = stage.getBoundingClientRect();
  const k = view.k;
  view.x = r.width / 2 - (card.x + card.w / 2) * k;
  view.y = r.height / 2 - (card.y + cardHeight(card) / 2) * k;
  applyView();
  return true;
}

export function locateRoot() {
  const id = state.focusId != null ? state.focusId : state.ROOT_ID;
  return centerOnCard(cardById(id));
}

/** 跳到最新的节点（id 最大的那个）并居中。 */
export function locateNewest() {
  let newest = null;
  for (const c of cards) {
    if (!newest || c.id > newest.id) newest = c;
  }
  return centerOnCard(newest);
}

/**
 * 让节点完整出现在可视区里；已经在里面就一动不动。
 * 只做最小位移（碰到哪边补哪边），不居中。
 */
export function ensureVisible(card, pad) {
  if (!card || !card.el) return false;
  const p = pad == null ? 24 : pad;
  const r = stage.getBoundingClientRect();
  const q = screenRectOf(card);
  let dx = 0, dy = 0;
  if (q.left < r.left + p) dx = (r.left + p) - q.left;
  else if (q.right > r.right - p) dx = (r.right - p) - q.right;
  if (q.top < r.top + p) dy = (r.top + p) - q.top;
  else if (q.bottom > r.bottom - p) dy = (r.bottom - p) - q.bottom;
  if (!dx && !dy) return false;
  view.x += dx;
  view.y += dy;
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
  const pad = 100;
  const w = maxX - minX + pad * 2, h = maxY - minY + pad * 2;
  const k = Math.min(1.4, Math.min(window.innerWidth / w, window.innerHeight / h));
  view.k = k;
  view.x = (window.innerWidth - (maxX - minX) * k) / 2 - minX * k;
  view.y = (window.innerHeight - (maxY - minY) * k) / 2 - minY * k;
  applyView();
}
