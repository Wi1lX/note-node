// 动作层：一次操作里“改数据 + 重渲染 + 存盘”的编排。
// 会改数据的动作都用 withHistory 包住，由 history.js 负责前像 / diff / 撤销。
import { cards, links, groups, selected, view, state, cardById, groupOf } from './state.js';
import { descendantsOf, affectedBy, childLinkOf, hasDirectLink, normalizeGroup, groupRepId, groupRepOf } from './graph.js';
import { cardHeight, ONE_CHAR_WIDTH } from './measure.js';
import {
  renderText, renderImage, renderGroupsLayer, positionGroup, applyPositions, redrawEdges,
  refreshVisibility, refreshSelection, updateStatus, selectOnly, selectedCard, startEditing,
  cardAtPoint, nearestCard, setAfterEditHook, centerOnCard, ensureVisible,
  screenRectOf, applyView, renderCrumbs, estimateTextWidth, refreshTextBody, autoWidthText,
} from './render.js';
import { openImageEditor } from './image-editor.js';
import { scheduleSave, toast, renameCanvasFile, cancelScheduledSave, listAssets, deleteAsset } from './io.js';
import { tidyLayout } from './layout.js';
import { settings } from './settings.js';
import { withHistory, begin, end, undo as histUndo, redo as histRedo, configureHistory, assetRefs } from './history.js';
import { capturePointer, releasePointer } from './pointer.js';

const same = (a, b) => a === b;
/** 组内节点在父子关系里统一映射到代表节点。 */
const repCard = c => (c ? (cardById(groupRepId(c.id)) || c) : null);

// ================= 整理 =================
export const isAutoMode = () => settings.mode !== 'manual';

// 全画布重排，但不让视野跳：先记住锚点屏幕位置，排完按回原位
function layoutNow(scopeId) {
  if (!cards.length) return false;
  const anchor = selectedCard() || cardById(state.ROOT_ID);
  const before = anchor && anchor.el ? screenRectOf(anchor) : null;
  if (!tidyLayout(cards, links, groups, cardHeight, scopeId == null ? null : scopeId, { mode: settings.layout })) return false;
  applyPositions(); renderGroupsLayer(); redrawEdges();
  if (anchor && before) {
    const after = screenRectOf(anchor);
    view.x += before.left - after.left;
    view.y += before.top - after.top;
    applyView();
  }
  return true;
}

const autoTidy = () => { if (isAutoMode()) layoutNow(null); };

/** 把一批节点平移 dx/dy，并同步 DOM。 */
function moveNodes(ids, dx, dy) {
  for (const id of ids) {
    const c = cardById(id);
    if (!c) continue;
    c.x += dx; c.y += dy;
    if (c.el) { c.el.style.left = c.x + 'px'; c.el.style.top = c.y + 'px'; }
  }
}

// ================= 新建 =================
export function addTextNode(x, y, text, parent) {
  return withHistory('新建节点', () => {
    const card = { id: ++state.seq, type: 'text', x, y, w: ONE_CHAR_WIDTH, text: text || '', file: '', wManual: false, collapsed: false };
    cards.push(card);
    renderText(card);
    attachResize(card.el, card);
    attachDrag(card.el, card);
    const p = repCard(parent);
    if (p) {
      if (p.collapsed) p.collapsed = false;   // 新建的子节点不能被折叠藏住
      links.push({ parent: p.id, child: card.id });
    }
    refreshVisibility(); redrawEdges();
    autoWidthText(card);
    if (p) autoTidy();
    return card;
  });
}

/** 子节点落点：父节点右侧，纵向排到已有子节点下面。 */
export function childDropPoint(parent) {
  let y = parent.y;
  for (const l of links) {
    if (l.parent !== parent.id) continue;
    const c = cardById(l.child);
    if (c) y = Math.max(y, c.y + cardHeight(c) + 40);
  }
  return { x: parent.x + parent.w + 110, y };
}

export function addImageNode(parent, src, ratio, atY) {
  return withHistory('插入图片', () => {
    const p = repCard(parent || cardById(state.ROOT_ID));
    const card = { id: ++state.seq, type: 'image', x: p.x + p.w + 110, y: atY == null ? p.y : atY, w: 380, src, ratio: ratio || 1, title: '', titleShow: false, collapsed: false };
    cards.push(card);
    renderImage(card);
    attachResize(card.el, card);
    attachDrag(card.el, card);
    if (p.collapsed) p.collapsed = false;     // 新插入的图片不能被折叠藏住
    links.push({ parent: p.id, child: card.id });
    refreshVisibility(); redrawEdges();
    autoTidy(); scheduleSave();
    return card;
  });
}

export function createChild() {
  const cur = repCard(selectedCard());
  if (!cur) return;
  withHistory('新建子节点', () => {
    const at = childDropPoint(cur);
    const n = addTextNode(at.x, at.y, '', cur);
    selectOnly(n.id); centerOnCard(n); startEditing(n);
  });
}

export function createSibling() {
  const cur = repCard(selectedCard());
  if (!cur) return;
  const l = childLinkOf(cur.id);
  const p = l ? cardById(l.parent) : null;
  if (!p) return createChild();
  withHistory('新建同级节点', () => {
    const n = addTextNode(cur.x, cur.y + cardHeight(cur) + 40, '', p);
    selectOnly(n.id); centerOnCard(n); startEditing(n);
  });
}

export function defaultParent() {
  const sel = selectedCard();
  if (sel) return repCard(sel);
  const base = cardById(state.focusId != null ? state.focusId : state.ROOT_ID);
  return repCard(base);
}

// ================= 删除 =================
export function deleteSelected() {
  if (!selected.size) return toast('先选中节点');
  if (selected.has(state.ROOT_ID)) return toast('根节点不能删除');
  withHistory('删除节点', () => {
    const ids = [...selected];
    for (const id of ids) {
      const c = cardById(id);
      if (c && c.el) c.el.remove();
      const i = cards.findIndex(x => x.id === id);
      if (i >= 0) cards.splice(i, 1);
    }
    for (let i = links.length - 1; i >= 0; i--) {
      if (ids.includes(links[i].parent) || ids.includes(links[i].child)) links.splice(i, 1);
    }
    for (let i = groups.length - 1; i >= 0; i--) {
      const g = groups[i];
      g.members = g.members.filter(m => !ids.includes(m));
      if (g.members.length < 2) { if (g.el) g.el.remove(); groups.splice(i, 1); }
      else {
        if (!g.members.includes(g.rep)) g.rep = g.members[0];
        normalizeGroup(g);
      }
    }
    selected.clear(); refreshSelection(); updateStatus(); refreshVisibility(); renderGroupsLayer(); redrawEdges(); scheduleSave();
    if (state.focusId != null && !cardById(state.focusId)) { state.focusId = null; state.focusView = null; renderCrumbs(); }
  });
}

// ================= 绑定组 =================
export function bindSelected() {
  if (selected.size < 2) return toast('先选中 2 个以上节点');
  withHistory('绑定组', () => {
    const ids = [...selected];
    const touched = groups.filter(g => g.members.some(m => ids.includes(m)));
    const merged = new Set(ids);
    for (const g of touched) for (const m of g.members) merged.add(m);
    const touchedReps = touched.map(g => groupRepOf(g));
    for (const g of touched) { if (g.el) g.el.remove(); const i = groups.indexOf(g); if (i >= 0) groups.splice(i, 1); }
    // 默认代表：合并已有组时保留其代表；否则包含根节点时用根；再否则用第一个选中的节点。
    let rep = ids.find(id => touchedReps.includes(id));
    if (rep == null) {
      const firstTouched = touched.find(g => g.members.some(m => ids.includes(m)));
      if (firstTouched) rep = groupRepOf(firstTouched);
    }
    if (rep == null) rep = merged.has(state.ROOT_ID) ? state.ROOT_ID : (ids[0] ?? [...merged][0]);
    if (!merged.has(rep)) rep = merged.has(state.ROOT_ID) ? state.ROOT_ID : [...merged][0];
    const g = { id: 'g' + (++state.seq), rep, members: [rep, ...[...merged].filter(id => id !== rep)] };
    groups.push(g);
    normalizeGroup(g);
    renderGroupsLayer(); redrawEdges(); scheduleSave();
    toast(`已绑定 ${merged.size} 个节点`);
    selectOnly(null);
  });
}

export function unbindSelected() {
  if (!selected.size) return toast('先选中节点');
  withHistory('解绑', () => {
    const ids = [...selected];
    let n = 0;
    for (let i = groups.length - 1; i >= 0; i--) {
      if (groups[i].members.some(m => ids.includes(m))) {
        if (groups[i].el) groups[i].el.remove();
        groups.splice(i, 1); n++;
      }
    }
    renderGroupsLayer(); redrawEdges(); scheduleSave();
    toast(n ? `已解除 ${n} 个绑定` : '没有绑定');
  });
}

/** 把当前选中的成员设为所在组的代表；组内父子关系随代表一起转移。 */
export function setGroupRep() {
  if (selected.size !== 1) return toast('先选中一个节点');
  const card = selectedCard();
  const g = card ? groupOf(card.id) : null;
  if (!g) return toast('这个节点不在任何组里');
  if (g.members.includes(state.ROOT_ID) && card.id !== state.ROOT_ID) {
    return toast('包含根节点的组只能由根节点担任代表');
  }
  const oldRep = groupRepOf(g);
  if (oldRep === card.id) {
    if (g.rep !== oldRep) { g.rep = oldRep; scheduleSave(); }
    return toast('这个节点已经是组代表');
  }
  withHistory('调整组代表', () => {
    g.rep = card.id;
    normalizeGroup(g);
    renderGroupsLayer(); refreshVisibility(); redrawEdges(); scheduleSave();
    toast('已设为组代表');
  });
}

export function toggleGroup() {
  if (!selected.size) return toast('先选中节点');
  if ([...selected].some(id => groupOf(id))) unbindSelected(); else bindSelected();
}

export function unlinkSelected() {
  if (!selected.size) return toast('先选中节点');
  withHistory('断开父子', () => {
    const ids = [...new Set([...selected].map(id => groupRepId(id)))];
    let n = 0;
    for (let i = links.length - 1; i >= 0; i--) {
      if (ids.includes(links[i].parent) || ids.includes(links[i].child)) { links.splice(i, 1); n++; }
    }
    refreshVisibility(); redrawEdges(); scheduleSave();
    toast(n ? `已断开 ${n} 条` : '没有连线');
  });
}

// ================= 换父级 =================
export function reparent(childId, newParentId) {
  const child = repCard(cardById(childId)), np = repCard(cardById(newParentId));
  if (!child || !np || child.id === np.id) return false;
  if (child.id === state.ROOT_ID || descendantsOf(child.id).has(np.id) || hasDirectLink(np.id, child.id)) return false;
  return withHistory('换父级', () => {
    for (let i = links.length - 1; i >= 0; i--) if (links[i].child === child.id) links.splice(i, 1);
    if (np.collapsed) np.collapsed = false;    // 新拖进来的节点不能被折叠藏住
    links.push({ parent: np.id, child: child.id });
    moveNodes(affectedBy(child.id), np.x + np.w + 110 - child.x, np.y + 20 - child.y);
    refreshVisibility();
    autoTidy();
    renderGroupsLayer(); redrawEdges(); scheduleSave();
    return true;
  });
}

// ================= 连父子 =================
export function enterMode(next) {
  state.relMode = state.relMode === next ? 'idle' : next;
  state.parentPick = null;
  if (state.relMode !== 'idle') selectOnly(null);
  updateStatus();
}

function onCardClickForRelation(card) {
  if (state.relMode !== 'parent') return false;
  const target = repCard(card);
  if (!target) return true;
  if (!state.parentPick) { state.parentPick = target.id; selectOnly(target.id); return true; }
  if (state.parentPick === target.id) {
    if (card.id !== target.id) toast('同一组的成员不能建立父子关系');
    return true;
  }
  const parentId = state.parentPick;
  const endMode = () => { state.parentPick = null; state.relMode = 'idle'; updateStatus(); };
  if (target.id === state.ROOT_ID) { toast('根节点不能当子节点'); return true; }
  if (descendantsOf(target.id).has(parentId)) { toast('不能连成环'); endMode(); return true; }
  if (hasDirectLink(parentId, target.id)) { toast('已经是父子了'); endMode(); return true; }

  withHistory('连线', () => {
    const parentCard = cardById(parentId);
    if (parentCard && parentCard.collapsed) parentCard.collapsed = false;   // 新连上的子节点不能被折叠藏住
    for (let i = links.length - 1; i >= 0; i--) if (links[i].child === target.id) links.splice(i, 1);
    links.push({ parent: parentId, child: target.id });
    selectOnly(null);
    state.parentPick = null; state.relMode = 'idle';
    finishPickChild();
    refreshVisibility();
    autoTidy();
    renderGroupsLayer(); redrawEdges(); scheduleSave(); updateStatus();
  });
  return true;
}

// c：再选一个节点挂到当前节点下；5 秒没选自动退出
const PICK_TIMEOUT_MS = 5000;
let pickTimer = null;
const clearPickTimer = () => { if (pickTimer) { clearTimeout(pickTimer); pickTimer = null; } };

export function cancelPickChild(silent) {
  clearPickTimer();
  if (state.relMode !== 'parent') return;
  state.relMode = 'idle'; state.parentPick = null;
  updateStatus();
  if (!silent) toast('已退出连接模式');
}

export function startPickChild() {
  const cur = repCard(selectedCard());
  if (!cur) return toast('先选中节点');
  state.relMode = 'parent'; state.parentPick = cur.id;
  selectOnly(cur.id); updateStatus();
  toast('再选一个节点，它成为子节点（5 秒内有效，Esc 退出）');
  clearPickTimer();
  pickTimer = setTimeout(() => cancelPickChild(true), PICK_TIMEOUT_MS);
}

export function finishPickChild() { clearPickTimer(); }

export function detachChildren() {
  const cur = repCard(selectedCard());
  if (!cur) return toast('先选中节点');
  const n = links.filter(l => l.parent === cur.id).length;
  if (!n) return toast('这个节点没有子节点');
  withHistory('断开子节点', () => {
    for (let i = links.length - 1; i >= 0; i--) if (links[i].parent === cur.id) links.splice(i, 1);
    refreshVisibility(); redrawEdges(); scheduleSave();
  });
  toast(`已断开 ${n} 个子节点`);
}

// ================= 移动 / 缩放 =================
export function nudge(dx, dy) {
  const cur = selectedCard();
  if (!cur) return;
  withHistory('移动节点', () => {
    moveNodes(affectedBy(cur.id), dx, dy);
    for (const g of groups) positionGroup(g);
    redrawEdges(); scheduleSave();
  });
}

export function scaleSelected(f) {
  const cur = selectedCard();
  if (!cur || cur.type !== 'image') return;
  withHistory('缩放图片', () => {
    const w = Math.max(40, Math.round(cur.w * f));
    cur.w = w;
    if (cur.el) { cur.el.style.width = w + 'px'; cur.el.style.height = Math.round(w / (cur.ratio || 1)) + 'px'; }
    for (const g of groups) positionGroup(g);
    redrawEdges(); scheduleSave();
  });
}

// ================= 折叠 =================
export function toggleCollapse() { toggleCollapseOf(selectedCard()); }

export function setCollapsedOf(card, value) {
  if (!card) return;
  const target = repCard(card) || card;
  if (!!target.collapsed === !!value) return;
  if (value && !descendantsOf(target.id).size) return;
  withHistory(value ? '收起' : '展开', () => {
    target.collapsed = !!value;
    refreshVisibility(); autoTidy(); scheduleSave();
  });
}

export function toggleCollapseOf(card) {
  const target = repCard(card);
  if (!target) return;
  setCollapsedOf(target, !target.collapsed);
}

const focusCard = () => repCard(selectedCard() || cardById(state.ROOT_ID));

/** z：展开/收起一层。 */
export function toggleOneLevel() {
  const cur = focusCard();
  if (!cur) return;
  const kids = cards.filter(c => { const l = childLinkOf(c.id); return l && l.parent === cur.id; });
  if (!kids.length) return toast('这个节点没有子节点');
  if (cur.collapsed) {
    withHistory('展开一层', () => {
      cur.collapsed = false;
      for (const k of kids) if (descendantsOf(k.id).size) k.collapsed = true;   // 只露下一层
      refreshVisibility(); autoTidy(); scheduleSave();
    });
  } else {
    withHistory('收起', () => { cur.collapsed = true; refreshVisibility(); autoTidy(); scheduleSave(); });
  }
}

/** za：整棵子树展开 ↔ 收起。 */
export function toggleSubtree() {
  const cur = focusCard();
  if (!cur) return;
  const desc = descendantsOf(cur.id);
  if (!desc.size) return toast('这个节点没有子节点');
  const allExpanded = !cur.collapsed && [...desc].every(id => !cardById(id).collapsed);
  withHistory(allExpanded ? '收起整棵' : '展开整棵', () => {
    cur.collapsed = allExpanded;
    if (!allExpanded) for (const id of desc) { const c = cardById(id); if (c) c.collapsed = false; }
    refreshVisibility(); autoTidy(); scheduleSave();
  });
}

// ================= 聚焦 =================
export function enterFocus(id) {
  const target = id == null ? selectedCard() : cardById(id);
  if (!target) return toast('先选中节点');
  if (state.focusId === target.id) return;
  if (state.focusId == null) state.focusView = { x: view.x, y: view.y, k: view.k };
  state.focusId = target.id;
  refreshVisibility(); centerOnCard(target); renderCrumbs(); updateStatus();
}

export function exitFocus() {
  if (state.focusId == null) return;
  state.focusId = null;
  const v = state.focusView;
  state.focusView = null;
  refreshVisibility(); renderCrumbs();
  if (v) { view.x = v.x; view.y = v.y; view.k = v.k; applyView(); } else locateRoot();
  updateStatus();
}

export function resetFocus() {
  state.focusId = null; state.focusView = null;
  renderCrumbs();
}

/** 搜索/节点链接跳转：选中并居中目标节点；若目标被聚焦过滤掉则先退出聚焦。 */
export function jumpToNode(id) {
  const c = cardById(id);
  if (!c) return false;
  if (state.focusId != null && id !== state.focusId && !descendantsOf(state.focusId).has(id)) exitFocus();
  selectOnly(id);
  centerOnCard(c);
  ensureVisible(c);
  return true;
}

// ================= 整理入口 =================
export function runTidy(scopeId) {
  if (!cards.length) return;
  withHistory('整理', () => { if (layoutNow(scopeId)) scheduleSave(); });
}

/** R：自动模式排整张；手动模式只排选中子树，没选中不动。 */
export function runTidySmart() {
  if (isAutoMode()) return runTidy(null);
  const cur = selectedCard();
  if (!cur) return toast('手动模式：先选中要整理的节点');
  runTidy(cur.id);
}

// ================= 撤销 / 重做 =================
export function undo() { if (histUndo()) { scheduleSave(); scheduleRootRename(0); } }
export function redo() { if (histRedo()) { scheduleSave(); scheduleRootRename(0); } }

// ================= 改名同步 =================
// 根节点文字 ↔ 侧边栏名字 ↔ 文件夹名。只在编辑结束 / 撤销重做 / 手动改名时触发。
let nameSyncTimer = null, nameSyncing = false, refreshListHook = null;

export function setRefreshListHook(fn) { refreshListHook = fn; }

export function scheduleRootRename(delay) {
  if (nameSyncTimer) clearTimeout(nameSyncTimer);
  nameSyncTimer = setTimeout(() => { nameSyncTimer = null; syncRootNameNow(); }, delay == null ? 400 : delay);
}

async function applyCanvasName(name) {
  const prevName = state.currentName;
  nameSyncing = true;
  try {
    cancelScheduledSave();                 // 别让待执行的保存往旧目录写副本
    const r = await renameCanvasFile(state.currentCanvas, name);
    if (r.id && r.id !== state.currentCanvas) {
      state.currentCanvas = r.id;
      localStorage.setItem('node:last', r.id);
    }
    if (r.path != null) state.currentPath = r.path;
    state.currentName = r.name || name;
    try { if (refreshListHook) await refreshListHook(); } catch (e) {}
    return true;
  } catch (e) {
    state.currentName = prevName;
    return false;
  } finally {
    nameSyncing = false;
    scheduleSave();
  }
}

async function syncRootNameNow() {
  if (nameSyncing || !state.currentCanvas) return;
  const root = cardById(state.ROOT_ID);
  if (!root) return;
  const name = String(root.text || '').split('\n')[0].trim();
  if (!name || name === state.currentName) return;
  await applyCanvasName(name);
}

export async function renameCurrentCanvas(next) {
  const name = String(next || '').trim();
  if (!name || !state.currentCanvas || name === state.currentName) return;
  const root = cardById(state.ROOT_ID);
  const oldText = root ? root.text : '';
  if (root && root.text !== name) {
    withHistory('改名', () => {
      root.text = name;
      if (root.body) root.body.textContent = name;
      if (root.el) root.w = root.el.offsetWidth || root.w;
      refreshVisibility(); redrawEdges(); scheduleSave();
    });
  }
  const ok = await applyCanvasName(name);
  if (!ok && root) {
    root.text = oldText;
    if (root.body) root.body.textContent = oldText;
    scheduleSave();
  }
}

// ================= 加载 / 清空 =================
export function restoreFrom(json) {
  const data = JSON.parse(json);
  state.suppressHistory = true;
  clearAll();
  state.seq = 0;
  for (const c of (data.cards || [])) {
    state.seq = Math.max(state.seq, c.id);
    cards.push({ id: c.id, type: c.type, x: c.x, y: c.y, w: c.w, text: c.text || '', file: c.file || '', src: c.src || null, ratio: c.ratio || 1, title: c.title || '', titleShow: !!c.titleShow, wManual: !!c.wManual, collapsed: !!c.collapsed });
  }
  for (const l of (data.links || [])) links.push({ parent: l.parent, child: l.child });
  state.ROOT_ID = data.rootId;
  for (const g of (data.groups || [])) {
    const members = (g.members || []).slice();
    const rep = g.rep != null && members.includes(g.rep)
      ? g.rep
      : (members.includes(state.ROOT_ID) ? state.ROOT_ID : members[0]);
    groups.push({ id: g.id, rep, members });
    const m = /^g(\d+)$/.exec(String(g.id || ''));
    if (m) state.seq = Math.max(state.seq, Number(m[1]));
  }
  for (const g of groups) normalizeGroup(g);
  for (const c of cards) {
    if (c.type === 'image') { renderImage(c); attachResize(c.el, c); } else { renderText(c); attachResize(c.el, c); }
    attachDrag(c.el, c);
  }
  // 修复历史数据里宽度为 0 的文字卡：宽度 0 会把整棵树压成一条竖线
  for (const c of cards) {
    if (c.type !== 'text' || c.w > 4) continue;
    const w = c.el && c.el.offsetWidth;
    c.w = w > 4 ? w : estimateTextWidth(c.text);
  }
  // 自动拓宽（从未手动调宽 且 宽度 < 30 字）
  for (const c of cards) if (c.type === 'text') autoWidthText(c);
  renderGroupsLayer(); refreshVisibility(); redrawEdges(); updateStatus();
  state.suppressHistory = false;
  scheduleSave();
}

export function clearAll() {
  for (const c of cards) if (c.el) c.el.remove();
  for (const g of groups) if (g.el) g.el.remove();
  cards.length = 0; links.length = 0; groups.length = 0;
  selected.clear(); state.editingId = null; state.mode = 'normal';
}

/** 把导入器解析出的树建成画布：先建标题根，再把顶层 outline 挂到根下。 */
export function buildTree(roots, rootText) {
  if (!roots || !roots.length) return null;
  const root = { id: ++state.seq, type: 'text', x: 0, y: 0, w: 220, text: rootText || '导入', file: '', wManual: false, collapsed: false };
  cards.push(root); renderText(root); attachResize(root.el, root); attachDrag(root.el, root);
  root.w = root.el.offsetWidth || 220;

  function walk(node, parentId) {
    let myId = parentId;
    if ((node.text || '').trim()) {
      const card = { id: ++state.seq, type: 'text', x: 0, y: 0, w: 220, text: node.note ? node.text + '\n\n' + node.note : node.text, file: '', wManual: false, collapsed: false };
      cards.push(card); renderText(card); attachResize(card.el, card); attachDrag(card.el, card);
      card.w = card.el.offsetWidth || 220;
      links.push({ parent: parentId, child: card.id });
      myId = card.id;
    }
    for (const img of node.images || []) {
      const w = Math.min(img.w || 400, 520);
      const ic = { id: ++state.seq, type: 'image', x: 0, y: 0, w, src: img.uri, ratio: (img.ow || 1) / (img.oh || 1), titleShow: false, collapsed: false };
      cards.push(ic); renderImage(ic); attachResize(ic.el, ic); attachDrag(ic.el, ic);
      if (myId != null) links.push({ parent: myId, child: ic.id });
    }
    for (const ch of node.children) walk(ch, myId);
  }
  for (const top of roots) walk(top, root.id);
  for (const c of cards) if (c.type === 'text') autoWidthText(c);
  return root.id;
}

// ================= 卡片指针 =================
export function attachDrag(el, card) {
  // 右键双击 = 折叠该节点
  let lastRight = 0, rightX = 0, rightY = 0;
  el.addEventListener('pointerdown', e => {
    if (e.button !== 2) return;
    const now = Date.now();
    if (now - lastRight < 400 && Math.abs(e.clientX - rightX) < 6 && Math.abs(e.clientY - rightY) < 6) {
      e.preventDefault(); lastRight = 0; toggleCollapseOf(card);
      return;
    }
    lastRight = now; rightX = e.clientX; rightY = e.clientY;
  });

  el.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    if (e.target.classList.contains('grip')) return;
    if (onCardClickForRelation(card)) { e.preventDefault(); return; }
    if (state.editingId === card.id && e.target.tagName === 'DIV' && card.body.contains(e.target)) return;
    if (state.editingId === card.id && card.body) card.body.blur();
    if (e.target.closest && e.target.closest('a')) return;   // 点在链接上只触发跳转，不启动拖动

    if (e.shiftKey) { selected.has(card.id) ? selected.delete(card.id) : selected.add(card.id); }
    else if (!selected.has(card.id)) { selected.clear(); selected.add(card.id); }
    refreshSelection(); updateStatus();

    // 自动模式：拖到别的节点上 = 换父级；手动模式：拖就是移动
    const freeMove = !isAutoMode();
    const set = affectedBy(card.id);
    const start = { x: e.clientX, y: e.clientY };
    const origin = new Map([...set].map(id => { const c = cardById(id); return [id, { x: c.x, y: c.y }]; }));
    const pointerId = e.pointerId;
    let moved = false, dragging = false, lastX = start.x, lastY = start.y, ended = false;
    const prevZ = el.style.zIndex;
    el.style.zIndex = 9999;

    function stopTracking() {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      el.removeEventListener('lostpointercapture', onLost);
      releasePointer(el, pointerId);
    }
    function move(ev) {
      if (ended) return;
      if (pointerId != null && ev.pointerId != null && ev.pointerId !== pointerId) return;
      if (ev.buttons === 0) { up(ev); return; }   // 松开事件丢失时兜底：鼠标键已全部抬起
      if (!moved && Math.abs(ev.clientX - start.x) + Math.abs(ev.clientY - start.y) < 4) return;
      if (!moved && freeMove) { begin('移动节点'); dragging = true; }
      moved = true; lastX = ev.clientX; lastY = ev.clientY;
      if (!freeMove) return;
      const dx = (ev.clientX - start.x) / view.k, dy = (ev.clientY - start.y) / view.k;
      for (const [id, o] of origin) {
        const c = cardById(id);
        if (!c) continue;
        c.x = o.x + dx; c.y = o.y + dy;
        if (c.el) { c.el.style.left = c.x + 'px'; c.el.style.top = c.y + 'px'; }
      }
      for (const g of groups) positionGroup(g);
      redrawEdges();
    }
    function finish(cancelled) {
      if (ended) return;
      ended = true;
      stopTracking();
      el.style.zIndex = prevZ;
      if (dragging) { end(); dragging = false; }
      if (cancelled || !moved || freeMove) return;
      const exclude = new Set([card.id, ...descendantsOf(card.id)]);
      let target = cardAtPoint(lastX, lastY, exclude) || nearestCard(lastX, lastY, exclude, 90).card;
      if (target) reparent(card.id, target.id);
    }
    function up(ev) {
      if (pointerId != null && ev && ev.pointerId != null && ev.pointerId !== pointerId) return;
      finish(false);
    }
    function cancel(ev) {
      if (pointerId != null && ev && ev.pointerId != null && ev.pointerId !== pointerId) return;
      finish(true);
    }
    function onLost(ev) { if (ev.pointerId === pointerId) finish(true); }

    capturePointer(el, pointerId);
    el.addEventListener('lostpointercapture', onLost);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
  });

  el.addEventListener('dblclick', () => {
    if (card.type === 'text') startEditing(card);
    else openImageEditorFor(card);
  });
}

/** 打开图片编辑器：整段编辑合并成一个撤销步（编辑器内部有它自己的撤销）。 */
function openImageEditorFor(card) {
  begin('编辑图片');
  openImageEditor(card, {
    save: patch => applyImageEdit(card, patch),
    close: () => { end(); cleanupCanvasAssets(); },
  });
}

/**
 * 清理 png/ 里没有被任何节点引用的图片文件（历史步骤引用到的也保留）。
 * 编辑保存会覆盖原文件，所以每个图片节点只留一个文件；这里把历史遗留的副本也清掉。
 */
export async function cleanupCanvasAssets() {
  const files = await listAssets();
  if (!files.length) return;
  const keep = new Set();
  for (const c of cards) if (c.type === 'image' && /^png\//.test(c.src || '')) keep.add(c.src.slice(4));
  for (const s of assetRefs()) if (/^png\//.test(s)) keep.add(s.slice(4));
  for (const f of files) if (!keep.has(f)) await deleteAsset('png/' + f);
}

/** 图片编辑写回：只改 patch 里给出的字段（标题可单独生效）。 */
export function applyImageEdit(card, patch) {
  if (!card || !patch) return;
  withHistory('编辑图片', () => {
    if (patch.src != null) card.src = patch.src;
    if (patch.ratio != null) card.ratio = patch.ratio;
    if (patch.title != null) card.title = patch.title;
    if (patch.titleShow != null) card.titleShow = !!patch.titleShow;
    if (card.el) card.el.remove();
    renderImage(card);
    attachResize(card.el, card);
    attachDrag(card.el, card);
    refreshSelection(); autoTidy(); refreshVisibility(); redrawEdges(); scheduleSave();
  });
}

export function attachResize(el, card) {
  const isImg = card.type === 'image';
  const grip = document.createElement('div');
  grip.className = isImg ? 'grip' : 'grip-w';
  grip.addEventListener('pointerdown', e => {
    e.stopPropagation(); e.preventDefault();
    begin('调整大小');                       // 持续手势：按下开事务，松手才结束
    if (!isImg) card.wManual = true;         // 手动调宽后，从此不再自动拓宽
    const startX = e.clientX, startW = el.offsetWidth;
    const img = isImg ? el.querySelector('img') : null;
    const pointerId = e.pointerId;
    let ended = false;
    function stopTracking() {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('blur', up);
      releasePointer(grip, pointerId);
    }
    function move(ev) {
      if (ended) return;
      if (pointerId != null && ev.pointerId != null && ev.pointerId !== pointerId) return;
      if (ev.buttons === 0) { up(ev); return; }
      const w = Math.max(isImg ? 40 : ONE_CHAR_WIDTH, Math.round(startW + (ev.clientX - startX) / view.k));
      card.w = w;
      el.style.width = w + 'px';
      if (img) img.style.height = Math.round(w / (card.ratio || 1)) + 'px';   // 文字节点高度自动
    }
    function up(ev) {
      if (ended) return;
      if (pointerId != null && ev && ev.pointerId != null && ev.pointerId !== pointerId) return;
      ended = true;
      stopTracking();
      autoTidy();
      ensureVisible(card);
      for (const g of groups) positionGroup(g);
      redrawEdges(); scheduleSave();
      end();
    }
    capturePointer(grip, pointerId);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('blur', up);
  });
  el.appendChild(grip);
}

// ================= 撤销的渲染钩子 =================
function mountCard(c) {
  if (c.type === 'image') { renderImage(c); attachResize(c.el, c); } else { renderText(c); attachResize(c.el, c); }
  attachDrag(c.el, c);
}

configureHistory({
  mount(c) { mountCard(c); },
  unmount(c) { if (c.el) c.el.remove(); },
  sync(c) {
    if (!c.el) return;
    if (c.type === 'image') {
      if (c._domSrc !== c.src || c._domTitle !== ((c.title || '') + (c.titleShow ? '\u0001' : ''))) {
        c.el.remove();
        mountCard(c);
        refreshSelection();
      }
      const img = c.el.querySelector('img');
      if (img) img.style.height = Math.round(c.w / (c.ratio || 1)) + 'px';
    } else {
      refreshTextBody(c);
    }
    c.el.style.width = c.w + 'px';   // 文字节点宽度可撤销，高度始终由内容撑开
    c.el.style.left = c.x + 'px';
    c.el.style.top = c.y + 'px';
  },
  after() { refreshVisibility(); redrawEdges(); renderGroupsLayer(); updateStatus(); },
});

// 文字编辑提交后：自动整理 + 根节点改名
setAfterEditHook(card => {
  if (card && card.type === 'text') autoWidthText(card);
  autoTidy();
  if (card && card.id === state.ROOT_ID) scheduleRootRename();
});
