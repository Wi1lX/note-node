// 动作层：一次操作里“改数据 + 重渲染 + 存盘”的完整编排。
//
// 放在渲染层之上、输入层之下：
//   render 只画，input 只收事件，actions 决定“一次点击到底发生了什么”。
// 拖动和缩放手柄也挂在这里，因为拖动松手可能换父级（那是结构改动，不只是视觉）。

import { cards, links, groups, selected, view, state, cardById, pushHistory, snapshot, undoStack, redoStack } from './state.js';
import { descendantsOf, affectedBy, childLinkOf, hasDirectLink, normalizeGroup } from './graph.js';
import { cardHeight } from './measure.js';
import {
  renderText, renderImage, renderGroupsLayer, positionGroup, applyPositions,
  redrawEdges, refreshVisibility, refreshSelection, updateStatus, selectOnly, selectedCard, startEditing,
  cardAtPoint, nearestCard,
} from './render.js';
import { scheduleSave, toast } from './io.js';
import { tidyLayout } from './layout.js';

// ================= 新建节点 =================
export function addTextNode(x, y, text, parent) {
  pushHistory();
  const card = { id: ++state.seq, type: 'text', x: x, y: y, w: 64, text: text || '', collapsed: false };
  cards.push(card);
  renderText(card);
  attachDrag(card.el, card);
  if (parent) links.push({ parent: parent.id, child: card.id });
  refreshVisibility(); redrawEdges();
  return card;
}

export function createChild() {
  const cur = selectedCard();
  if (!cur) return;
  const n = addTextNode(cur.x + cur.w + 110, cur.y, '', cur);
  selectOnly(n.id);
  startEditing(n);
}

export function createSibling() {
  const cur = selectedCard();
  if (!cur) return;
  const l = childLinkOf(cur.id);
  const p = l ? cardById(l.parent) : null;
  if (!p) { createChild(); return; }
  const n = addTextNode(cur.x, cur.y + cardHeight(cur) + 40, '', p);
  selectOnly(n.id);
  startEditing(n);
}

export function defaultParent() {
  const cur = selectedCard();
  return cur || cardById(state.ROOT_ID);
}

// ================= 删除 / 关系 =================
export function deleteSelected() {
  if (!selected.size) { toast('先选中节点'); return; }
  if (selected.has(state.ROOT_ID)) { toast('根节点不能删除'); return; }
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

export function bindSelected() {
  if (selected.size < 2) { toast('先选中 2 个以上节点'); return; }
  pushHistory();
  const ids = [...selected];
  const touched = groups.filter(function (g) { return g.members.some(function (m) { return ids.indexOf(m) >= 0; }); });
  const merged = new Set(ids);
  for (const g of touched) for (const m of g.members) merged.add(m);
  for (const g of touched) { if (g.el) g.el.remove(); const i = groups.indexOf(g); if (i >= 0) groups.splice(i, 1); }
  const g = { id: 'g' + (++state.seq), members: [...merged] };
  groups.push(g);
  normalizeGroup(g);
  renderGroupsLayer(); redrawEdges(); scheduleSave();
  toast('已绑定 ' + merged.size + ' 个节点');
  selectOnly(null);
}

export function unbindSelected() {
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

export function unlinkSelected() {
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

// ================= 换父级 =================
export function reparent(childId, newParentId) {
  const child = cardById(childId), np = cardById(newParentId);
  if (!child || !np) return false;
  if (child.id === state.ROOT_ID) return false;
  if (childId === newParentId) return false;
  if (descendantsOf(childId).has(newParentId)) return false;
  if (hasDirectLink(newParentId, childId)) return false;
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

// ================= 连父子模式 =================
export function enterMode(next) {
  state.relMode = (state.relMode === next) ? 'idle' : next;
  state.parentPick = null;
  if (state.relMode !== 'idle') selectOnly(null);
  updateStatus();
}

export function onCardClickForRelation(card) {
  if (state.relMode !== 'parent') return false;
  if (!state.parentPick) {
    state.parentPick = card.id;
    selectOnly(card.id);
    return true;
  }
  if (state.parentPick !== card.id) {
    pushHistory();
    links.push({ parent: state.parentPick, child: card.id });
    state.parentPick = null;
    selectOnly(null);
    state.relMode = 'idle';
    redrawEdges(); scheduleSave(); updateStatus();
  }
  return true;
}

// ================= 移动 / 缩放 =================
export function nudge(dx, dy) {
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

export function scaleSelected(f) {
  const cur = selectedCard();
  if (!cur || cur.type !== 'image') return;
  pushHistory();
  const w = Math.max(40, Math.round(cur.w * f));
  cur.w = w;
  if (cur.el) { cur.el.style.width = w + 'px'; cur.el.style.height = Math.round(w / (cur.ratio || 1)) + 'px'; }
  for (const g of groups) positionGroup(g);
  redrawEdges(); scheduleSave();
}

export function toggleCollapse() {
  const c = selectedCard();
  if (!c) return;
  if (!descendantsOf(c.id).size) return;
  pushHistory();
  c.collapsed = !c.collapsed;
  refreshVisibility(); scheduleSave();
}

// ================= 一键整理 =================
export function runTidy(scopeId) {
  if (!cards.length) return;
  pushHistory();
  const ok = tidyLayout(cards, links, groups, cardHeight, scopeId);
  if (!ok) return;
  applyPositions();
  renderGroupsLayer(); redrawEdges(); scheduleSave();
}

// ================= 撤销 / 重做 =================
export function restoreFrom(json) {
  const data = JSON.parse(json);
  state.suppressHistory = true;
  clearAll();
  state.seq = 0;
  for (const c of (data.cards || [])) {
    state.seq = Math.max(state.seq, c.id);
    cards.push({ id: c.id, type: c.type, x: c.x, y: c.y, w: c.w,
      text: c.text || '', src: c.src || null, ratio: c.ratio || 1, collapsed: !!c.collapsed });
  }
  for (const l of (data.links || [])) links.push({ parent: l.parent, child: l.child });
  for (const g of (data.groups || [])) groups.push({ id: g.id, members: g.members.slice() });
  state.ROOT_ID = data.rootId;
  for (const c of cards) {
    if (c.type === 'image') { renderImage(c); attachResize(c.el, c); }
    else renderText(c);
    attachDrag(c.el, c);
  }
  renderGroupsLayer(); refreshVisibility(); redrawEdges(); updateStatus();
  state.suppressHistory = false;
}

export function undo() {
  if (!undoStack.length) return;
  redoStack.push(snapshot());
  restoreFrom(undoStack.pop());
  scheduleSave();
}

export function redo() {
  if (!redoStack.length) return;
  undoStack.push(snapshot());
  restoreFrom(redoStack.pop());
  scheduleSave();
}

export function clearAll() {
  for (const c of cards) if (c.el) c.el.remove();
  for (const g of groups) if (g.el) g.el.remove();
  cards.length = 0; links.length = 0; groups.length = 0;
  selected.clear(); state.editingId = null; state.mode = 'normal';
}

// ================= 卡片上的指针交互 =================
export function attachDrag(el, card) {
  el.addEventListener('pointerdown', function (e) {
    if (e.button !== 0) return;
    if (e.target.classList.contains('grip')) return;
    if (onCardClickForRelation(card)) { e.preventDefault(); return; }
    if (state.editingId === card.id && e.target.tagName === 'DIV' && card.body.contains(e.target)) {
      return; // 编辑中点在文本上：继续编辑
    }
    if (state.editingId === card.id && card.body) card.body.blur();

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

export function attachResize(el, card) {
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
