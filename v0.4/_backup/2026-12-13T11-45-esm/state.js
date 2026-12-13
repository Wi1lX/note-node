// 唯一数据源。
//
// 约定：
//   1. 数组/集合/视图对象不整体重新赋值，只改内部（所以是 const）。
//   2. 标量（id 序号、根节点、当前画布、模式）统一放在 state 对象里，
//      避免 ES module 的 live binding 只能读不能写。
//   3. 这一层不 import 任何东西，也不碰 DOM。

export const cards = [];
export const links = [];        // { parent, child }
export const groups = [];       // { id, members: [cardId] }
export const selected = new Set();
export const view = { x: 0, y: 0, k: 1 };

export const undoStack = [];
export const redoStack = [];
export const UNDO_LIMIT = 10;

export const state = {
  seq: 0,
  ROOT_ID: null,
  currentCanvas: null,
  editingId: null,
  mode: 'normal',          // normal | edit
  relMode: 'idle',         // idle | parent
  parentPick: null,
  suppressHistory: false,
};

export const cardById = (id) => cards.find(c => c.id === id) || null;
export const groupOf = (id) => groups.find(g => g.members.indexOf(id) >= 0) || null;

// 撤销用的快照：只含数据，不含 view 和 DOM。
export function snapshot() {
  return JSON.stringify({
    rootId: state.ROOT_ID,
    cards: cards.map(c => ({ id: c.id, type: c.type, x: c.x, y: c.y, w: c.w,
      text: c.text || '', src: c.src || null, ratio: c.ratio || 1, collapsed: !!c.collapsed })),
    links: links.map(l => ({ parent: l.parent, child: l.child })),
    groups: groups.map(g => ({ id: g.id, members: g.members.slice() }))
  });
}

export function pushHistory() {
  if (state.suppressHistory) return;
  const s = snapshot();
  if (undoStack.length && undoStack[undoStack.length - 1] === s) return;
  undoStack.push(s);
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  redoStack.length = 0;
}
