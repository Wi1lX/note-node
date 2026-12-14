// 冒烟测试：在 Node 里用最小 DOM 模拟器把整个前端跑起来。
//
// 目的不是还原浏览器，而是回答三个问题：
//   1. 模块依赖图能加载（没有循环 import、没有拼错的导出名）
//   2. 启动链路不抛错（boot → 建库 → 建根节点 → 存盘）
//   3. 核心动作的数据结果正确（新建、换父级、整理、撤销、存读往返）
//
// 跑法：node tests/smoke.mjs

// ---------------- 最小 DOM ----------------
function makeEl(tag) {
  const el = {
    tagName: String(tag).toUpperCase(),
    children: [],
    parent: null,
    style: {},
    dataset: {},
    textContent: '',
    contentEditable: 'false',
    offsetWidth: 120,
    offsetHeight: 44,
    clientWidth: 1200,
    clientHeight: 800,
    _attrs: {},
    _html: '',
    _cls: new Set(),
    _listeners: new Map(),
    classList: {
      add: (c) => el._cls.add(c),
      remove: (c) => el._cls.delete(c),
      toggle: (c, force) => { const on = force === undefined ? !el._cls.has(c) : !!force; if (on) el._cls.add(c); else el._cls.delete(c); return on; },
      contains: (c) => el._cls.has(c),
    },
    appendChild(c) { c.parent = el; el.children.push(c); return c; },
    removeChild(c) { el.children = el.children.filter(x => x !== c); c.parent = null; },
    remove() { if (el.parent) el.parent.removeChild(el); },
    contains(n) { return el.children.indexOf(n) >= 0; },
    closest() { return null; },
    querySelector(sel) { return allDesc(el).filter(e => matchClass(e, sel))[0] || null; },
    querySelectorAll(sel) { return allDesc(el).filter(e => matchClass(e, sel)); },
    setAttribute(k, v) { el._attrs[k] = v; },
    getAttribute(k) { return el._attrs[k]; },
    addEventListener(type, fn, opt) {
      const arr = el._listeners.get(type) || [];
      arr.push({ fn, once: !!(opt && opt.once) });
      el._listeners.set(type, arr);
    },
    removeEventListener(type, fn) {
      el._listeners.set(type, (el._listeners.get(type) || []).filter(x => x.fn !== fn));
    },
    dispatch(type, ev) {
      ev = ev || {};
      ev.target = ev.target || el;
      ev.currentTarget = el;
      ev.preventDefault = ev.preventDefault || (() => {});
      ev.stopPropagation = ev.stopPropagation || (() => {});
      const arr = (el._listeners.get(type) || []).slice();
      for (const l of arr) {
        l.fn.call(el, ev);
        if (l.once) el._listeners.set(type, (el._listeners.get(type) || []).filter(x => x !== l));
      }
    },
    focus() {}, blur() {}, click() {},
    getBoundingClientRect() { return { left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800 }; },
  };
  Object.defineProperty(el, 'innerHTML', {
    get() { return el._html; },
    set(v) { el._html = String(v); if (el._html === '') el.children = []; },
    configurable: true,
  });
  return el;
}

function allDesc(root, out = []) {
  for (const c of root.children) { out.push(c); allDesc(c, out); }
  return out;
}
function matchClass(el, sel) {
  if (!sel.startsWith('.')) return false;
  return sel.split('.').filter(Boolean).every(c => el._cls.has(c));
}

const ids = ['stage', 'world', 'edges', 'zoom', 'status', 'btnParent', 'canvasList', 'vaultPath', 'file', 'hint', 'bar', 'side'];
const map = {};
for (const id of ids) map[id] = makeEl('div');

const body = makeEl('body');
const document = {
  body,
  documentElement: makeEl('html'),
  activeElement: null,
  _byId: map,
  getElementById(id) { return map[id] || null; },
  createElement(tag) { return makeEl(tag); },
  createElementNS(ns, tag) { return makeEl(tag); },
  createRange() { return { selectNodeContents() {}, collapse() {} }; },
  execCommand() { return true; },
  querySelector() { return null; },
  querySelectorAll() { return []; },
};

const store = new Map();
const localStorage = {
  getItem(k) { return store.has(k) ? store.get(k) : null; },
  setItem(k, v) { store.set(k, String(v)); },
  removeItem(k) { store.delete(k); },
};

const win = {
  innerWidth: 1200,
  innerHeight: 800,
  __TAURI__: undefined,
  _listeners: new Map(),
  addEventListener(type, fn, opt) {
    const arr = win._listeners.get(type) || [];
    arr.push({ fn, once: !!(opt && opt.once) });
    win._listeners.set(type, arr);
  },
  removeEventListener(type, fn) {
    win._listeners.set(type, (win._listeners.get(type) || []).filter(x => x.fn !== fn));
  },
  dispatch(type, ev) {
    ev = ev || {};
    ev.preventDefault = ev.preventDefault || (() => {});
    ev.stopPropagation = ev.stopPropagation || (() => {});
    const arr = (win._listeners.get(type) || []).slice();
    for (const l of arr) {
      l.fn(ev);
      if (l.once) win._listeners.set(type, (win._listeners.get(type) || []).filter(x => x !== l));
    }
  },
  getSelection() { return { removeAllRanges() {}, addRange() {} }; },
};

globalThis.document = document;
globalThis.window = win;
globalThis.localStorage = localStorage;
globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 0);
globalThis.confirm = () => true;
globalThis.prompt = () => null;

// ---------------- 断言 ----------------
let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  →  ' + JSON.stringify(extra) : '')); }
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));

// ---------------- 跑 ----------------
const { cards, links, groups, selected, state, cardById, snapshot } = await import('../state.js');
const { serialize } = await import('../io.js');
const actions = await import('../actions.js');
const { descendantsOf } = await import('../graph.js');

await import('../main.js');
await wait(60);

console.log('\n[1] 启动');
ok(cards.length === 1, '启动后只有一个根节点', cards.length);
ok(state.ROOT_ID != null && cardById(state.ROOT_ID) != null, '根节点 ID 有效');
ok(state.currentCanvas === '笔记 1', '默认画布名', state.currentCanvas);
ok(store.has('node:canvas:笔记 1'), '启动后已经存过盘');

const onclickNames = ['newCanvas', 'renameCanvas', 'removeCanvas', 'openVault', 'addText', 'pickImage',
  'insertImage', 'bindSelected', 'unbindSelected', 'unlinkSelected', 'enterMode', 'deleteSelected',
  'locateRoot', 'openCanvas'];
const missing = onclickNames.filter(n => typeof win[n] !== 'function');
ok(missing.length === 0, 'index.html 内联 onclick 需要的函数都挂在 window 上', missing);

console.log('\n[2] 新建与连线');
const child = actions.addTextNode(600, 120, '子节点', cardById(state.ROOT_ID));
ok(cards.length === 2, '新建后 2 个节点', cards.length);
ok(links.length === 1 && links[0].child === child.id, '挂上了父级连线', links[0]);
ok(descendantsOf(state.ROOT_ID).has(child.id), '后代查询包含子节点');

console.log('\n[3] 换父级（单父）');
const grand = actions.addTextNode(800, 300, '孙节点', child);
ok(descendantsOf(child.id).has(grand.id), '孙节点在子树里');
actions.reparent(grand.id, state.ROOT_ID);
const grandParents = links.filter(l => l.child === grand.id);
ok(grandParents.length === 1 && grandParents[0].parent === state.ROOT_ID, '换父级后只剩一个新父级', grandParents);

console.log('\n[4] 一键整理');
const rootBefore = cardById(state.ROOT_ID).x;
actions.runTidy(null);
const root = cardById(state.ROOT_ID);
const kid = cardById(child.id);
ok(root.x === 100, '根节点被排到左列 x=100', root.x);
ok(kid.x > root.x, '子节点在根右侧', { root: root.x, kid: kid.x });

console.log('\n[5] 撤销 / 重做');
actions.undo();
ok(cardById(state.ROOT_ID).x === rootBefore, '撤销把位置还原', cardById(state.ROOT_ID).x);
actions.redo();
ok(cardById(state.ROOT_ID).x === 100, '重做又排回去', cardById(state.ROOT_ID).x);

console.log('\n[6] 存读往返');
const payload = serialize();
const parsed = JSON.parse(payload);
ok(parsed.version === 1, '数据版本号是 1', parsed.version);
ok(parsed.cards.length === cards.length, '序列化节点数一致');
ok(parsed.links.length === links.length, '序列化连线数一致');
const beforeIds = cards.map(c => c.id).sort().join(',');
actions.restoreFrom(payload);
ok(cards.map(c => c.id).sort().join(',') === beforeIds, '还原后 id 不变');
ok(cards.every(c => c.el), '还原后每个节点都有 DOM');

console.log('\n[7] 分组后整理');
const g = { id: 'g99', members: [child.id] };
selected.clear(); selected.add(state.ROOT_ID); selected.add(child.id);
actions.bindSelected();
ok(groups.length === 1, '产生了 1 个绑定组', groups.length);

console.log('\n[8] Ctrl+拖 = 自由移动（走真实指针事件）');
const dragCard = cardById(state.ROOT_ID);
const x0 = dragCard.x, y0 = dragCard.y;
dragCard.el.dispatch('pointerdown', { button: 0, ctrlKey: true, shiftKey: false, clientX: 400, clientY: 300, target: dragCard.el });
win.dispatch('pointermove', { clientX: 430, clientY: 340 });
ok(dragCard.x === x0 + 30 && dragCard.y === y0 + 40, '拖动位移与鼠标一致', { dx: dragCard.x - x0, dy: dragCard.y - y0 });
win.dispatch('pointerup', { clientX: 430, clientY: 340 });
ok(selected.has(dragCard.id), '拖动后节点仍是选中态');

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败\n');
process.exit(fail ? 1 : 0);
