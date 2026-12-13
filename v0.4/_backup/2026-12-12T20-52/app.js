'use strict';

// ================= 状态 =================
const stage = document.getElementById('stage');
const world = document.getElementById('world');
const edges = document.getElementById('edges');
const zoomLabel = document.getElementById('zoom');

const cards = [];
const links = [];       // { parent, child }
const groups = [];      // { id, members: [cardId] }
const selected = new Set();
let seq = 0;
let ROOT_ID = null;
let currentCanvas = null;
let editingId = null;
let mode = 'normal';            // normal | edit
let relMode = 'idle';           // idle | parent
let parentPick = null;
let view = { x: 0, y: 0, k: 1 };
let undoStack = [], redoStack = [];
const UNDO_LIMIT = 10;
let suppressHistory = false;
let gPending = 0, gPendingKey = null;
let saveTimer = null;
let IS_TAURI = !!window.__TAURI__;

const GAP_X = 76, GAP_Y = 18;
const TEXT_MAX_W = 520;

const cardById = (id) => cards.find(c => c.id === id) || null;
const groupOf = (id) => groups.find(g => g.members.indexOf(id) >= 0) || null;
function cardHeight(c) {
  if (!c) return 100;
  if (!c.el) return 100;
  let h = c.el.offsetHeight;
  if (!(h > 2)) h = c.type === 'image' ? (c.w / (c.ratio || 1)) : 44;
  return Math.round(h);
}

// ================= 视图 =================
function applyView() {
  world.style.transform = 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.k + ')';
  zoomLabel.textContent = Math.round(view.k * 100) + '%';
}
function screenToWorld(sx, sy) {
  const r = stage.getBoundingClientRect();
  return { x: (sx - r.left - view.x) / view.k, y: (sy - r.top - view.y) / view.k };
}
function screenRectOf(c) {
  const r = stage.getBoundingClientRect();
  const k = view.k, h = cardHeight(c);
  return {
    left: r.left + view.x + c.x * k,
    top: r.top + view.y + c.y * k,
    right: r.left + view.x + (c.x + c.w) * k,
    bottom: r.top + view.y + (c.y + h) * k
  };
}
function cardAtPoint(cx, cy, exclude) {
  let hit = null;
  for (const c of cards) {
    if (exclude && exclude.has(c.id)) continue;
    if (!c.el || c.el.style.display === 'none') continue;
    const q = screenRectOf(c);
    if (cx >= q.left && cx <= q.right && cy >= q.top && cy <= q.bottom) hit = c;
  }
  return hit;
}
function nearestCard(cx, cy, exclude, radius) {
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

// ================= 历史 =================
function snapshot() {
  return JSON.stringify({
    rootId: ROOT_ID,
    cards: cards.map(c => ({ id: c.id, type: c.type, x: c.x, y: c.y, w: c.w,
      text: c.text || '', src: c.src || null, ratio: c.ratio || 1, collapsed: !!c.collapsed })),
    links: links.map(l => ({ parent: l.parent, child: l.child })),
    groups: groups.map(g => ({ id: g.id, members: g.members.slice() }))
  });
}
function pushHistory() {
  if (suppressHistory) return;
  const s = snapshot();
  if (undoStack.length && undoStack[undoStack.length - 1] === s) return;
  undoStack.push(s);
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  redoStack.length = 0;
}
function restoreFrom(json) {
  const data = JSON.parse(json);
  suppressHistory = true;
  clearAll();
  seq = 0;
  for (const c of (data.cards || [])) {
    seq = Math.max(seq, c.id);
    cards.push({ id: c.id, type: c.type, x: c.x, y: c.y, w: c.w,
      text: c.text || '', src: c.src || null, ratio: c.ratio || 1, collapsed: !!c.collapsed });
  }
  for (const l of (data.links || [])) links.push({ parent: l.parent, child: l.child });
  for (const g of (data.groups || [])) groups.push({ id: g.id, members: g.members.slice() });
  ROOT_ID = data.rootId;
  for (const c of cards) (c.type === 'image' ? renderImage : renderText)(c);
  renderGroupsLayer(); refreshVisibility(); redrawEdges(); updateStatus();
  suppressHistory = false;
}
function undo() {
  if (!undoStack.length) return;
  redoStack.push(snapshot());
  restoreFrom(undoStack.pop());
  scheduleSave();
}
function redo() {
  if (!redoStack.length) return;
  undoStack.push(snapshot());
  restoreFrom(redoStack.pop());
  scheduleSave();
}
function clearAll() {
  for (const c of cards) if (c.el) c.el.remove();
  for (const g of groups) if (g.el) g.el.remove();
  cards.length = 0; links.length = 0; groups.length = 0;
  selected.clear(); editingId = null; mode = 'normal';
}
// ================= 渲染 =================
function renderText(card) {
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

  makeDraggable(el, card);

  world.appendChild(el);
  card.el = el; card.body = body;
  requestAnimationFrame(function () {
    card.w = el.offsetWidth;
    redrawEdges();
  });
}

function renderImage(card) {
  const el = document.createElement('div');
  el.className = 'card card-image';
  el.dataset.id = card.id;
  el.style.left = card.x + 'px';
  el.style.top = card.y + 'px';
  el.style.width = card.w + 'px';
  el.style.height = Math.round(card.w / (card.ratio || 1)) + 'px';

  const img = document.createElement('img');
  img.src = card.src;
  img.draggable = false;
  el.appendChild(img);

  makeDraggable(el, card);
  attachResize(el, card);

  world.appendChild(el);
  card.el = el;
  requestAnimationFrame(redrawEdges);
}

function renderGroupsLayer() {
  for (const g of groups) {
    if (!g.el) { g.el = document.createElement('div'); g.el.className = 'group'; world.appendChild(g.el); }
    positionGroup(g);
  }
}
function positionGroup(g) {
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

function anchorPoint(card, side) {
  const h = cardHeight(card);
  if (side === 'top') return { x: card.x + card.w / 2, y: card.y };
  if (side === 'bottom') return { x: card.x + card.w / 2, y: card.y + h };
  if (side === 'left') return { x: card.x, y: card.y + h / 2 };
  return { x: card.x + card.w, y: card.y + h / 2 };
}
function redrawEdges() {
  edges.innerHTML = '';
  for (const l of links) {
    const p = cardById(l.parent), c = cardById(l.child);
    if (!p || !c || !p.el || !c.el) continue;
    if (p.collapsed) continue;
    if (p.el.style.display === 'none' || c.el.style.display === 'none') continue;
    const a = anchorPoint(p, 'right');
    const b = anchorPoint(c, 'left');
    const midX = Math.round(Math.max(a.x + 24, Math.min(b.x - 24, (a.x + b.x) / 2)));
    const d = 'M ' + a.x + ' ' + a.y + ' L ' + midX + ' ' + a.y + ' L ' + midX + ' ' + b.y + ' L ' + b.x + ' ' + b.y;
    const hot = selected.has(l.parent) || selected.has(l.child);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke-linejoin', 'round');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke', hot ? '#7c9cff' : '#4a6b9c');
    path.setAttribute('stroke-width', hot ? '2.6' : '2');
    edges.appendChild(path);
  }
  const maxX = Math.max(2400, ...cards.map(function (c) { return c.x + c.w + 400; }));
  const maxY = Math.max(1600, ...cards.map(function (c) { return c.y + cardHeight(c) + 400; }));
  edges.setAttribute('width', maxX);
  edges.setAttribute('height', maxY);
}

// ================= 收起 =================
function descendantsOf(id) {
  const out = new Set();
  (function walk(pid) {
    for (const l of links) if (l.parent === pid && !out.has(l.child)) { out.add(l.child); walk(l.child); }
  })(id);
  return out;
}
function hiddenSet() {
  const hidden = new Set();
  for (const c of cards) if (c.collapsed) for (const d of descendantsOf(c.id)) hidden.add(d);
  return hidden;
}
function refreshVisibility() {
  const hidden = hiddenSet();
  for (const c of cards) {
    if (!c.el) continue;
    c.el.style.display = hidden.has(c.id) ? 'none' : '';
    const n = c.collapsed ? descendantsOf(c.id).size : 0;
    let badge = c.el.querySelector('.fold-badge');
    if (n > 0) {
      if (!badge) { badge = document.createElement('div'); badge.className = 'fold-badge'; c.el.appendChild(badge); }
      badge.textContent = '+' + n;
    } else if (badge) badge.remove();
  }
  redrawEdges();
}
// ================= 选中 / 编辑 =================
function refreshSelection() {
  for (const c of cards) if (c.el) c.el.classList.toggle('sel', selected.has(c.id));
}
function updateStatus() {
  const el = document.getElementById('status');
  if (!el) return;
  if (relMode === 'parent') {
    el.textContent = parentPick ? '连父子：再点一个当「子」' : '连父子：先点一个当「父」';
  } else {
    el.textContent = selected.size ? ('已选中 ' + selected.size + ' 个') : '未选中';
  }
  const bp = document.getElementById('btnParent');
  if (bp) bp.classList.toggle('on', relMode === 'parent');
}
function selectOnly(id) {
  selected.clear();
  if (id != null) selected.add(id);
  refreshSelection(); updateStatus();
}
function selectedCard() {
  if (!selected.size) return null;
  return cardById([...selected][0]);
}
function startEditing(card) {
  if (!card || !card.body || mode === 'edit') return;
  editingId = card.id;
  mode = 'edit';
  card.el.classList.add('editing');
  card.body.contentEditable = 'true';
  card.body.focus();
  const range = document.createRange();
  range.selectNodeContents(card.body);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges(); sel.addRange(range);

  function finish() {
    if (editingId !== card.id) return;
    const text = (card.body.innerText != null ? card.body.innerText : card.body.textContent) || '';
    if (text !== card.text) { pushHistory(); card.text = text; }
    editingId = null; mode = 'normal';
    card.el.classList.remove('editing');
    card.body.contentEditable = 'false';
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    card.w = card.el.offsetWidth;
    refreshVisibility(); redrawEdges(); scheduleSave();
  }
  card.body.addEventListener('blur', finish, { once: true });
  card.body.addEventListener('keydown', function (e) {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); card.body.blur(); }
    if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); }
  });
}

// ================= 拖动 / 换父级 =================
function affectedBy(id) {
  const set = new Set([id, ...descendantsOf(id)]);
  for (const nodeId of [...set]) {
    const g = groupOf(nodeId);
    if (!g) continue;
    for (const m of g.members) { set.add(m); for (const d of descendantsOf(m)) set.add(d); }
  }
  return set;
}
function reparent(childId, newParentId) {
  const child = cardById(childId), np = cardById(newParentId);
  if (!child || !np) return false;
  if (child.id === ROOT_ID) return false;
  if (childId === newParentId) return false;
  if (descendantsOf(childId).has(newParentId)) return false;
  if (links.some(function (l) { return l.child === childId && l.parent === newParentId; })) return false;
  pushHistory();
  for (let i = links.length - 1; i >= 0; i--) if (links[i].child === childId) links.splice(i, 1);
  links.push({ parent: newParentId, child: childId });

  const set = affectedBy(childId);
  const newX = np.x + np.w + 110;
  const newY = np.y + 20;
  const dx = newX - child.x, dy = newY - child.y;
  for (const id of set) {
    const c = cardById(id); if (!c) continue;
    c.x += dx; c.y += dy;
    if (c.el) { c.el.style.left = c.x + 'px'; c.el.style.top = c.y + 'px'; }
  }
  renderGroupsLayer(); refreshVisibility(); redrawEdges(); scheduleSave();
  return true;
}

function makeDraggable(el, card) {
  el.addEventListener('pointerdown', function (e) {
    if (e.button !== 0) return;
    if (e.target.classList.contains('grip')) return;
    if (onCardClickForRelation(card)) { e.preventDefault(); return; }
    if (editingId === card.id && e.target.tagName === 'DIV' && card.body.contains(e.target)) {
      // 编辑中点在文本上：继续编辑
      return;
    }
    if (editingId === card.id && card.body) card.body.blur();

    if (e.shiftKey) {
      if (selected.has(card.id)) selected.delete(card.id); else selected.add(card.id);
    } else if (!selected.has(card.id)) {
      selected.clear(); selected.add(card.id);
    }
    refreshSelection(); updateStatus();

    const freeMove = e.ctrlKey;
    const set = affectedBy(card.id);
    const start = { x: e.clientX, y: e.clientY };
    const origin = new Map([...set].map(function (id) {
      const c = cardById(id); return [id, { x: c.x, y: c.y }];
    }));
    let moved = false, lastX = start.x, lastY = start.y;
    const prevZ = el.style.zIndex;
    el.style.zIndex = 9999;

    function move(ev) {
      if (!moved && Math.abs(ev.clientX - start.x) + Math.abs(ev.clientY - start.y) < 4) return;
      if (!moved && freeMove) pushHistory();
      moved = true;
      lastX = ev.clientX; lastY = ev.clientY;
      if (!freeMove) return;
      const dx = (ev.clientX - start.x) / view.k;
      const dy = (ev.clientY - start.y) / view.k;
      for (const [id, o] of origin) {
        const c = cardById(id); if (!c) continue;
        c.x = o.x + dx; c.y = o.y + dy;
        if (c.el) { c.el.style.left = c.x + 'px'; c.el.style.top = c.y + 'px'; }
      }
      for (const g of groups) positionGroup(g);
      redrawEdges();
    }
    function up(ev) {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      el.style.zIndex = prevZ;
      if (!moved || freeMove) return;
      const exclude = new Set([card.id, ...descendantsOf(card.id)]);
      let target = cardAtPoint(lastX, lastY, exclude);
      if (!target) target = nearestCard(lastX, lastY, exclude, 90).card;
      if (target) reparent(card.id, target.id);
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
  el.addEventListener('dblclick', function () { if (card.type === 'text') startEditing(card); });
}

function attachResize(el, card) {
  const grip = document.createElement('div');
  grip.className = 'grip';
  grip.addEventListener('pointerdown', function (e) {
    e.stopPropagation(); e.preventDefault();
    pushHistory();
    const startX = e.clientX, startW = el.offsetWidth;
    function move(ev) {
      const w = Math.max(40, Math.round(startW + (ev.clientX - startX) / view.k));
      card.w = w;
      el.style.width = w + 'px';
      el.style.height = Math.round(w / (card.ratio || 1)) + 'px';
    }
    function up() {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      for (const g of groups) positionGroup(g);
      redrawEdges(); scheduleSave();
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
  el.appendChild(grip);
}
// ================= 关系操作 =================
function onCardClickForRelation(card) {
  if (relMode !== 'parent') return false;
  if (!parentPick) {
    parentPick = card.id;
    selectOnly(card.id);
    return true;
  }
  if (parentPick !== card.id) {
    pushHistory();
    links.push({ parent: parentPick, child: card.id });
    parentPick = null;
    selectOnly(null);
    relMode = 'idle';
    redrawEdges(); scheduleSave(); updateStatus();
  }
  return true;
}
function enterMode(next) {
  relMode = (relMode === next) ? 'idle' : next;
  parentPick = null;
  if (relMode !== 'idle') selectOnly(null);
  updateStatus();
}

function normalizeGroup(g) {
  const ids = new Set(g.members);
  const rep = g.members[0];
  for (let i = links.length - 1; i >= 0; i--) {
    if (ids.has(links[i].parent) && ids.has(links[i].child)) links.splice(i, 1);
  }
  const seen = new Set();
  for (let i = links.length - 1; i >= 0; i--) {
    const l = links[i];
    if (ids.has(l.child) && !ids.has(l.parent)) {
      if (seen.has(l.parent)) links.splice(i, 1);
      else { seen.add(l.parent); l.child = rep; }
    }
  }
}
function bindSelected() {
  if (selected.size < 2) { toast('先选中 2 个以上节点'); return; }
  pushHistory();
  const ids = [...selected];
  const touched = groups.filter(function (g) { return g.members.some(function (m) { return ids.indexOf(m) >= 0; }); });
  const merged = new Set(ids);
  for (const g of touched) for (const m of g.members) merged.add(m);
  for (const g of touched) { if (g.el) g.el.remove(); const i = groups.indexOf(g); if (i >= 0) groups.splice(i, 1); }
  const g = { id: 'g' + (++seq), members: [...merged] };
  groups.push(g);
  normalizeGroup(g);
  renderGroupsLayer(); redrawEdges(); scheduleSave();
  toast('已绑定 ' + merged.size + ' 个节点');
  selectOnly(null);
}
function unbindSelected() {
  if (!selected.size) { toast('先选中节点'); return; }
  pushHistory();
  const ids = [...selected];
  let n = 0;
  for (let i = groups.length - 1; i >= 0; i--) {
    if (groups[i].members.some(function (m) { return ids.indexOf(m) >= 0; })) {
      if (groups[i].el) groups[i].el.remove();
      groups.splice(i, 1); n++;
    }
  }
  redrawEdges(); scheduleSave();
  toast(n ? ('已解除 ' + n + ' 个绑定') : '没有绑定');
}
function unlinkSelected() {
  if (!selected.size) { toast('先选中节点'); return; }
  pushHistory();
  const ids = [...selected];
  let n = 0;
  for (let i = links.length - 1; i >= 0; i--) {
    if (ids.indexOf(links[i].parent) >= 0 || ids.indexOf(links[i].child) >= 0) { links.splice(i, 1); n++; }
  }
  refreshVisibility(); redrawEdges(); scheduleSave();
  toast(n ? ('已断开 ' + n + ' 条') : '没有连线');
}
function deleteSelected() {
  if (!selected.size) { toast('先选中节点'); return; }
  if (selected.has(ROOT_ID)) { toast('根节点不能删除'); return; }
  pushHistory();
  const ids = [...selected];
  for (const id of ids) { const c = cardById(id); if (c && c.el) c.el.remove(); }
  for (let i = cards.length - 1; i >= 0; i--) if (ids.indexOf(cards[i].id) >= 0) cards.splice(i, 1);
  for (let i = links.length - 1; i >= 0; i--) if (ids.indexOf(links[i].parent) >= 0 || ids.indexOf(links[i].child) >= 0) links.splice(i, 1);
  for (let i = groups.length - 1; i >= 0; i--) {
    groups[i].members = groups[i].members.filter(function (m) { return ids.indexOf(m) < 0; });
    if (groups[i].members.length < 2) { if (groups[i].el) groups[i].el.remove(); groups.splice(i, 1); }
  }
  selected.clear(); refreshSelection(); updateStatus(); refreshVisibility(); redrawEdges(); scheduleSave();
}
function toggleCollapse() {
  const c = selectedCard();
  if (!c) return;
  if (!descendantsOf(c.id).size) return;
  pushHistory();
  c.collapsed = !c.collapsed;
  refreshVisibility(); scheduleSave();
}

// ================= 移动 / 缩放 =================
function nudge(dx, dy) {
  const cur = selectedCard(); if (!cur) return;
  pushHistory();
  const set = affectedBy(cur.id);
  for (const id of set) {
    const c = cardById(id); if (!c) continue;
    c.x += dx; c.y += dy;
    if (c.el) { c.el.style.left = c.x + 'px'; c.el.style.top = c.y + 'px'; }
  }
  for (const g of groups) positionGroup(g);
  redrawEdges(); scheduleSave();
}
function scaleSelected(f) {
  const cur = selectedCard();
  if (!cur || cur.type !== 'image') return;
  pushHistory();
  const w = Math.max(40, Math.round(cur.w * f));
  cur.w = w;
  if (cur.el) { cur.el.style.width = w + 'px'; cur.el.style.height = Math.round(w / (cur.ratio || 1)) + 'px'; }
  for (const g of groups) positionGroup(g);
  redrawEdges(); scheduleSave();
}

// ================= 导航 =================
function spatialGo(dir) {
  const cur = selectedCard();
  if (!cur) { selectOnly(ROOT_ID); return; }
  const ox = cur.x + cur.w / 2, oy = cur.y + cardHeight(cur) / 2;
  let best = null, bestScore = Infinity;
  for (const c of cards) {
    if (c.id === cur.id) continue;
    const dx = (c.x + c.w / 2) - ox, dy = (c.y + cardHeight(c) / 2) - oy;
    let main, off;
    if (dir === 'left') { if (dx > -12) continue; main = -dx; off = Math.abs(dy); }
    else if (dir === 'right') { if (dx < 12) continue; main = dx; off = Math.abs(dy); }
    else if (dir === 'up') { if (dy > -12) continue; main = -dy; off = Math.abs(dx); }
    else { if (dy < 12) continue; main = dy; off = Math.abs(dx); }
    const score = main + off * 2.5;
    if (score < bestScore) { bestScore = score; best = c; }
  }
  if (best) selectOnly(best.id);
}
function locateRoot() {
  const r = cardById(ROOT_ID);
  if (!r || !r.el) return;
  view.k = 1;
  view.x = window.innerWidth / 2 - (r.x + r.w / 2);
  view.y = Math.max(60, window.innerHeight / 2 - (r.y + cardHeight(r) / 2));
  applyView();
}
function fitAll() {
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
// ================= 一键整理（叶序 tidy tree，单位 = 组） =================
function unitKeyOf(id) {
  const g = groupOf(id);
  return g ? 'G:' + g.id : 'N:' + id;
}
function layoutUnit(u) {
  if (!u.children.length) {
    u._top = u.cursor;
    u._bottom = u._top + u.h;
    u.cursor = u._bottom + GAP_Y;
    return;
  }
  for (const c of u.children) {
    c.cursor = u.cursor;
    layoutUnit(c);
    u.cursor = c.cursor;
  }
  const first = u.children[0];
  const last = u.children[u.children.length - 1];
  u._top = (first._top + last._bottom) / 2 - u.h / 2;
  u._bottom = Math.max(last._bottom, u._top + u.h);
}
function tidyLayout(scopeRootId) {
  if (!cards.length) return;
  pushHistory();

  const units = new Map();
  for (const c of cards) {
    const k = unitKeyOf(c.id);
    if (!units.has(k)) units.set(k, { key: k, members: [], children: [] });
    units.get(k).members.push(c);
  }
  for (const u of units.values()) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const m of u.members) {
      minX = Math.min(minX, m.x); minY = Math.min(minY, m.y);
      maxX = Math.max(maxX, m.x + m.w); maxY = Math.max(maxY, m.y + cardHeight(m));
    }
    u.x = minX; u.y = minY; u.w = maxX - minX; u.h = maxY - minY;
  }

  const seenEdge = new Set();
  for (const l of links) {
    const a = unitKeyOf(l.parent), b = unitKeyOf(l.child);
    if (a === b) continue;
    const pc = cardById(l.parent);
    if (pc && pc.collapsed) continue;
    const key = a + '>' + b;
    if (seenEdge.has(key)) continue;
    seenEdge.add(key);
    const ua = units.get(a), ub = units.get(b);
    if (ua && ub) ua.children.push(ub);
  }
  for (const u of units.values()) u.children.sort(function (a, b) { return a.y - b.y; });

  const childKeys = new Set();
  for (const u of units.values()) for (const c of u.children) childKeys.add(c.key);
  let roots;
  if (scopeRootId != null) {
    const su = units.get(unitKeyOf(scopeRootId));
    if (!su) return;
    roots = [su];
  } else {
    roots = [...units.values()].filter(function (u) { return !childKeys.has(u.key); });
  }

  const placed = new Set();
  function place(u, left) {
    if (placed.has(u.key)) return;
    placed.add(u.key);
    const dx = left - u.x, dy = u._top - u.y;
    for (const m of u.members) {
      m.x += dx; m.y += dy;
      if (m.el) { m.el.style.left = m.x + 'px'; m.el.style.top = m.y + 'px'; }
    }
    u.x = left; u.y = u._top;
    for (const c of u.children) place(c, left + u.w + GAP_X);
  }

  let cursor = 100;
  for (const r of roots) {
    r.cursor = cursor;
    layoutUnit(r);
    place(r, 100);
    cursor = r.cursor + GAP_Y * 2;
  }

  renderGroupsLayer(); redrawEdges(); scheduleSave();
}

// ================= 提示 =================
let toastTimer = null;
function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.style.cssText = 'position:fixed;left:50%;bottom:64px;transform:translateX(-50%);background:#242c3df0;border:1px solid #3a4560;color:#dfe6f5;padding:8px 14px;border-radius:9px;font-size:13px;z-index:99;pointer-events:none;transition:opacity .2s';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.opacity = '1';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.style.opacity = '0'; }, 1600);
}
// ================= 新建节点 =================
function addTextNode(x, y, text, parent) {
  pushHistory();
  const card = { id: ++seq, type: 'text', x: x, y: y, w: 64, text: text || '', collapsed: false };
  cards.push(card);
  renderText(card);
  if (parent) links.push({ parent: parent.id, child: card.id });
  refreshVisibility(); redrawEdges();
  return card;
}
function createChild() {
  const cur = selectedCard();
  if (!cur) return;
  const n = addTextNode(cur.x + cur.w + 110, cur.y, '', cur);
  selectOnly(n.id);
  startEditing(n);
}
function createSibling() {
  const cur = selectedCard();
  if (!cur) return;
  const p = (function () { const l = links.find(function (x) { return x.child === cur.id; }); return l ? cardById(l.parent) : null; })();
  if (!p) { createChild(); return; }
  const n = addTextNode(cur.x, cur.y + cardHeight(cur) + 40, '', p);
  selectOnly(n.id);
  startEditing(n);
}

// ================= 键盘 =================
window.addEventListener('keydown', function (e) {
  if (mode === 'edit') return;
  const tag = e.target && e.target.tagName;
  if (tag === 'INPUT') return;

  const mod = e.ctrlKey || e.metaKey;
  if (mod && (e.key === 'z' || e.key === 'Z')) {
    e.preventDefault();
    if (e.shiftKey) redo(); else undo();
    return;
  }
  if (mod && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].indexOf(e.key) >= 0) {
    e.preventDefault();
    const step = e.shiftKey ? 1 : 10;
    const map = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const d = map[e.key];
    nudge(d[0], d[1]);
    return;
  }
  if (mod) return;

  let handled = true;
  switch (e.key) {
    case 'Escape': selectOnly(null); break;
    case 'h': case 'ArrowLeft': spatialGo('left'); break;
    case 'l': case 'ArrowRight': spatialGo('right'); break;
    case 'j': case 'ArrowDown': spatialGo('down'); break;
    case 'k': case 'ArrowUp': spatialGo('up'); break;
    case 'Enter': startEditing(selectedCard()); break;
    case 'o': createSibling(); break;
    case 'Tab': createChild(); break;
    case 'x': case 'Delete': deleteSelected(); break;
    case 'H': nudge(-10, 0); break;
    case 'J': nudge(0, 10); break;
    case 'K': nudge(0, -10); break;
    case 'L': nudge(10, 0); break;
    case '=': case '+': scaleSelected(1.1); break;
    case '-': case '_': scaleSelected(1 / 1.1); break;
    case 'z': toggleCollapse(); break;
    case 'G': document.body.classList.toggle('show-groups'); break;
    case 'R': tidyLayout(null); break;
    case 'f': fitAll(); break;
    case 'g': {
      const now = Date.now();
      if (now - gPending < 600) { locateRoot(); gPending = 0; gPendingKey = null; }
      else { gPending = now; gPendingKey = 'g'; }
      break;
    }
    case 'r': {
      if (gPendingKey === 'g') {
        const cur = selectedCard();
        tidyLayout(cur ? cur.id : null);
        gPendingKey = null; gPending = 0;
      } else {
        tidyLayout(null);
      }
      break;
    }
    default: handled = false;
  }
  if (handled) e.preventDefault();
}, true);
// ================= 画布输入 =================
stage.addEventListener('contextmenu', function (e) { e.preventDefault(); });
stage.addEventListener('pointerdown', function (e) {
  if (e.target.closest('.card')) return;
  if (relMode !== 'idle') return;

  if (e.button === 0) { startMarquee(e); return; }
  if (e.button === 1 || e.button === 2) {
    stage.classList.add('panning');
    const sx = e.clientX, sy = e.clientY, vx = view.x, vy = view.y;
    function move(ev) { view.x = vx + ev.clientX - sx; view.y = vy + ev.clientY - sy; applyView(); }
    function up() {
      stage.classList.remove('panning');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
});
stage.addEventListener('wheel', function (e) {
  e.preventDefault();
  const r = stage.getBoundingClientRect();
  const mx = e.clientX - r.left, my = e.clientY - r.top;
  const before = { x: (mx - view.x) / view.k, y: (my - view.y) / view.k };
  const k = Math.min(2.5, Math.max(0.2, view.k * (e.deltaY < 0 ? 1.1 : 0.9)));
  view.k = k;
  view.x = mx - before.x * k;
  view.y = my - before.y * k;
  applyView();
}, { passive: false });

let marqueeEl = null;
function startMarquee(e) {
  if (marqueeEl) marqueeEl.remove();
  marqueeEl = document.createElement('div');
  marqueeEl.style.cssText = 'position:fixed;border:1px solid #7c9cff;background:#7c9cff22;z-index:50;pointer-events:none;border-radius:3px';
  document.body.appendChild(marqueeEl);
  const sx = e.clientX, sy = e.clientY;
  const w0 = screenToWorld(sx, sy);
  let moved = false;

  function move(ev) {
    if (!moved && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 4) return;
    moved = true;
    const x1 = Math.min(sx, ev.clientX), y1 = Math.min(sy, ev.clientY);
    marqueeEl.style.left = x1 + 'px'; marqueeEl.style.top = y1 + 'px';
    marqueeEl.style.width = Math.abs(ev.clientX - sx) + 'px';
    marqueeEl.style.height = Math.abs(ev.clientY - sy) + 'px';

    const w1 = screenToWorld(ev.clientX, ev.clientY);
    const minX = Math.min(w0.x, w1.x), maxX = Math.max(w0.x, w1.x);
    const minY = Math.min(w0.y, w1.y), maxY = Math.max(w0.y, w1.y);
    selected.clear();
    for (const c of cards) {
      const hit = c.x < maxX && c.x + c.w > minX && c.y < maxY && c.y + cardHeight(c) > minY;
      if (hit) selected.add(c.id);
      if (c.el) c.el.classList.toggle('sel', hit);
    }
    updateStatus();
  }
  function up(ev) {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    if (marqueeEl) { marqueeEl.remove(); marqueeEl = null; }
    if (!moved) { selected.clear(); refreshSelection(); updateStatus(); }
  }
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}
// ================= 工具栏动作 =================
function defaultParent() {
  const cur = selectedCard();
  return cur || cardById(ROOT_ID);
}
function addText() {
  const p = defaultParent();
  if (!p) return;
  const n = addTextNode(p.x + p.w + 110, p.y, '', p);
  selectOnly(n.id);
  startEditing(n);
}
function pickImage() { document.getElementById('file').click(); }
function insertImage(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  input.value = '';
  const reader = new FileReader();
  reader.onload = function () {
    const dataUrl = reader.result;
    const probe = new Image();
    probe.onload = function () {
      const p = defaultParent();
      if (!p) return;
      pushHistory();
      const card = { id: ++seq, type: 'image', x: p.x + p.w + 110, y: p.y, w: 380,
        src: dataUrl, ratio: probe.naturalWidth / probe.naturalHeight, collapsed: false };
      cards.push(card);
      renderImage(card);
      links.push({ parent: p.id, child: card.id });
      refreshVisibility(); redrawEdges(); scheduleSave();
      selectOnly(card.id);
    };
    probe.src = dataUrl;
  };
  reader.readAsDataURL(file);
}

// ================= 持久化 =================
function tauriCmd(cmd, args) {
  if (!IS_TAURI) return Promise.resolve(null);
  return window.__TAURI__.core.invoke(cmd, args || {});
}
function lsKey(name) { return 'node:canvas:' + name; }
function lsIndex() {
  try { return JSON.parse(localStorage.getItem('node:index') || '[]'); } catch (e) { return []; }
}
function serialize() {
  return JSON.stringify({
    version: 1,
    rootId: ROOT_ID,
    view: { x: view.x, y: view.y, k: view.k },
    cards: cards.map(function (c) {
      return { id: c.id, type: c.type, x: c.x, y: c.y, w: c.w,
        text: c.text || '', src: c.src || null, ratio: c.ratio || 1, collapsed: !!c.collapsed };
    }),
    links: links.map(function (l) { return { parent: l.parent, child: l.child }; }),
    groups: groups.map(function (g) { return { id: g.id, members: g.members.slice() }; })
  });
}
function scheduleSave() {
  if (!currentCanvas) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(doSave, 600);
}
function doSave() {
  if (!currentCanvas) return;
  const payload = serialize();
  const name = currentCanvas;
  if (IS_TAURI) {
    tauriCmd('save_canvas', { name: name, json: payload }).catch(function (e) { toast('保存失败: ' + e); });
  } else {
    try {
      localStorage.setItem(lsKey(name), payload);
      const idx = lsIndex();
      if (idx.indexOf(name) < 0) { idx.push(name); localStorage.setItem('node:index', JSON.stringify(idx)); }
    } catch (e) { toast('浏览器存储已满'); }
  }
}
async function listCanvases() {
  if (IS_TAURI) return await tauriCmd('list_canvases');
  return lsIndex();
}
async function loadCanvas(name) {
  const raw = IS_TAURI ? await tauriCmd('load_canvas', { name: name }) : localStorage.getItem(lsKey(name));
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

let listNames = [];
async function refreshList() {
  listNames = (await listCanvases()) || [];
  const box = document.getElementById('canvasList');
  if (!listNames.length) {
    currentCanvas = '笔记 1';
    createEmptyCanvas();
    await doSave();
    listNames = ['笔记 1'];
  }
  if (box) {
    box.innerHTML = listNames.map(function (n) {
      return '<div class="item ' + (n === currentCanvas ? 'on' : '') + '" onclick="openCanvas(\'' + n.replace(/'/g, '') + '\')">' +
        '<span class="dot"></span>' + escapeHtml(n) + '</div>';
    }).join('');
  }
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
  });
}
async function openCanvas(name) {
  if (!name) return;
  if (currentCanvas && currentCanvas !== name) doSave();
  currentCanvas = name;
  localStorage.setItem('node:last', name);
  const data = await loadCanvas(name);
  if (data) restoreFrom(JSON.stringify(data));
  else createEmptyCanvas();
  if (data && data.view) { view = data.view; applyView(); }
  refreshList(); updateStatus();
}
function createEmptyCanvas() {
  suppressHistory = true;
  clearAll();
  seq = 0;
  view = { x: 0, y: 0, k: 1 };
  const root = addTextNode(340, 120, '根节点\n\n双击改名。新建的节点默认挂在根节点下面。', null);
  ROOT_ID = root.id;
  applyView(); locateRoot();
  suppressHistory = false;
  setTimeout(function () { view = { x: 0, y: 0, k: 1 }; locateRoot(); }, 0);
}
async function newCanvas() {
  doSave();
  let i = listNames.length + 1, name = '笔记 ' + i;
  while (listNames.indexOf(name) >= 0) { i++; name = '笔记 ' + i; }
  currentCanvas = name;
  createEmptyCanvas();
  await doSave();
  listNames.push(name);
  refreshList();
}
async function renameCanvas() {
  if (!currentCanvas) return;
  const next = prompt('新名字：', currentCanvas);
  if (!next || next === currentCanvas) return;
  const old = currentCanvas;
  doSave();
  currentCanvas = next;
  await doSave();
  if (IS_TAURI) await tauriCmd('delete_canvas', { name: old });
  else { localStorage.removeItem(lsKey(old)); }
  refreshList();
}
async function removeCanvas() {
  if (!currentCanvas) return;
  if (!confirm('删除「' + currentCanvas + '」？')) return;
  const name = currentCanvas;
  if (IS_TAURI) await tauriCmd('delete_canvas', { name: name });
  else localStorage.removeItem(lsKey(name));
  currentCanvas = null;
  refreshList();
}
async function openVault() {
  if (IS_TAURI) await tauriCmd('open_vault');
  else toast('浏览器模式下没有文件夹');
}

// ================= 启动 =================
async function boot() {
  applyView();
  try {
    const vp = await tauriCmd('vault_path');
    const el = document.getElementById('vaultPath');
    if (vp && el) el.textContent = vp;
  } catch (e) {}
  await refreshList();
  const last = localStorage.getItem('node:last');
  const name = listNames.indexOf(last) >= 0 ? last : listNames[0];
  await openCanvas(name);
  setInterval(scheduleSave, 15000);
}
boot();
