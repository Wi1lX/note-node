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
  // 真实浏览器里改 className 会同步 classList，模拟器也要跟上，
  // 否则 querySelector('.fold-badge') 这类选择器会永远查不到。
  Object.defineProperty(el, 'className', {
    get() { return Array.from(el._cls).join(' '); },
    set(v) { el._cls = new Set(String(v).trim().split(/\s+/).filter(Boolean)); },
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

// 粘贴用到的两个浏览器 API 的桩：FileReader 立刻给结果，Image 固定 100×50
globalThis.FileReader = class {
  readAsDataURL(file) {
    this.result = file.__dataUrl;
    setTimeout(() => { if (this.onload) this.onload(); }, 0);
  }
};
globalThis.Image = class {
  constructor() { this.naturalWidth = 100; this.naturalHeight = 50; }
  set src(v) { this._src = v; setTimeout(() => { if (this.onload) this.onload(); }, 0); }
  get src() { return this._src; }
};

// ---------------- 断言 ----------------
let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  →  ' + JSON.stringify(extra) : '')); }
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));

// ---------------- 跑 ----------------
const { cards, links, groups, selected, state, cardById } = await import('../state.js');
const { serialize } = await import('../io.js');
const actions = await import('../actions.js');
const history = await import('../history.js');
const { descendantsOf } = await import('../graph.js');

await import('../main.js');
await wait(60);

console.log('\n[1] 启动');
ok(cards.length === 1, '启动后只有一个根节点', cards.length);
ok(state.ROOT_ID != null && cardById(state.ROOT_ID) != null, '根节点 ID 有效');
ok(state.currentName === '笔记 1', '默认画布名', state.currentName);
ok(/^c[0-9a-z]+$/.test(state.currentCanvas), '画布用 id 不用名字', state.currentCanvas);
ok(store.has('node:canvas:' + state.currentCanvas), '启动后已经存过盘', state.currentCanvas);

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

console.log('\n[9] 连续 30 次移动 → 全部撤销');
const deep = cardById(state.ROOT_ID);
const baseX = deep.x;
for (let i = 0; i < 30; i++) { selected.clear(); selected.add(deep.id); actions.nudge(1, 0); }
ok(deep.x === baseX + 30, '连按 30 次右移', deep.x - baseX);
for (let i = 0; i < 30; i++) actions.undo();
ok(deep.x === baseX, '30 次撤销全部还原', deep.x);

console.log('\n[10] 删除后撤销恢复');
const beforeCount = cards.length;
const victim = child.id;
selected.clear(); selected.add(victim); actions.deleteSelected();
ok(cards.length === beforeCount - 1, '删掉了一个节点', cards.length);
actions.undo();
ok(cards.length === beforeCount && !!cardById(victim), '撤销把节点恢复', cards.length);
ok(!!cardById(victim).el, '恢复的节点有 DOM');

console.log('\n[11] 步数上限（差量历史，不是整画布快照）');
const startDepth = history.undoDepth();
for (let i = 0; i < history.MAX_STEPS + 20; i++) {
  selected.clear(); selected.add(state.ROOT_ID); actions.nudge(0, 1);
}
ok(history.undoDepth() <= history.MAX_STEPS, '步数不超过上限', history.undoDepth());
ok(history.undoDepth() >= history.MAX_STEPS - 1, '旧步数被挤掉、新的保留', history.undoDepth());
ok(history.memoryBytes() < history.MAX_BYTES, '内存占用在上限内', history.memoryBytes());

console.log('\n[12] 折叠：父节点收起自己的所有子节点');
const pFold = actions.addTextNode(200, 800, '父', null);
const cFold = actions.addTextNode(420, 800, '子', pFold);
const gFold = actions.addTextNode(620, 800, '孙', cFold);
selected.clear(); selected.add(pFold.id);
actions.toggleCollapse();
ok(pFold.collapsed === true, '父节点标记为收起', pFold.collapsed);
ok(cFold.el.style.display === 'none', '直接子节点被隐藏');
ok(gFold.el.style.display === 'none', '孙节点也被隐藏（整棵子树）');
ok(!!pFold.el.querySelector('.fold-badge'), '父节点出现 +N 角标');
ok(pFold.el.style.display !== 'none', '父节点自己仍然可见');
actions.undo();
ok(pFold.collapsed === false && cFold.el.style.display !== 'none', '撤销后展开');

console.log('\n[13] Ctrl+V 粘贴文字');
const pasteParent = actions.addTextNode(300, 1400, '粘贴目标', null);
selected.clear(); selected.add(pasteParent.id);
win.dispatch('paste', {
  clipboardData: { items: [], getData: () => '第一行\n第二行' },
  preventDefault() {},
});
await wait(20);
const pastedText = cards[cards.length - 1];
ok(pastedText && pastedText.text === '第一行\n第二行', '整段文字进同一个节点', pastedText && pastedText.text);
ok(links.some(l => l.parent === pasteParent.id && l.child === pastedText.id), '文字节点挂在选中节点下');
ok(pastedText.x > pasteParent.x, '落在父节点右侧');

console.log('\n[14] Ctrl+V 粘贴图片');
selected.clear(); selected.add(pasteParent.id);
const fileStub = { __dataUrl: 'data:image/png;base64,AAAA' };
win.dispatch('paste', {
  clipboardData: {
    items: [{ kind: 'file', type: 'image/png', getAsFile: () => fileStub }],
    getData: () => '',
  },
  preventDefault() {},
});
await wait(60);
const pastedImg = cards.find(c => c.type === 'image');
ok(!!pastedImg, '生成了图片节点');
ok(pastedImg && pastedImg.ratio === 2, '宽高比来自图片本身', pastedImg && pastedImg.ratio);
ok(pastedImg && pastedImg.src === fileStub.__dataUrl, '内容原样存为 dataURL');
ok(pastedImg && links.some(l => l.parent === pasteParent.id && l.child === pastedImg.id), '图片节点挂在选中节点下');

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败\n');
process.exit(fail ? 1 : 0);
