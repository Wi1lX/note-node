// 唯一数据源：数组/集合只改内部，标量放 state；不 import 任何模块、不碰 DOM。
export const cards = [];
export const links = [];        // { parent, child }
export const groups = [];       // { id, members: [cardId] }
export const selected = new Set();
export const view = { x: 0, y: 0, k: 1 };

export const state = {
  seq: 0,
  ROOT_ID: null,
  currentCanvas: null,     // 画布 id（不是显示名）
  currentPath: '',         // 画布目录相对 canvases/ 的路径（只用于显示/定位，不参与读写）
  currentName: '',         // 画布显示名
  editingId: null,
  mode: 'normal',          // normal | edit
  relMode: 'idle',         // idle | parent
  parentPick: null,
  suppressHistory: false,
  focusId: null,           // 聚焦/进入节点：这个节点的子树是当前视角
  focusView: null,         // 进入聚焦前的视图
};

export const cardById = id => cards.find(c => c.id === id) || null;
export const groupOf = id => groups.find(g => g.members.indexOf(id) >= 0) || null;
