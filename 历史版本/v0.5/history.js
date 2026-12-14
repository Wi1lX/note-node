// 撤销 / 重做：差量事务（不是整画布快照）。
//
// 一次操作 = 一个事务：
//   begin(label) → 改数据 → end() 时把「这次到底变了什么」diff 出来存下。
// 存的是变化量（改了哪几张卡的哪几个字段、加了/删了哪些卡、连线/组的差别），
// 不是整张画布的 JSON —— 所以几百步也只占几十 KB 的堆内存。
//
// 注意：这里的“栈”是堆上的数组，不是函数调用栈；栈深度和步数没有关系。

import { cards, links, groups, selected, state } from './state.js';

const FIELDS = ['type', 'x', 'y', 'w', 'text', 'src', 'ratio', 'collapsed'];

export const MAX_STEPS = 300;               // 步数上限
export const MAX_BYTES = 8 * 1024 * 1024;   // 估算内存上限（8MB）

let undoStack = [];
let redoStack = [];
let bytes = 0;
let tx = null;
let depth = 0;

// 渲染钩子由 actions.js 注入，避免 history → actions 的循环依赖
const hooks = {
  mount() {},        // 把一张卡挂到画布上（含拖动/缩放绑定）
  unmount() {},      // 把一张卡从画布上摘掉
  sync() {},         // 把改过的字段刷到 DOM
  after() {},        // 收尾：可见性、连线、组框、状态栏
};
export function configureHistory(h) { Object.assign(hooks, h); }

function snapCard(c) {
  const o = { id: c.id };
  for (const f of FIELDS) o[f] = c[f];
  return o;
}
function snapLinks() { return links.map(l => ({ parent: l.parent, child: l.child })); }
function snapGroups() { return groups.map(g => ({ id: g.id, members: g.members.slice() })); }

function preImage() {
  const map = new Map();
  for (const c of cards) map.set(c.id, snapCard(c));
  return { map, order: cards.map(c => c.id), links: snapLinks(), groups: snapGroups() };
}

export function begin(label) {
  depth++;
  if (depth > 1) return;                    // 嵌套操作只记外层
  tx = state.suppressHistory ? { disabled: true } : { label, pre: preImage() };
}

export function end() {
  depth = Math.max(0, depth - 1);
  if (depth > 0) return;
  const t = tx;
  tx = null;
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

/** 包一层：begin → fn → end，异常也不会漏掉 end。 */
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
    if (!before) continue;
    if (!FIELDS.some(f => before[f] !== after[f])) continue;
    const b = {}, a = {};
    for (const f of FIELDS) { b[f] = before[f]; a[f] = after[f]; }
    changed.push({ id, before: b, after: a });
  }

  const added = [];
  cards.forEach((c, index) => { if (!pre.map.has(c.id)) added.push({ index, card: snapCard(c) }); });

  const removed = [];
  pre.order.forEach((id, index) => {
    if (!now.has(id)) removed.push({ index, card: pre.map.get(id) });
  });

  const nowLinks = snapLinks();
  const nowGroups = snapGroups();
  const linksChanged = JSON.stringify(pre.links) !== JSON.stringify(nowLinks);
  const groupsChanged = JSON.stringify(pre.groups) !== JSON.stringify(nowGroups);

  if (!changed.length && !added.length && !removed.length && !linksChanged && !groupsChanged) return null;

  const patch = {
    label: '',
    changed, added, removed,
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
    if (linkSet) {
      links.length = 0;
      for (const l of linkSet) links.push({ parent: l.parent, child: l.child });
    }
    const groupSet = dir === 'before' ? patch.groupsBefore : patch.groupsAfter;
    if (groupSet) {
      for (const g of groups) if (g.el) g.el.remove();
      groups.length = 0;
      for (const g of groupSet) groups.push({ id: g.id, members: g.members.slice() });
    }

    for (const id of [...selected]) if (!cards.some(c => c.id === id)) selected.delete(id);
    hooks.after();
  } finally {
    state.suppressHistory = false;
  }
}

export function canUndo() { return undoStack.length > 0; }
export function canRedo() { return redoStack.length > 0; }
export function undoDepth() { return undoStack.length; }
export function memoryBytes() { return bytes; }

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
  undoStack = [];
  redoStack = [];
  bytes = 0;
}
