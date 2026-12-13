// 动作层：一次操作里“改数据 + 重渲染 + 存盘”的完整编排。
//
// 每个会改数据的动作都用 withHistory 包住：它负责在开始时给数据拍“前像”，
// 结束时 diff 出变化量交给 history.js。所以这里不再手工 pushHistory。
//
// 放在渲染层之上、输入层之下：
//   render 只画，input 只收事件，actions 决定“一次点击到底发生了什么”。

import { cards, links, groups, selected, view, state, cardById, groupOf } from './state.js';
import { descendantsOf, affectedBy, childLinkOf, hasDirectLink, normalizeGroup } from './graph.js';
import { cardHeight } from './measure.js';
import {
  renderText, renderImage, renderGroupsLayer, positionGroup, applyPositions,
  redrawEdges, refreshVisibility, refreshSelection, updateStatus, selectOnly, selectedCard, startEditing,
  cardAtPoint, nearestCard, setAfterEditHook, centerOnCard, ensureVisible,
  screenRectOf, applyView, renderCrumbs, estimateTextWidth,
} from './render.js';
import { scheduleSave, toast, renameCanvasFile, cancelScheduledSave } from './io.js';
import { tidyLayout } from './layout.js';
import { settings } from './settings.js';
import {
  withHistory, begin, end,
  undo as histUndo, redo as histRedo, configureHistory,
} from './history.js';

// ================= 自动整理 =================
// 全画布重排（不做局部）：局部排容易和旁边没参与的子树压在一起。
// 只在"自动模式"下由动作触发；手动模式里除了 R 键，一律不整理。
// 不记历史：它总是在调用方的事务里执行，撤销时和那个动作一起回退。
export function isAutoMode() { return settings.mode !== 'manual'; }

function layoutNow(scopeId) {
  if (!cards.length) return false;
  // 先记住锚点（选中的、否则根）在屏幕上的位置；排完之后把它按回原位，
  // 这样整理只重排节点，不会把整个视野甩到别处（"画面乱跑"就是这个）。
  const anchor = selectedCard() || cardById(state.ROOT_ID);
  const before = (anchor && anchor.el) ? screenRectOf(anchor) : null;

  const ok = tidyLayout(cards, links, groups, cardHeight, scopeId == null ? null : scopeId, { mode: settings.layout });
  if (!ok) return false;
  applyPositions();
  renderGroupsLayer();
  redrawEdges();

  if (anchor && before) {
    const after = screenRectOf(anchor);
    view.x += before.left - after.left;
    view.y += before.top - after.top;
    applyView();
  }
  return true;
}

/** 自动模式：动作后整理；手动模式：什么都不做。 */
function autoTidy() {
  if (isAutoMode()) layoutNow(null);
}

// ================= 新建节点 =================
export function addTextNode(x, y, text, parent) {
  return withHistory('新建节点', function () {
    const card = { id: ++state.seq, type: 'text', x: x, y: y, w: 64, text: text || '', collapsed: false };
    cards.push(card);
    renderText(card);
    attachDrag(card.el, card);
    if (parent) links.push({ parent: parent.id, child: card.id });
    refreshVisibility(); redrawEdges();
    if (parent) {
      card.w = card.el.offsetWidth;   // 立刻量宽度，否则整理会用旧值算位置
      autoTidy();
    }
    return card;
  });
}

/** 子节点落点：父节点右侧一列，纵向排到已有子节点下面（避免叠在一起）。 */
export function childDropPoint(parent) {
  let y = parent.y;
  for (const l of links) {
    if (l.parent !== parent.id) continue;
    const c = cardById(l.child);
    if (c) y = Math.max(y, c.y + cardHeight(c) + 40);
  }
  return { x: parent.x + parent.w + 110, y: y };
}

/** 落一张图片节点（dataURL 已就绪，宽高比由调用方探好）。 */
export function addImageNode(parent, dataUrl, ratio, atY) {
  return withHistory('插入图片', function () {
    const p = parent || cardById(state.ROOT_ID);
    const card = {
      id: ++state.seq, type: 'image',
      x: p.x + p.w + 110, y: (atY == null ? p.y : atY),
      w: 380, src: dataUrl, ratio: ratio || 1, collapsed: false,
    };
    cards.push(card);
    renderImage(card);
    attachResize(card.el, card);
    attachDrag(card.el, card);
    links.push({ parent: p.id, child: card.id });
    refreshVisibility(); redrawEdges();
    autoTidy();
    scheduleSave();
    return card;
  });
}

export function createChild() {
  const cur = selectedCard();
  if (!cur) return;
  withHistory('新建子节点', function () {
    const at = childDropPoint(cur);   // 落在已有子节点下方，手动模式下也不会一上来就叠住
    const n = addTextNode(at.x, at.y, '', cur);
    selectOnly(n.id);
    centerOnCard(n);        // 新建后直接居中到它，免得落在视野边角
    startEditing(n);
  });
}

export function createSibling() {
  const cur = selectedCard();
  if (!cur) return;
  const l = childLinkOf(cur.id);
  const p = l ? cardById(l.parent) : null;
  if (!p) { createChild(); return; }
  withHistory('新建同级节点', function () {
    const n = addTextNode(cur.x, cur.y + cardHeight(cur) + 40, '', p);
    selectOnly(n.id);
    centerOnCard(n);
    startEditing(n);
  });
}

export function defaultParent() {
  const cur = selectedCard();
  if (cur) return cur;
  if (state.focusId != null) return cardById(state.focusId);
  return cardById(state.ROOT_ID);
}

// ================= 删除 / 关系 =================
export function deleteSelected() {
  if (!selected.size) { toast('先选中节点'); return; }
  if (selected.has(state.ROOT_ID)) { toast('根节点不能删除'); return; }
  withHistory('删除节点', function () {
    const ids = [...selected];
    for (const id of ids) {
      const c = cardById(id);
      if (c && c.el) c.el.remove();
      const i = cards.findIndex(x => x.id === id);
      if (i >= 0) cards.splice(i, 1);
    }
    for (let i = links.length - 1; i >= 0; i--) {
      if (ids.indexOf(links[i].parent) >= 0 || ids.indexOf(links[i].child) >= 0) links.splice(i, 1);
    }
    for (let i = groups.length - 1; i >= 0; i--) {
      groups[i].members = groups[i].members.filter(function (m) { return ids.indexOf(m) < 0; });
      if (groups[i].members.length < 2) { if (groups[i].el) groups[i].el.remove(); groups.splice(i, 1); }
    }
    selected.clear(); refreshSelection(); updateStatus(); refreshVisibility(); redrawEdges(); scheduleSave();
    // 聚焦的节点被删了 → 退回全局视角
    if (state.focusId != null && !cardById(state.focusId)) {
      state.focusId = null; state.focusView = null; renderCrumbs();
    }
  });
}

export function bindSelected() {
  if (selected.size < 2) { toast('先选中 2 个以上节点'); return; }
  withHistory('绑定组', function () {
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
  });
}

export function unbindSelected() {
  if (!selected.size) { toast('先选中节点'); return; }
  withHistory('解绑', function () {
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
  });
}

/** gb：选中的节点在组里就解绑，不在组里就绑定（一个键来回切）。 */
export function toggleGroup() {
  if (!selected.size) { toast('先选中节点'); return; }
  const inGroup = [...selected].some(function (id) { return !!groupOf(id); });
  if (inGroup) unbindSelected(); else bindSelected();
}

export function unlinkSelected() {
  if (!selected.size) { toast('先选中节点'); return; }
  withHistory('断开父子', function () {
    const ids = [...selected];
    let n = 0;
    for (let i = links.length - 1; i >= 0; i--) {
      if (ids.indexOf(links[i].parent) >= 0 || ids.indexOf(links[i].child) >= 0) { links.splice(i, 1); n++; }
    }
    refreshVisibility(); redrawEdges(); scheduleSave();
    toast(n ? ('已断开 ' + n + ' 条') : '没有连线');
  });
}

// ================= 换父级 =================
export function reparent(childId, newParentId) {
  const child = cardById(childId), np = cardById(newParentId);
  if (!child || !np) return false;
  if (child.id === state.ROOT_ID) return false;
  if (childId === newParentId) return false;
  if (descendantsOf(childId).has(newParentId)) return false;
  if (hasDirectLink(newParentId, childId)) return false;

  return withHistory('换父级', function () {
    const oldLink = childLinkOf(childId);     // 换之前先记住旧父级，之后要单独排它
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
    // 自动模式下换完父级就全排；手动模式下拖拽不会走到这里，保持原位置
    autoTidy();
    renderGroupsLayer(); refreshVisibility(); redrawEdges(); scheduleSave();
    return true;
  });
}

// ================= 连父子模式 =================
export function enterMode(next) {
  state.relMode = (state.relMode === next) ? 'idle' : next;
  state.parentPick = null;
  if (state.relMode !== 'idle') selectOnly(null);
  updateStatus();
}

function onCardClickForRelation(card) {
  if (state.relMode !== 'parent') return false;
  if (!state.parentPick) {
    state.parentPick = card.id;
    selectOnly(card.id);
    return true;
  }
  if (state.parentPick === card.id) return true;

  const parentId = state.parentPick;
  if (card.id === state.ROOT_ID) { toast('根节点不能当子节点'); return true; }
  if (descendantsOf(card.id).has(parentId)) { toast('不能连成环'); state.parentPick = null; state.relMode = 'idle'; updateStatus(); return true; }
  if (hasDirectLink(parentId, card.id)) { toast('已经是父子了'); state.parentPick = null; state.relMode = 'idle'; updateStatus(); return true; }

  withHistory('连线', function () {
    // 单父约束：连新父级前先摘掉旧的父级连线
    for (let i = links.length - 1; i >= 0; i--) if (links[i].child === card.id) links.splice(i, 1);
    links.push({ parent: parentId, child: card.id });
    state.parentPick = null;
    selectOnly(null);
    state.relMode = 'idle';
    finishPickChild();
    autoTidy();
    redrawEdges(); scheduleSave(); updateStatus();
  });
  return true;
}

/**
 * c：把下一个选中的节点挂到当前节点下面。
 * 不管当前节点有没有父级都能用——它只决定"谁当父"，不改自己那一侧。
 * 5 秒内没选就自动退出，避免忘掉之后误连。
 */
const PICK_TIMEOUT_MS = 5000;
let pickTimer = null;

function clearPickTimer() {
  if (pickTimer) { clearTimeout(pickTimer); pickTimer = null; }
}

export function cancelPickChild(silent) {
  clearPickTimer();
  if (state.relMode !== 'parent') return;
  state.relMode = 'idle';
  state.parentPick = null;
  updateStatus();
  if (!silent) toast('已退出连接模式');
}

export function startPickChild() {
  const cur = selectedCard();
  if (!cur) { toast('先选中节点'); return; }
  state.relMode = 'parent';
  state.parentPick = cur.id;
  selectOnly(cur.id);
  updateStatus();
  toast('再选一个节点，它成为子节点（5 秒内有效，Esc 退出）');
  clearPickTimer();
  pickTimer = setTimeout(function () { cancelPickChild(true); }, PICK_TIMEOUT_MS);
}

/** 连接完成时由 onCardClickForRelation 调用，清掉倒计时。 */
export function finishPickChild() {
  clearPickTimer();
}

/**
 * F：断开当前节点的所有子节点（子节点各自独立）。
 * 注意不是断它自己的父级——那样有父级的节点就没法再连别人了。
 */
export function detachChildren() {
  const cur = selectedCard();
  if (!cur) { toast('先选中节点'); return; }
  const n = links.filter(function (l) { return l.parent === cur.id; }).length;
  if (!n) { toast('这个节点没有子节点'); return; }
  withHistory('断开子节点', function () {
    for (let i = links.length - 1; i >= 0; i--) if (links[i].parent === cur.id) links.splice(i, 1);
    refreshVisibility(); redrawEdges(); scheduleSave();
  });
  toast('已断开 ' + n + ' 个子节点');
}

// ================= 移动 / 缩放 =================
export function nudge(dx, dy) {
  const cur = selectedCard(); if (!cur) return;
  withHistory('移动节点', function () {
    const set = affectedBy(cur.id);
    for (const id of set) {
      const c = cardById(id); if (!c) continue;
      c.x += dx; c.y += dy;
      if (c.el) { c.el.style.left = c.x + 'px'; c.el.style.top = c.y + 'px'; }
    }
    for (const g of groups) positionGroup(g);
    redrawEdges(); scheduleSave();
  });
}

export function scaleSelected(f) {
  const cur = selectedCard();
  if (!cur || cur.type !== 'image') return;
  withHistory('缩放图片', function () {
    const w = Math.max(40, Math.round(cur.w * f));
    cur.w = w;
    if (cur.el) { cur.el.style.width = w + 'px'; cur.el.style.height = Math.round(w / (cur.ratio || 1)) + 'px'; }
    for (const g of groups) positionGroup(g);
    redrawEdges(); scheduleSave();
  });
}

export function toggleCollapse() {
  toggleCollapseOf(selectedCard());
}

/** 按节点折叠/展开（右键双击、za/zo/zc 都走这里）。 */
export function setCollapsedOf(card, value) {
  if (!card) return;
  if (value && !descendantsOf(card.id).size) return;
  if (!!card.collapsed === !!value) return;
  withHistory(value ? '收起' : '展开', function () {
    card.collapsed = !!value;
    refreshVisibility(); scheduleSave();
  });
}

export function toggleCollapseOf(card) {
  if (card) setCollapsedOf(card, !card.collapsed);
}

/**
 * za：折叠开关，只作用在选中的节点上。
 *   收起状态 → 展开一层：直接子节点出现，子节点自己仍保持收起
 *   展开状态 → 收起这个节点（整棵子树藏起来）
 * 没有选中时作用在根节点上。
 */
export function toggleOneLevel() {
  const cur = selectedCard() || cardById(state.ROOT_ID);
  if (!cur) return;

  const kids = cards.filter(function (c) {
    const l = childLinkOf(c.id);
    return l && l.parent === cur.id;
  });
  if (!kids.length) { toast('这个节点没有子节点'); return; }

  if (cur.collapsed) {
    withHistory('展开一层', function () {
      cur.collapsed = false;
      // 只露出下一层：有子节点的孩子先收起来
      for (const k of kids) if (descendantsOf(k.id).size) k.collapsed = true;
      refreshVisibility(); scheduleSave();
    });
  } else {
    withHistory('收起', function () {
      cur.collapsed = true;
      refreshVisibility(); scheduleSave();
    });
  }
}

/**
 * za：整棵子树的展开/收起切换（z 只切一层，za 递归整棵）。
 *   已经全部展开（自己和所有后代都没收起）→ 收起整棵
 *   否则（自己收起，或后代里有收起的）→ 全部展开
 */
export function toggleSubtree() {
  const cur = selectedCard() || cardById(state.ROOT_ID);
  if (!cur) return;
  const desc = descendantsOf(cur.id);
  if (!desc.size) { toast('这个节点没有子节点'); return; }

  const allExpanded = !cur.collapsed &&
    [...desc].every(function (id) { const c = cardById(id); return c && !c.collapsed; });

  withHistory(allExpanded ? '收起整棵' : '展开整棵', function () {
    cur.collapsed = allExpanded;
    if (!allExpanded) {
      for (const id of desc) {
        const c = cardById(id);
        if (c) c.collapsed = false;
      }
    }
    refreshVisibility(); scheduleSave();
  });
}

// ================= 聚焦 / 进入节点 =================
/**
 * 进入节点：把它当成临时根，只显示它的子树，顶部给一条路径。
 * 不重排布局、不改数据，只是换一个"看的范围"。
 */
export function enterFocus(id) {
  const target = id == null ? selectedCard() : cardById(id);
  if (!target) { toast('先选中节点'); return; }
  if (state.focusId === target.id) return;

  if (state.focusId == null) {
    state.focusView = { x: view.x, y: view.y, k: view.k };
  }
  state.focusId = target.id;
  refreshVisibility();
  centerOnCard(target);
  renderCrumbs();
  updateStatus();
}

/** 退出聚焦：恢复进入前的视图。 */
export function exitFocus() {
  if (state.focusId == null) return;
  state.focusId = null;
  const v = state.focusView;
  state.focusView = null;
  refreshVisibility();
  renderCrumbs();
  if (v) { view.x = v.x; view.y = v.y; view.k = v.k; applyView(); }
  else locateRoot();
  updateStatus();
}

/** 切画布时清掉聚焦状态（不恢复视图，交给新画布自己的 view）。 */
export function resetFocus() {
  state.focusId = null;
  state.focusView = null;
  renderCrumbs();
}

// ================= 一键整理 =================
export function runTidy(scopeId) {
  if (!cards.length) return;
  withHistory('整理', function () {
    if (!layoutNow(scopeId)) return;
    scheduleSave();
  });
}

/**
 * R 键：
 *   自动模式 → 全画布整理
 *   手动模式 → 只整理选中节点的子树；没选中就什么都不做
 *             （手动模式下"整张整理"等于把手摆的位置全冲掉，没有意义）
 */
export function runTidySmart() {
  if (isAutoMode()) { runTidy(null); return; }
  const cur = selectedCard();
  if (!cur) { toast('手动模式：先选中要整理的节点'); return; }
  runTidy(cur.id);
}

// ================= 撤销 / 重做 =================
export function undo() {
  if (histUndo()) { scheduleSave(); scheduleRootRename(0); }
}

export function redo() {
  if (histRedo()) { scheduleSave(); scheduleRootRename(0); }
}

// ================= 改名同步 =================
// 根节点文字 ↔ 侧边栏名字 ↔ 数据目录里的文件夹名，三者保持一致。
// 只在「根节点编辑结束 / 撤销重做 / 手动改名」时触发，不会每敲一个字就改目录。
let nameSyncTimer = null;
let nameSyncing = false;
let refreshListHook = null;

export function setRefreshListHook(fn) { refreshListHook = fn; }

export function scheduleRootRename(delay) {
  if (nameSyncTimer) clearTimeout(nameSyncTimer);
  nameSyncTimer = setTimeout(function () {
    nameSyncTimer = null;
    syncRootNameNow();
  }, delay == null ? 400 : delay);
}

async function syncRootNameNow() {
  if (nameSyncing || !state.currentCanvas) return;
  const root = cardById(state.ROOT_ID);
  if (!root) return;
  const name = String(root.text || '').split('\n')[0].trim();
  if (!name || name === state.currentName) return;

  nameSyncing = true;
  try {
    cancelScheduledSave();           // 别让待执行的保存往旧目录写一份副本
    const r = await renameCanvasFile(state.currentCanvas, name);
    if (r.id && r.id !== state.currentCanvas) {
      state.currentCanvas = r.id;
      localStorage.setItem('node:last', r.id);
    }
    state.currentName = r.name || name;
    if (refreshListHook) refreshListHook();
  } catch (e) {
    /* 改名失败不影响正在编辑的内容 */
  } finally {
    nameSyncing = false;
    scheduleSave();
  }
}

/** 侧边栏「重命名当前」：根节点文字和目录名一起改。 */
export async function renameCurrentCanvas(next) {
  const name = String(next || '').trim();
  if (!name || !state.currentCanvas || name === state.currentName) return;

  const root = cardById(state.ROOT_ID);
  if (root && root.text !== name) {
    withHistory('改名', function () {
      root.text = name;
      if (root.body) root.body.textContent = name;
      if (root.el) root.w = root.el.offsetWidth || root.w;   // 文字变了，宽度一起更新
      refreshVisibility(); redrawEdges(); scheduleSave();
    });
  }
  state.currentName = name;
  cancelScheduledSave();
  const r = await renameCanvasFile(state.currentCanvas, name);
  if (r.id) {
    state.currentCanvas = r.id;
    localStorage.setItem('node:last', r.id);
  }
  state.currentName = r.name || name;
  if (refreshListHook) refreshListHook();
  scheduleSave();
}

// ================= 加载（不记历史） =================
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
  // 修复历史数据里宽度为 0 的文字卡片：宽度 0 会让整理把整棵树压成一条竖线
  for (const c of cards) {
    if (c.type !== 'text' || (c.w > 4)) continue;
    const w = c.el && c.el.offsetWidth;
    c.w = w > 4 ? w : estimateTextWidth(c.text);
  }
  renderGroupsLayer(); refreshVisibility(); redrawEdges(); updateStatus();
  state.suppressHistory = false;
  scheduleSave();   // 修复过的宽度尽快落盘

}

export function clearAll() {
  for (const c of cards) if (c.el) c.el.remove();
  for (const g of groups) if (g.el) g.el.remove();
  cards.length = 0; links.length = 0; groups.length = 0;
  selected.clear(); state.editingId = null; state.mode = 'normal';
}

/**
 * 把导入器解析出来的树建成画布。
 * 先建一个根节点（用文档标题命名），再把所有顶层 outline 挂到它下面——
 * 不能拿第一个 outline 当根，那样源文件的顶层节点就被“吞”掉一层。
 * 调用前要保证画布是空的、history 处于抑制状态。
 */
export function buildTree(roots, rootText) {
  const list = roots || [];
  if (!list.length) return null;

  const root = {
    id: ++state.seq, type: 'text', x: 0, y: 0, w: 220,
    text: rootText || '导入', collapsed: false,
  };
  cards.push(root); renderText(root); attachDrag(root.el, root);
  root.w = root.el.offsetWidth || 220;
  const rootId = root.id;

  function walk(node, parentId) {
    let myId = parentId;
    if ((node.text || '').trim()) {
      const card = {
        id: ++state.seq, type: 'text', x: 0, y: 0, w: 220,
        text: node.note ? node.text + '\n\n' + node.note : node.text,
        collapsed: false,
      };
      cards.push(card); renderText(card); attachDrag(card.el, card);
      card.w = card.el.offsetWidth || 220;
      links.push({ parent: parentId, child: card.id });
      myId = card.id;
    }
    for (const img of node.images || []) {
      const w = Math.min(img.w || 400, 520);
      const ic = {
        id: ++state.seq, type: 'image', x: 0, y: 0, w: w,
        src: img.uri, ratio: (img.ow || 1) / (img.oh || 1), collapsed: false,
      };
      cards.push(ic); renderImage(ic); attachResize(ic.el, ic); attachDrag(ic.el, ic);
      if (myId != null) links.push({ parent: myId, child: ic.id });
    }
    for (const ch of node.children) walk(ch, myId);
  }

  for (const top of list) walk(top, rootId);
  return rootId;
}

// ================= 卡片上的指针交互 =================
export function attachDrag(el, card) {
  // 右键双击 = 折叠/展开这个节点（右键在节点上本来没有任何功能；
  // 用双击而不是单击，是为了不和「右键起手拖画布」的习惯打架）
  let lastRight = 0, rightX = 0, rightY = 0;
  el.addEventListener('pointerdown', function (e) {
    if (e.button !== 2) return;
    const now = Date.now();
    if (now - lastRight < 400 && Math.abs(e.clientX - rightX) < 6 && Math.abs(e.clientY - rightY) < 6) {
      e.preventDefault();
      lastRight = 0;
      toggleCollapseOf(card);
      return;
    }
    lastRight = now; rightX = e.clientX; rightY = e.clientY;
  });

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

    // 自动模式：拖到别的节点上 = 换父级（松手后整理）
    // 手动模式：拖就是移动，不换父级、不整理
    const freeMove = !isAutoMode();
    const set = affectedBy(card.id);
    const start = { x: e.clientX, y: e.clientY };
    const origin = new Map([...set].map(function (id) {
      const c = cardById(id); return [id, { x: c.x, y: c.y }];
    }));
    let moved = false, dragging = false, lastX = start.x, lastY = start.y;
    const prevZ = el.style.zIndex;
    el.style.zIndex = 9999;

    function move(ev) {
      if (!moved && Math.abs(ev.clientX - start.x) + Math.abs(ev.clientY - start.y) < 4) return;
      if (!moved && freeMove) { begin('移动节点'); dragging = true; }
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
      if (dragging) { end(); dragging = false; }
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
    // 拖拽是持续手势：按下开事务，松手才结束（不能用 withHistory 包一层，
    // 那样函数返回时就结束了，拖动过程全都不进历史）。
    begin('缩放图片');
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
      autoTidy();                      // 自动模式下大小变了就重排
      ensureVisible(card);             // 别让它被整理挪出视野
      for (const g of groups) positionGroup(g);
      redrawEdges(); scheduleSave();
      end();
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
  el.appendChild(grip);
}

// ================= 撤销的渲染钩子 =================
configureHistory({
  mount(c) {
    if (c.type === 'image') { renderImage(c); attachResize(c.el, c); }
    else renderText(c);
    attachDrag(c.el, c);
  },
  unmount(c) { if (c.el) c.el.remove(); },
  sync(c) {
    if (!c.el) return;
    c.el.style.left = c.x + 'px';
    c.el.style.top = c.y + 'px';
    if (c.type === 'image') {
      c.el.style.width = c.w + 'px';
      c.el.style.height = Math.round(c.w / (c.ratio || 1)) + 'px';
    } else if (c.body && c.body.textContent !== (c.text || '')) {
      c.body.textContent = c.text || '';
    }
  },
  after() {
    refreshVisibility(); redrawEdges(); renderGroupsLayer(); updateStatus();
  },
});

// 文字编辑提交后自动整理父级子树（render 通过这个钩子回调，避免循环依赖）
setAfterEditHook(function (card) {
  autoTidy();
  // 改的是根节点 → 画布改名（侧边栏和文件夹一起跟着走）
  if (card && card.id === state.ROOT_ID) scheduleRootRename();
});
