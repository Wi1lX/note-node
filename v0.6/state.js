// 唯一数据源。
//
// 约定：
//   1. 数组/集合/视图对象不整体重新赋值，只改内部（所以是 const）。
//   2. 标量（id 序号、根节点、当前画布、模式）统一放在 state 对象里，
//      避免 ES module 的 live binding 只能读不能写。
//   3. 这一层不 import 任何东西，也不碰 DOM；撤销栈在 history.js，不在这里。

export const cards = [];
export const links = [];        // { parent, child }
export const groups = [];       // { id, members: [cardId] }
export const selected = new Set();
export const view = { x: 0, y: 0, k: 1 };

export const state = {
  seq: 0,
  ROOT_ID: null,
  currentCanvas: null,     // 画布 id（不是显示名）
  currentName: '',         // 画布显示名
  editingId: null,
  mode: 'normal',          // normal | edit
  relMode: 'idle',         // idle | parent
  parentPick: null,
  suppressHistory: false,
  focusId: null,           // 聚焦/进入节点：这个节点的子树成为"当前视角"
  focusView: null,         // 进入聚焦前的视图，退出时恢复
};

export const cardById = (id) => cards.find(c => c.id === id) || null;
export const groupOf = (id) => groups.find(g => g.members.indexOf(id) >= 0) || null;
