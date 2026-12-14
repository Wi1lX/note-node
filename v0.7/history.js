// 撤销 / 重做：差量事务。一次操作 begin → 改数据 → end 时 diff 出变化量。
// 存的是「哪几张卡的哪几个字段、增删了哪些卡、连线/组的差别」，不是整画布快照。
import { cards, links, groups, selected, state } from './state.js';

const FIELDS = ['type', 'x', 'y', 'w', 'text', 'src', 'ratio', 'title', 'titleShow', 'wManual', 'file', 'collapsed'];
export const MAX_STEPS = 300;
export const MAX_BYTES = 8 * 1024 * 1024;

let undoStack = [], redoStack = [], bytes = 0, tx = null, depth = 0;

// 渲染钩子由 actions.js 注入，避免 history → actions 循环依赖
const hooks = { mount() {}, unmount() {}, sync() {}, after() {} };
export function configureHistory(h) { Object.assign(hooks, h); }

const snapCard = c => { const o = { id: c.id }; for (const f of FIELDS) o[f] = c[f]; return o; };
const snapLinks = () => links.map(l => ({ parent: l.parent, child: l.child }));
const snapGroups = () => groups.map(g => ({ id: g.id, rep: g.rep, members: g.members.slice() }));

function preImage() {
  const map = new Map();
  for (const c of cards) map.set(c.id, snapCard(c));
  return { map, order: cards.map(c => c.id), links: snapLinks(), groups: snapGroups() };
}

export function begin(label) {
  depth++;
  if (depth > 1) return;                  // 嵌套只记外层
  tx = state.suppressHistory ? { disabled: true } : { label, pre: preImage() };
}

export function end() {
  depth = Math.max(0, depth - 1);
  if (depth > 0) return;
  const t = tx; tx = null;
  if (!t || t.disabled) return;
  const patch = diff(t.pre);
  if (!patch) return;
  undoStack.push(patch);
  bytes += patch._bytes;
  while (undoStack.length > MAX_STEPS || (bytes > MAX_BYTES && undoStack.length > 1)) {
    bytes -= undoStack.shift()._bytes;
  }
  redoStack.length = 0;
}

export function withHistory(label, fn) {
  begin(label);
  try { return fn(); } finally { end(); }
}

function diff(pre) {
  const now = new Map();
  for (const c of cards) now.set(c.id, snapCard(c));

  const changed = [];
  for (const [id, after] of now) {
    const before = pre.map.get(id);
    if (!before || !FIELDS.some(f => before[f] !== after[f])) continue;
    const b = {}, a = {};
    for (const f of FIELDS) { b[f] = before[f]; a[f] = after[f]; }
    changed.push({ id, before: b, after: a });
  }
  const added = cards.map((c, index) => ({ index, card: snapCard(c) })).filter(o => !pre.map.has(o.card.id));
  const removed = pre.order.map((id, index) => ({ id, index }))
    .filter(o => !now.has(o.id)).map(o => ({ index: o.index, card: pre.map.get(o.id) }));

  const nowLinks = snapLinks(), nowGroups = snapGroups();
  const linksChanged = JSON.stringify(pre.links) !== JSON.stringify(nowLinks);
  const groupsChanged = JSON.stringify(pre.groups) !== JSON.stringify(nowGroups);
  if (!changed.length && !added.length && !removed.length && !linksChanged && !groupsChanged) return null;

  const patch = {
    label: '', changed, added, removed,
    linksBefore: linksChanged ? pre.links : null,
    linksAfter: linksChanged ? nowLinks : null,
    groupsBefore: groupsChanged ? pre.groups : null,
    groupsAfter: groupsChanged ? nowGroups : null,
  };
  patch._bytes = JSON.stringify(patch).length + 64;
  return patch;
}

function apply(patch, dir) {
  state.suppressHistory = true;
  try {
    const add = dir === 'before' ? patch.removed : patch.added;
    const del = dir === 'before' ? patch.added : patch.removed;

    for (const { card } of [...del].sort((a, b) => b.index - a.index)) {
      const i = cards.findIndex(c => c.id === card.id);
      if (i < 0) continue;
      hooks.unmount(cards[i]);
      cards.splice(i, 1);
    }
    for (const { card, index } of [...add].sort((a, b) => a.index - b.index)) {
      if (cards.some(c => c.id === card.id)) continue;
      const c = Object.assign({}, card);
      cards.splice(Math.min(index, cards.length), 0, c);
      hooks.mount(c);
    }
    for (const ch of patch.changed) {
      const c = cards.find(x => x.id === ch.id);
      if (!c) continue;
      Object.assign(c, dir === 'before' ? ch.before : ch.after);
      hooks.sync(c);
    }

    const linkSet = dir === 'before' ? patch.linksBefore : patch.linksAfter;
    if (linkSet) { links.length = 0; for (const l of linkSet) links.push({ parent: l.parent, child: l.child }); }
    const groupSet = dir === 'before' ? patch.groupsBefore : patch.groupsAfter;
    if (groupSet) {
      for (const g of groups) if (g.el) g.el.remove();
      groups.length = 0;
      for (const g of groupSet) groups.push({ id: g.id, rep: g.rep, members: g.members.slice() });
    }
    for (const id of [...selected]) if (!cards.some(c => c.id === id)) selected.delete(id);
    hooks.after();
  } finally {
    state.suppressHistory = false;
  }
}

export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;
export const undoDepth = () => undoStack.length;
export const memoryBytes = () => bytes;

export function undo() {
  const patch = undoStack.pop();
  if (!patch) return false;
  redoStack.push(patch);
  apply(patch, 'before');
  return true;
}

export function redo() {
  const patch = redoStack.pop();
  if (!patch) return false;
  undoStack.push(patch);
  apply(patch, 'after');
  return true;
}

export function clearHistory() {
  undoStack = []; redoStack = []; bytes = 0;
}

/** 撤销/重做栈里引用到的图片资源路径（清理孤儿文件时不能删这些）。 */
export function assetRefs() {
  const out = new Set();
  const collect = patch => {
    for (const o of patch.added || []) if (o.card && o.card.src) out.add(o.card.src);
    for (const o of patch.removed || []) if (o.card && o.card.src) out.add(o.card.src);
    for (const ch of patch.changed || []) {
      if (ch.before && ch.before.src) out.add(ch.before.src);
      if (ch.after && ch.after.src) out.add(ch.after.src);
    }
  };
  for (const p of undoStack) collect(p);
  for (const p of redoStack) collect(p);
  return [...out];
}
