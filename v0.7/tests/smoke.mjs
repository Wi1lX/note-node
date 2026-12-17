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

const ids = ['stage', 'world', 'edges', 'zoom', 'status', 'btnParent', 'canvasList', 'vaultPath', 'file', 'crumb', 'bar', 'side'];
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
const { cards, links, groups, selected, view, state, cardById } = await import('../state.js');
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
  'insertImage', 'bindSelected', 'unbindSelected', 'unlinkSelected', 'setGroupRep', 'enterMode', 'deleteSelected',
  'locateRoot', 'openCanvas', 'openSettings'];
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

console.log('\n[8] 手动模式下拖动 = 自由移动（走真实指针事件）');
const S0 = await import('../settings.js');
S0.settings.mode = 'manual';
const dragCard = cardById(state.ROOT_ID);
const x0 = dragCard.x, y0 = dragCard.y;
dragCard.el.dispatch('pointerdown', { button: 0, ctrlKey: false, shiftKey: false, clientX: 400, clientY: 300, target: dragCard.el });
win.dispatch('pointermove', { clientX: 430, clientY: 340 });
ok(dragCard.x === x0 + 30 && dragCard.y === y0 + 40, '拖动位移与鼠标一致', { dx: dragCard.x - x0, dy: dragCard.y - y0 });
win.dispatch('pointerup', { clientX: 430, clientY: 340 });
ok(selected.has(dragCard.id), '拖动后节点仍是选中态');
// pointercancel（窗口失焦/系统取消）后不得继续粘着鼠标
dragCard.el.dispatch('pointerdown', { button: 0, target: dragCard.el, clientX: 400, clientY: 300 });
win.dispatch('pointermove', { clientX: 410, clientY: 310 });
win.dispatch('pointercancel', {});
const stuckX = dragCard.x, stuckY = dragCard.y;
win.dispatch('pointermove', { clientX: 500, clientY: 500 });
ok(dragCard.x === stuckX && dragCard.y === stuckY, 'pointercancel 后节点不再粘着鼠标', { x: dragCard.x, y: dragCard.y });
S0.settings.mode = 'auto';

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

console.log('\n[15] u = 撤销');
const uCard = actions.addTextNode(100, 1600, 'U', null);
selected.clear(); selected.add(uCard.id);
const ux = uCard.x;
actions.nudge(5, 0);
win.dispatch('keydown', { key: 'u' });
ok(cardById(uCard.id).x === ux, '按 u 撤销一次移动', cardById(uCard.id).x - ux);

console.log('\n[16] za = 整棵子树展开/收起');
const rootCard = cardById(state.ROOT_ID);
const lvl1 = actions.addTextNode(300, 2100, 'L1', rootCard);
const lvl2 = actions.addTextNode(500, 2100, 'L2', lvl1);
const otherRoot = actions.addTextNode(200, 2300, 'other', null);
actions.addTextNode(400, 2300, 'other-kid', otherRoot);

selected.clear(); selected.add(rootCard.id);
win.dispatch('keydown', { key: 'z' });
win.dispatch('keydown', { key: 'a' });
ok(rootCard.collapsed === true && lvl1.el.style.display === 'none', '全部展开时 za：收起整棵');

win.dispatch('keydown', { key: 'z' });
win.dispatch('keydown', { key: 'a' });
ok(rootCard.collapsed === false && lvl1.el.style.display !== 'none', '再按 za：整棵展开');
ok(lvl1.collapsed === false && lvl2.el.style.display !== 'none', '孙节点也一起展开');
ok(otherRoot.collapsed === false, '不影响其它节点');

// 里层有收起的分支时，za 先把整棵展开
actions.setCollapsedOf(lvl1, true);
selected.clear(); selected.add(rootCard.id);
win.dispatch('keydown', { key: 'z' });
win.dispatch('keydown', { key: 'a' });
ok(lvl1.collapsed === false && lvl2.el.style.display !== 'none', '有收起的后代时，za 展开整棵');

// 对中间节点同样生效
selected.clear(); selected.add(lvl1.id);
win.dispatch('keydown', { key: 'z' });
win.dispatch('keydown', { key: 'a' });
ok(lvl1.collapsed === true && lvl2.el.style.display === 'none', '对中间节点：收起它的整棵');
win.dispatch('keydown', { key: 'z' });
win.dispatch('keydown', { key: 'a' });
ok(lvl1.collapsed === false && lvl2.el.style.display !== 'none', '再按一次：展开它的整棵');

console.log('\n[17] gb / gB 绑定与解绑');
const b1 = actions.addTextNode(200, 2000, 'b1', null);
const b2 = actions.addTextNode(400, 2000, 'b2', null);
const groupsBefore = groups.length;
selected.clear(); selected.add(b1.id); selected.add(b2.id);
win.dispatch('keydown', { key: 'g' });
win.dispatch('keydown', { key: 'b' });
ok(groups.length === groupsBefore + 1, 'gb 绑定', groups.length);
selected.clear(); selected.add(b1.id); selected.add(b2.id);
win.dispatch('keydown', { key: 'g' });
win.dispatch('keydown', { key: 'b' });
ok(groups.length === groupsBefore, '再按 gb 解绑（同一个键来回切）', groups.length);

console.log('\n[18] Shift+方向 加选');
selected.clear(); selected.add(state.ROOT_ID);
win.dispatch('keydown', { key: 'ArrowRight', shiftKey: true });
ok(selected.size === 2, 'Shift+右 加选一个节点', selected.size);

console.log('\n[19] 右键双击 = 折叠');
const rp = actions.addTextNode(200, 2200, 'R', null);
actions.addTextNode(400, 2200, 'r1', rp);
rp.el.dispatch('pointerdown', { button: 2, clientX: 100, clientY: 100 });
rp.el.dispatch('pointerdown', { button: 2, clientX: 100, clientY: 100 });
ok(rp.collapsed === true, '右键双击折叠', rp.collapsed);

console.log('\n[20] 设置');
const S = await import('../settings.js');
ok(S.settings.layout === 'columns', '默认排版是对齐列', S.settings.layout);
S.settings.showGroups = true; S.applySettings();
ok(document.body.classList.contains('show-groups'), '显示组框开关生效');
S.settings.showGroups = false; S.applySettings();
ok(!document.body.classList.contains('show-groups'), '关掉后移除组框');

console.log('\n[21] 视野：gg 居中 / G 最新 / 选中自动可见');
const R = await import('../render.js');
const stageEl = document.getElementById('stage');
selected.clear();
R.locateRoot();
const st = stageEl.getBoundingClientRect();
const qRoot = R.screenRectOf(cardById(state.ROOT_ID));
ok(Math.abs((qRoot.left + qRoot.right) / 2 - st.width / 2) < 1.5, 'gg 水平居中',
  { center: (qRoot.left + qRoot.right) / 2, want: st.width / 2 });
ok(Math.abs((qRoot.top + qRoot.bottom) / 2 - st.height / 2) < 1.5, 'gg 垂直居中',
  { center: (qRoot.top + qRoot.bottom) / 2, want: st.height / 2 });

const posBefore = { x: view.x, y: view.y };
R.ensureVisible(cardById(state.ROOT_ID));
ok(view.x === posBefore.x && view.y === posBefore.y, '已在视野内就不动');

const farCard = actions.addTextNode(6000, 5000, 'far', null);
R.ensureVisible(farCard);
const qFar = R.screenRectOf(farCard);
ok(qFar.right <= st.right - 20 && qFar.bottom <= st.bottom - 20 && qFar.left >= st.left,
  '远节点被最小位移挪进视野', { qFar, st: { l: st.left, r: st.right, b: st.bottom } });

R.locateNewest();
const newest = cards.reduce((a, b) => (b.id > a.id ? b : a));
const qNew = R.screenRectOf(newest);
ok(Math.abs((qNew.left + qNew.right) / 2 - st.width / 2) < 1.5, 'G 跳到最新节点并居中');

console.log('\n[22] 自动整理不额外占用撤销步数');
// A. 新建：一次撤销要同时撤掉节点和自动整理造成的位移
const preNew = new Map(cards.map(c => [c.id, { x: c.x, y: c.y }]));
const autoNew = actions.addTextNode(120, 6000, 'AUTO', cardById(state.ROOT_ID));
ok(cards.length === preNew.size + 1, '新建了一个节点');
actions.undo();
ok(cards.length === preNew.size && !cardById(autoNew.id), '一次撤销撤掉新建');
ok(cards.every(c => {
  const p = preNew.get(c.id);
  return p && c.x === p.x && c.y === p.y;
}), '自动整理产生的位移一并回退');

// B. 换父级：一次撤销恢复旧父级 + 位置
const rpParent = actions.addTextNode(200, 4200, 'RP', null);
const rpKid = actions.addTextNode(400, 4200, 'RK', rpParent);
const rpTarget = actions.addTextNode(200, 4500, 'RT', null);
actions.addTextNode(400, 4500, 'RT2', rpTarget);
const preReparent = new Map(cards.map(c => [c.id, { x: c.x, y: c.y }]));
actions.reparent(rpKid.id, rpTarget.id);
ok(!links.some(l => l.child === rpKid.id && l.parent === rpParent.id), '换父级生效');
actions.undo();
ok(links.some(l => l.child === rpKid.id && l.parent === rpParent.id), '一次撤销恢复旧父级');
ok(cards.every(c => {
  const p = preReparent.get(c.id);
  return p && c.x === p.x && c.y === p.y;
}), '换父级的整理位移也一起回退');

// C. 图片缩放：一次撤销恢复宽度和位置
const imgParent = actions.addTextNode(200, 4800, 'IP', null);
const imgCard = actions.addImageNode(imgParent, 'data:image/png;base64,AA', 2, null);
const preResize = { w: imgCard.w, x: imgCard.x, y: imgCard.y };
const grip = imgCard.el.querySelector('.grip');
grip.dispatch('pointerdown', { clientX: 0, clientY: 0 });
win.dispatch('pointermove', { clientX: 120, clientY: 0 });
win.dispatch('pointerup', { clientX: 120, clientY: 0 });
ok(imgCard.w !== preResize.w, '缩放生效');
actions.undo();
ok(imgCard.w === preResize.w, '一次撤销恢复宽度', imgCard.w);

// D. 文字编辑：一次撤销恢复文字和整理位移
const txtParent = actions.addTextNode(200, 5200, 'TP', null);
const txtCard = actions.addTextNode(400, 5200, '短', txtParent);
const preTextX = txtCard.x;
txtCard.x = 9000; txtCard.y = 9000;      // 手动打散，制造"需要整理"的状态
R.startEditing(txtCard);
txtCard.body.textContent = '变长了很多的文字';
txtCard.body.dispatch('blur');
ok(txtCard.text === '变长了很多的文字', '编辑提交');
ok(txtCard.x !== 9000, '编辑后自动整理归位');
actions.undo();
ok(txtCard.text === '短', '一次撤销恢复文字');
ok(txtCard.x === 9000 && txtCard.y === 9000, '编辑期间的位置变化一并回退', { x: txtCard.x, y: txtCard.y });

console.log('\n[23] 整理是全画布 + 新建后视图居中');
const farRoot = actions.addTextNode(9000, 9000, 'far-root', null);
ok(farRoot.x === 9000, '刚建的独立根还在原地');
selected.clear(); selected.add(state.ROOT_ID);
if (state.mode === 'edit') state.mode = 'normal';
actions.createChild();
const madeKid = R.selectedCard();
ok(farRoot.x !== 9000, '在别的子树里新建，画布其它部分也被重排（全局整理）', farRoot.x);
const qk = R.screenRectOf(madeKid);
ok(Math.abs((qk.left + qk.right) / 2 - st.width / 2) < 1.5,
  '新建后视图居中到新节点', { center: (qk.left + qk.right) / 2, want: st.width / 2 });

console.log('\n[24] 单父约束 + 连父子防环');
const mpP = actions.addTextNode(200, 7000, 'MP', null);
const mpC = actions.addTextNode(400, 7000, 'MC', cardById(state.ROOT_ID));
actions.enterMode('parent');
mpP.el.dispatch('pointerdown', { button: 0, target: mpP.el });
mpC.el.dispatch('pointerdown', { button: 0, target: mpC.el });
const parentsOfC = links.filter(l => l.child === mpC.id);
ok(parentsOfC.length === 1 && parentsOfC[0].parent === mpP.id, '连父子后只有一个父级', parentsOfC);
actions.enterMode('parent');
mpC.el.dispatch('pointerdown', { button: 0, target: mpC.el });
mpP.el.dispatch('pointerdown', { button: 0, target: mpP.el });
ok(!links.some(l => l.parent === mpC.id && l.child === mpP.id), '反向连成环被拒绝');

console.log('\n[25] 同一节点编辑两次，Tab 只插一次');
state.mode = 'normal'; state.editingId = null;   // 前面的用例可能停在编辑态
let tabCalls = 0;
const origExec = document.execCommand;
document.execCommand = function () { tabCalls++; return true; };
const tabCard = actions.addTextNode(200, 7400, 'TAB', null);
R.startEditing(tabCard);
tabCard.body.dispatch('keydown', { key: 'Tab' });
tabCard.body.dispatch('blur');
R.startEditing(tabCard);
tabCard.body.dispatch('keydown', { key: 'Tab' });
tabCard.body.dispatch('blur');
document.execCommand = origExec;
ok(tabCalls === 2, '两次编辑各只插一次（监听不累积）', tabCalls);

console.log('\n[26] c 连子 / d 断子 / R 不跳视野');
state.mode = 'normal'; state.editingId = null;
const fBase = actions.addTextNode(200, 8000, 'FB', cardById(state.ROOT_ID)); // 有父级、没子节点
const fOther = actions.addTextNode(400, 8000, 'FO', null);
selected.clear(); selected.add(fBase.id);
win.dispatch('keydown', { key: 'c' });
ok(state.parentPick === fBase.id && state.relMode === 'parent', 'c：有父级的节点也能选子节点', state.parentPick);
fOther.el.dispatch('pointerdown', { button: 0, target: fOther.el });
ok(links.some(l => l.parent === fBase.id && l.child === fOther.id), '再点一个节点成为它的子节点');
ok(links.some(l => l.child === fBase.id && l.parent === state.ROOT_ID), 'c 不会断开它自己的父级');

selected.clear(); selected.add(fBase.id);
win.dispatch('keydown', { key: 'd' });
ok(!links.some(l => l.parent === fBase.id), 'd：断开它的所有子节点');
ok(links.some(l => l.child === fBase.id && l.parent === state.ROOT_ID), 'd 也不动它自己的父级');

selected.clear(); selected.add(fBase.id);
const anchorBefore = R.screenRectOf(fBase);
win.dispatch('keydown', { key: 'R' });
const anchorAfter = R.screenRectOf(fBase);
ok(Math.abs(anchorBefore.left - anchorAfter.left) < 1.5 && Math.abs(anchorBefore.top - anchorAfter.top) < 1.5,
  'R 整理后锚点还在原来的屏幕位置', { before: anchorBefore, after: anchorAfter });

let ctrlRPrevented = false;
fBase.x = 9000;
win.dispatch('keydown', { key: 'r', ctrlKey: true, preventDefault: function () { ctrlRPrevented = true; } });
ok(ctrlRPrevented, 'Ctrl+R 被拦截（不会刷新页面）');
ok(fBase.x !== 9000, 'Ctrl+R 触发的是整理');

console.log('\n[27] 手动模式 R：没选中不整张，选中只排那棵');
state.mode = 'normal'; state.editingId = null;
S0.settings.mode = 'manual';
selected.clear();
const preManual = cards.map(c => ({ id: c.id, x: c.x, y: c.y }));
win.dispatch('keydown', { key: 'R' });
ok(cards.every(c => {
  const p = preManual.find(x => x.id === c.id);
  return p && c.x === p.x && c.y === p.y;
}), '没选中时 R 什么都不做');

const t1 = actions.addTextNode(100, 9000, 'T1', null);
actions.addTextNode(300, 9050, 'T1C', t1);
const t2 = actions.addTextNode(3000, 9000, 'T2', null);
actions.addTextNode(3200, 9050, 'T2C', t2);
selected.clear(); selected.add(t1.id);
const t2Before = { x: t2.x, y: t2.y };
win.dispatch('keydown', { key: 'R' });
ok(t2.x === t2Before.x && t2.y === t2Before.y, '手动模式只排选中那棵，另一棵不动');
S0.settings.mode = 'auto';

console.log('\n[28] c 连接模式可以退出');
state.mode = 'normal'; state.editingId = null;
selected.clear(); selected.add(state.ROOT_ID);
win.dispatch('keydown', { key: 'c' });
ok(state.relMode === 'parent', 'c 进入连接模式');
win.dispatch('keydown', { key: 'Escape' });
ok(state.relMode === 'idle' && state.parentPick === null, 'Esc 退出连接模式');

selected.clear(); selected.add(state.ROOT_ID);
win.dispatch('keydown', { key: 'c' });
stageEl.dispatch('pointerdown', { button: 0, target: stageEl });
ok(state.relMode === 'idle', '点空白也能退出连接模式');

console.log('\n[29] 图片资源：命名 + 浏览器降级');
const ioMod = await import('../io.js');
ok(ioMod.newAssetName('data:image/png;base64,AA').endsWith('.png'), 'png 文件扩展名');
ok(ioMod.newAssetName('data:image/jpeg;base64,AA').endsWith('.jpg'), 'jpeg 转成 .jpg');
ok(ioMod.newAssetName('data:image/svg+xml;base64,AA').endsWith('.svg'), 'svg 扩展名');
ok(ioMod.newAssetName('data:image/bmp;base64,AA').endsWith('.bmp'), 'bmp 扩展名');
ok(ioMod.newAssetName('data:image/x-icon;base64,AA').endsWith('.ico'), 'ico 扩展名');
ok(ioMod.newAssetName('data:image/avif;base64,AA').endsWith('.avif'), 'avif 扩展名');
const savedDataUrl = await ioMod.saveAsset('data:image/png;base64,AA');
ok(savedDataUrl === 'data:image/png;base64,AA', '浏览器模式没有文件系统，保持 dataURL');
const loadedPath = await ioMod.loadAsset('png/a.png');
ok(loadedPath === 'png/a.png', '浏览器模式把路径原样当 URL');
const assetCard = actions.addImageNode(pasteParent, 'png/x.png', 2, 0);
ok(!!assetCard.el, 'png/ 路径的图片节点能正常渲染');

console.log('\n[30] 大纲树 → 画布');
state.suppressHistory = true;
actions.clearAll(); state.seq = 0;
const treeRoots = [{
  text: '根', note: '备注', images: [],
  children: [{ text: '子A', note: '', images: [], children: [] }],
}];
const builtRoot = actions.buildTree(treeRoots, '政治');
ok(builtRoot === cards[0].id, '返回根节点 id');
ok(cards[0].text === '政治', '先建文档标题根节点', cards[0].text);
ok(cards.length === 3 && links.length === 2, '根 + 两个节点、两条线', { cards: cards.length, links: links.length });
ok(cards[1].text === '根\n\n备注', '顶层 outline 挂在根下，备注并进正文');
ok(links[0].parent === builtRoot && links[0].child === cards[1].id, '第一条线：根 → 顶层节点');
ok(links[1].parent === cards[1].id && links[1].child === cards[2].id, '第二条线：顶层 → 子节点');
state.suppressHistory = false;

console.log('\n[31] 改名同步：根节点 ↔ 画布名（浏览器路径）');
state.suppressHistory = true;
actions.clearAll(); state.seq = 0;
const renameRoot = actions.addTextNode(0, 0, '旧名字', null);
state.ROOT_ID = renameRoot.id;
state.suppressHistory = false;
state.currentCanvas = 'test-rename-canvas';
state.currentName = '旧名字';
localStorage.setItem('node:canvas:test-rename-canvas', JSON.stringify({ id: 'test-rename-canvas', name: '旧名字' }));
await actions.renameCurrentCanvas('新名字');
ok(renameRoot.text === '新名字', '根节点文字跟着改', renameRoot.text);
ok(state.currentName === '新名字', '画布名跟着改', state.currentName);
let storedName = null;
try { storedName = JSON.parse(localStorage.getItem('node:canvas:test-rename-canvas')).name; } catch (e) {}
ok(storedName === '新名字', '存储里的 name 跟着改', storedName);

console.log('\n[32] 滚轮：普通=上下移动，Ctrl+滚轮=缩放');
view.x = 0; view.y = 0; view.k = 1;
const wheelStage = document.getElementById('stage');
wheelStage.dispatch('wheel', { deltaY: 120, deltaMode: 0, ctrlKey: false, clientX: 300, clientY: 200 });
ok(view.y === -120 && view.k === 1 && view.x === 0, '普通滚轮只上下移动画布', { x: view.x, y: view.y, k: view.k });
const kBefore = view.k;
wheelStage.dispatch('wheel', { deltaY: -100, deltaMode: 0, ctrlKey: true, clientX: 300, clientY: 200 });
ok(view.k > kBefore, 'Ctrl+滚轮放大', { before: kBefore, after: view.k });
ok(view.y !== -120, '缩放会调整视口偏移（锚定光标）', view.y);

console.log('\n[33] zv/zb 进入节点与退出');
state.suppressHistory = true;
actions.clearAll(); state.seq = 0;
const fRoot = actions.addTextNode(0, 0, '根', null);
state.ROOT_ID = fRoot.id;
const fA = actions.addTextNode(200, 0, 'A', fRoot);
const fA1 = actions.addTextNode(400, 0, 'A1', fA);
const fB = actions.addTextNode(200, 300, 'B', fRoot);
state.suppressHistory = false;

selected.clear(); selected.add(fA.id);
win.dispatch('keydown', { key: 'z' });
win.dispatch('keydown', { key: 'v' });
ok(state.focusId === fA.id, 'zv 进入选中节点');
ok(fRoot.el.style.display === 'none' && fB.el.style.display === 'none', '聚焦后只显示该节点子树');
ok(fA.el.style.display !== 'none' && fA1.el.style.display !== 'none', '子树可见');
const crumbEl = document.getElementById('crumb');
ok(crumbEl && crumbEl.hidden === false, '聚焦时路径条出现');

win.dispatch('keydown', { key: 'z' });
win.dispatch('keydown', { key: 'b' });
ok(state.focusId === null, 'zb 退出聚焦');
ok(fRoot.el.style.display !== 'none', '退出后其它节点重新可见');
ok(crumbEl.hidden === true, '退出后路径条隐藏');

// Esc 也能退
actions.enterFocus(fA.id);
win.dispatch('keydown', { key: 'Escape' });
ok(state.focusId === null, 'Esc 退出聚焦');

console.log('\n[34] 宽度为 0 的历史卡片会被修复');
state.suppressHistory = true;
actions.restoreFrom(JSON.stringify({
  rootId: 1,
  cards: [
    { id: 1, type: 'text', x: 0, y: 0, w: 0, text: '根节点', collapsed: false, ratio: 1 },
    { id: 2, type: 'text', x: 0, y: 0, w: 0, text: '子节点', collapsed: false, ratio: 1 },
  ],
  links: [{ parent: 1, child: 2 }],
  groups: [],
}));
ok(cards.every(c => c.w > 4), '加载后宽度不再是 0', cards.map(c => c.w));
const L = await import('../layout.js');
L.tidyLayout(cards, links, [], () => 44, null);
ok(cards[1].x > cards[0].x + 60, '整理后子节点在父节点右侧，不再挤成竖线', { p: cards[0].x, c: cards[1].x });
state.suppressHistory = false;

console.log('\n[35] Markdown 文本节点 + 自动拓宽');
state.suppressHistory = true;
actions.clearAll(); state.seq = 0;
const emptyNode = actions.addTextNode(0, 0, '', null);
ok(emptyNode.w === 44, '新文字节点初始宽度 = 一个字（空节点不自动拓宽）', emptyNode.w);
actions.clearAll(); state.seq = 0;
const mdRoot = actions.addTextNode(0, 0, '# 标题\n\n**粗** 和 `码`', null);
state.ROOT_ID = mdRoot.id;
state.suppressHistory = false;
ok(!!mdRoot.el.querySelector('.grip-w'), '文字节点有宽度把手');
ok(/<h1>标题<\/h1>/.test(mdRoot.body.innerHTML), '标题被渲染', mdRoot.body.innerHTML);
ok(/<strong>粗<\/strong>/.test(mdRoot.body.innerHTML), '粗体被渲染');
ok(mdRoot.text === '# 标题\n\n**粗** 和 `码`', '源码原样保留在 text 里');
ok(mdRoot.w > 44, '有内容的窄节点自动拓宽', mdRoot.w);
mdRoot.w = 400; mdRoot.text = '';
ok(R.autoWidthText(mdRoot) && mdRoot.w === 44, '清空内容后宽度收回到一个字', mdRoot.w);
mdRoot.wManual = true; mdRoot.w = 100;
ok(R.autoWidthText(mdRoot) === false && mdRoot.w === 100, '手动调宽过后不再自动拓宽');

console.log('\n[36] 图片标题栏（默认隐藏 + 可切换）');
const img = actions.addImageNode(mdRoot, 'png/x.png', 2, 0);
ok(img.title === '' && !img.el.querySelector('.img-title') && img.titleShow === false, '默认无标题、不显示标题栏');
actions.applyImageEdit(img, { title: '示例图' });
ok(img.src === 'png/x.png' && img.ratio === 2, '只改标题不动图片');
ok(!img.el.querySelector('.img-title'), '有标题但默认隐藏，不渲染标题栏');
actions.applyImageEdit(img, { titleShow: true });
const titleEl = img.el.querySelector('.img-title');
ok(!!titleEl && titleEl.textContent === '示例图', '打开「显示标题」后才出现标题栏', titleEl && titleEl.textContent);
const savedImg = JSON.parse(serialize());
ok(savedImg.cards.some(c => c.title === '示例图' && c.titleShow === true), '序列化包含标题和显示开关');
actions.restoreFrom(JSON.stringify(savedImg));
const back = cards.find(c => c.type === 'image');
ok(back && back.title === '示例图' && back.titleShow === true, '还原后标题和开关还在');
ok(!!back.el.querySelector('.img-title'), '还原后标题栏还在');
actions.applyImageEdit(back, { titleShow: false });
ok(!back.el.querySelector('.img-title'), '关闭「显示标题」后标题栏消失');
actions.applyImageEdit(back, { title: '' });
ok(back.title === '' && !back.el.querySelector('.img-title'), '清空标题后也没有标题栏');

console.log('\n[37] 节点跳转（搜索/链接目标）');
state.suppressHistory = true;
actions.clearAll(); state.seq = 0;
const jRoot = actions.addTextNode(0, 0, '根', null);
state.ROOT_ID = jRoot.id;
const jTarget = actions.addTextNode(300, 200, '目标节点', jRoot);
const jOther = actions.addTextNode(300, 500, '另一个节点', jRoot);
state.suppressHistory = false;
R.selectOnly(null);
ok(actions.jumpToNode(jTarget.id) === true && selected.has(jTarget.id), 'jumpToNode 选中目标');
const jr = R.screenRectOf(jTarget);
const js = document.getElementById('stage').getBoundingClientRect();
ok(Math.abs((jr.left + jr.right) / 2 - js.width / 2) < 1.5 && Math.abs((jr.top + jr.bottom) / 2 - js.height / 2) < 1.5, 'jumpToNode 把目标居中');
actions.enterFocus(jTarget.id);
ok(state.focusId === jTarget.id, '进入聚焦');
actions.jumpToNode(jOther.id);
ok(state.focusId === null && selected.has(jOther.id), '跳转到聚焦外的节点会先退出聚焦');

console.log('\n[38] 拖动后再整理：节点 DOM 必须跟随数据位置');
state.suppressHistory = true;
actions.clearAll(); state.seq = 0;
const dRoot = actions.addTextNode(0, 0, 'DOM根', null);
state.ROOT_ID = dRoot.id;
const dKid = actions.addTextNode(300, 200, 'DOM子', dRoot);
state.suppressHistory = false;
actions.runTidy(null);
S0.settings.mode = 'manual';
dRoot.el.dispatch('pointerdown', { button: 0, target: dRoot.el, clientX: 0, clientY: 0 });
win.dispatch('pointermove', { clientX: 30 / view.k, clientY: 40 / view.k });
win.dispatch('pointerup', {});
S0.settings.mode = 'auto';
actions.runTidy(null);
ok(dRoot.el.style.left === dRoot.x + 'px' && dRoot.el.style.top === dRoot.y + 'px',
  '拖动后整理，节点 DOM 回到整理后的坐标', { dom: [dRoot.el.style.left, dRoot.el.style.top], data: [dRoot.x, dRoot.y] });
ok(dKid.el.style.left === dKid.x + 'px' && dKid.el.style.top === dKid.y + 'px',
  '子节点 DOM 同样跟随', { dom: [dKid.el.style.left, dKid.el.style.top], data: [dKid.x, dKid.y] });

console.log('\n[39] 节点树复制 / 粘贴与侧边树接口');
state.suppressHistory = true;
actions.clearAll(); state.seq = 0;
const tRoot = actions.addTextNode(0, 0, '树根', null);
state.ROOT_ID = tRoot.id;
const tChild = actions.addTextNode(200, 0, '子节点', tRoot);
const tGrand = actions.addTextNode(400, 0, `见 (node:${tChild.id})`, tChild);
state.suppressHistory = false;
const nodeclip = await import('../nodeclip.js');
const treePayload = nodeclip.buildTreePayload([tRoot.id]);
ok(!!treePayload && treePayload.nodes.length === 3 && treePayload.links.length === 2,
  '复制子树包含全部后代和内部连线', treePayload && { nodes: treePayload.nodes.length, links: treePayload.links.length });
const htmlClip = `<div data-note-tree="${encodeURIComponent(JSON.stringify(treePayload))}">大纲</div>`;
const treeParsed = nodeclip.parseTreeClipboard(htmlClip, '');
ok(!!treeParsed && treeParsed.nodes.length === 3, '从剪贴板 HTML 解析回节点树');
const oldIds = treePayload.nodes.map(n => n.id);
const beforeCards = cards.length, beforeLinks = links.length;
const prevCanvas = state.currentCanvas;
state.currentCanvas = 'otherCanvas';
const added = await nodeclip.pasteTreePayload(treeParsed);
ok(added === 3 && cards.length === beforeCards + 3, '粘贴后新增 3 个节点', added);
const newNodes = cards.slice(beforeCards);
ok(newNodes.every(c => !oldIds.includes(c.id)), '粘贴节点使用新 id');
ok(links.length === beforeLinks + 3, '粘贴恢复内部连线并把根挂到当前选中节点', links.length - beforeLinks);
const newChild = newNodes[1], newGrand = newNodes[2];
ok(newGrand.text === `见 (node:${newChild.id})`, '正文里的节点链接重映射到新 id', newGrand.text);

const Tree = await import('../tree.js');
localStorage.setItem('node:canvas:treeCanvas', JSON.stringify({
  version: 1, id: 'treeCanvas', name: '树画布',
  cards: [{ id: 1, type: 'text', x: 0, y: 0, w: 220, text: '跨画布关键词 A' }],
  links: [], groups: [],
}));
localStorage.setItem('node:canvas:index', JSON.stringify(['treeCanvas']));
state.currentCanvas = 'treeCanvas';
await Tree.refreshTree();
const entries = Tree.allEntries();
ok(entries.some(e => e.kind === 'canvas' && e.id === 'treeCanvas'), '侧边树接口能列出画布');
ok(Tree.entryById('treeCanvas') != null, '侧边树按 id 查找画布');
ok(Tree.confirmDialog instanceof Function, '确认弹窗接口存在');
ok(Tree.treeMove instanceof Function, '移动到文件夹接口存在');

localStorage.setItem('node:canvas:treeCanvasB', JSON.stringify({
  version: 1, id: 'treeCanvasB', name: '另一画布',
  cards: [{ id: 1, type: 'text', x: 0, y: 0, w: 220, text: '跨画布关键词命中' }],
  links: [], groups: [],
}));
localStorage.setItem('node:canvas:index', JSON.stringify(['treeCanvas', 'treeCanvasB']));
const hits = await ioMod.searchCanvases('跨画布关键词');
ok(hits.some(h => h.canvasId === 'treeCanvas') && hits.some(h => h.canvasId === 'treeCanvasB'),
  '全库搜索在浏览器模式覆盖所有画布', hits);

console.log('\n[40] 自动模式下收起 / 展开后全局整理');
state.suppressHistory = true;
actions.clearAll(); state.seq = 0;
const cgParent = actions.addTextNode(0, 0, 'CG', null);
state.ROOT_ID = cgParent.id;
const cgKid = actions.addTextNode(300, 0, 'CGK', cgParent);
const cgFar = actions.addTextNode(9000, 9000, 'CGF', null);
state.suppressHistory = false;
S0.settings.mode = 'auto';
cgFar.x = 7777; cgFar.y = 7777;
actions.setCollapsedOf(cgParent, true);
ok(cgParent.collapsed === true && cgFar.x !== 7777, '收起后自动全局整理', { x: cgFar.x, y: cgFar.y });
actions.undo();
ok(cgParent.collapsed === false && cgFar.x === 7777 && cgFar.y === 7777,
  '一次撤销同时恢复折叠和整理位移', { x: cgFar.x, y: cgFar.y });

selected.clear(); selected.add(cgParent.id);
actions.toggleOneLevel();
ok(cgParent.collapsed === true && cgFar.x !== 7777, '展开一层折叠后自动全局整理', { x: cgFar.x, y: cgFar.y });
cgFar.x = 8888; cgFar.y = 8888;
actions.toggleSubtree();
ok(cgParent.collapsed === false && cgFar.x !== 8888, '整棵展开后自动全局整理', { x: cgFar.x, y: cgFar.y });

console.log('\n[41] 组代表：组外父子只挂代表');
const { groupRepId, isGroupRep } = await import('../graph.js');
state.suppressHistory = true;
actions.clearAll(); state.seq = 0;
const grRoot = actions.addTextNode(0, 0, 'GR', null);
state.ROOT_ID = grRoot.id;
const grA = actions.addTextNode(200, 0, 'A', grRoot);
const grB = actions.addTextNode(200, 100, 'B', grRoot);
const grX = actions.addTextNode(400, 0, 'X', grA);
state.suppressHistory = false;
selected.clear(); selected.add(grA.id); selected.add(grB.id);
actions.bindSelected();
let grp = groups[0];
ok(grp && grp.rep === grA.id && grp.members[0] === grA.id, '绑定后默认第一个选中节点为组代表', grp && grp.rep);
ok(links.filter(l => l.child === grA.id).length === 1 && !links.some(l => l.child === grB.id),
  '组外只保留代表的父边', links);
ok(groupRepId(grB.id) === grA.id && isGroupRep(grA.id) && !isGroupRep(grB.id), '组成员映射到代表');

const grBKid = actions.addTextNode(400, 100, 'BK', grB);
ok(links.some(l => l.parent === grA.id && l.child === grBKid.id) && !links.some(l => l.parent === grB.id),
  '从组成员新建子节点挂到代表');
const grY = actions.addTextNode(900, 300, 'Y', null);
actions.reparent(grY.id, grB.id);
ok(links.some(l => l.parent === grA.id && l.child === grY.id), '换父级目标映射到代表');

selected.clear(); selected.add(grB.id);
actions.setGroupRep();
grp = groups[0];
ok(grp.rep === grB.id, '可以把其他成员设为组代表', grp.rep);
ok(!links.some(l => l.parent === grA.id || l.child === grA.id), '调整代表后旧代表不再参与父子');
ok(links.some(l => l.parent === grB.id && l.child === grY.id)
  && links.some(l => l.parent === grB.id && l.child === grBKid.id), '组外的父子边全部转到新代表');
ok(links.some(l => l.parent === grRoot.id && l.child === grB.id), '父边转到新代表');
actions.undo();
grp = groups[0];
ok(grp.rep === grA.id && links.some(l => l.parent === grA.id && l.child === grY.id),
  '撤销恢复旧代表与父子连线', grp.rep);

const grD = actions.addTextNode(200, 200, 'D', grRoot);
selected.clear(); selected.add(grA.id); selected.add(grD.id);
actions.bindSelected();
ok(groups[0].rep === grA.id && groups[0].members.includes(grD.id), '合并新成员保留原代表');
selected.clear(); selected.add(grA.id);
actions.deleteSelected();
ok(groups.length === 1 && groups[0].rep === groups[0].members[0] && !groups[0].members.includes(grA.id),
  '删除代表后顺延成新代表', { len: groups.length, rep: groups[0] && groups[0].rep, members: groups[0] && groups[0].members.slice() });
ok(!links.some(l => l.parent === grA.id || l.child === grA.id), '删除代表后无悬空父子边');

selected.clear(); selected.add(grRoot.id); selected.add(grD.id);
actions.bindSelected();
ok(groups[0].rep === grRoot.id, '包含根节点的组强制由根节点担任代表', groups[0].rep);
selected.clear(); selected.add(grD.id);
actions.setGroupRep();
ok(groups[0].rep === grRoot.id, '根节点组不能把代表改成其他成员');

const grJson = JSON.parse(serialize());
ok(grJson.groups.some(g => g.rep === grRoot.id), '序列化保存组代表');
actions.restoreFrom(serialize());
ok(groups.length === 1 && groups[0].rep === grRoot.id, '加载后恢复组代表');
ok(grRoot.el && grRoot.el.classList.contains('is-group-rep')
  && grD.el && !grD.el.classList.contains('is-group-rep'), '组代表卡片带标记类');
ok(!!grRoot.el.querySelector('.group-rep-badge'), '卡片渲染组代表小标记');
S0.settings.showGroupReps = true; S0.applySettings();
ok(document.body.classList.contains('show-group-reps'), '设置控制组代表标记显示');
S0.settings.showGroupReps = false; S0.applySettings();

console.log('\n[42] 折叠节点与绑定组：整组不拆分、新拖入不隐藏');
state.suppressHistory = true;
actions.clearAll(); state.seq = 0;
const fcRoot = actions.addTextNode(0, 0, 'FR', null);
state.ROOT_ID = fcRoot.id;
const fcP = actions.addTextNode(260, 0, 'FP', fcRoot);
const fcKid = actions.addTextNode(500, 0, 'FK', fcP);
const fcA = actions.addTextNode(520, 0, 'FA', fcRoot);
const fcB = actions.addTextNode(520, 80, 'FB', fcRoot);
state.suppressHistory = false;
S0.settings.mode = 'auto';
selected.clear(); selected.add(fcA.id); selected.add(fcB.id);
actions.bindSelected();
const fcGrp = groups[0];
actions.setCollapsedOf(fcP, true);
ok(fcP.collapsed === true, '准备：父节点处于折叠状态');

view.x = 0; view.y = 0; view.k = 1;
const fcStart = { clientX: fcA.x + 10, clientY: fcA.y + 10 };
const fcTarget = { clientX: fcP.x + 20, clientY: fcP.y + 20 };
fcA.el.dispatch('pointerdown', {
  button: 0, pointerId: 1, shiftKey: false,
  clientX: fcStart.clientX, clientY: fcStart.clientY, target: fcA.el,
});
win.dispatch('pointermove', { buttons: 1, pointerId: 1, clientX: fcTarget.clientX, clientY: fcTarget.clientY });
win.dispatch('pointerup', { pointerId: 1, clientX: fcTarget.clientX, clientY: fcTarget.clientY });
ok(fcP.collapsed === false, '把组拖到折叠节点后父节点自动展开，不折叠新拖入的组');
ok(links.some(l => l.parent === fcP.id && l.child === fcA.id), '组代表挂到新父级');
ok(fcA.el.style.display !== 'none' && fcB.el.style.display !== 'none',
  '拖动后组成员都在外面且显示，不被拆开');
ok(fcGrp.el && fcGrp.el.style.display !== 'none', '拖动后组框仍可见');

const fcBoxW = parseFloat(fcGrp.el.style.width), fcBoxH = parseFloat(fcGrp.el.style.height);
actions.setCollapsedOf(fcP, true);
ok(fcA.el.style.display === 'none' && fcB.el.style.display === 'none',
  '折叠父节点时整组成员一起隐藏');
ok(fcGrp.el.style.display === 'none', '整组隐藏时组框一起隐藏');
actions.setCollapsedOf(fcP, false);
ok(fcA.el.style.display !== 'none' && fcB.el.style.display !== 'none' && fcGrp.el.style.display !== 'none',
  '展开父节点后整组成员与组框一起恢复');
ok(Math.abs(parseFloat(fcGrp.el.style.width) - fcBoxW) < 0.5
  && Math.abs(parseFloat(fcGrp.el.style.height) - fcBoxH) < 0.5,
  '整组隐藏再展开后组框尺寸稳定，不会被拆组拉变形',
  { before: [fcBoxW, fcBoxH], after: [parseFloat(fcGrp.el.style.width), parseFloat(fcGrp.el.style.height)] });

S0.settings.mode = 'manual';
actions.setCollapsedOf(fcP, true);
ok(fcA.el.style.display === 'none' && fcGrp.el.style.display === 'none',
  '手动模式折叠时整组与组框同样一起隐藏');
actions.setCollapsedOf(fcP, false);
ok(fcA.el.style.display !== 'none' && fcGrp.el.style.display !== 'none',
  '手动模式展开后整组与组框恢复');
S0.settings.mode = 'auto';

actions.setCollapsedOf(fcP, true);
const fcNew = actions.addTextNode(0, 0, 'FN', fcP);
ok(fcP.collapsed === false && fcNew.el.style.display !== 'none',
  '向折叠节点新建子节点也会自动展开，不把新节点藏起来');

actions.setCollapsedOf(fcP, true);
const fcRel = actions.addTextNode(0, 0, 'FR2', null);
actions.enterMode('parent');
fcP.el.dispatch('pointerdown', { button: 0, target: fcP.el });
fcRel.el.dispatch('pointerdown', { button: 0, target: fcRel.el });
ok(fcP.collapsed === false
  && links.some(l => l.parent === fcP.id && l.child === fcRel.id)
  && fcRel.el.style.display !== 'none',
  '连父子到折叠节点时也会自动展开父节点');

console.log('\n[43] 右键拖动画布：节点覆盖处也能平移');
view.x = 0; view.y = 0; view.k = 1;
const panCard = cards[0];
const panCardX = panCard.x, panCardY = panCard.y;
const fakeCardTarget = { closest: sel => (sel === '.card' ? panCard.el : null) };
stageEl.dispatch('pointerdown', { button: 2, target: fakeCardTarget, pointerId: 9, clientX: 100, clientY: 100 });
win.dispatch('pointermove', { buttons: 2, pointerId: 9, clientX: 130, clientY: 140 });
win.dispatch('pointerup', { pointerId: 9, clientX: 130, clientY: 140 });
ok(view.x === 30 && view.y === 40, '右键在节点上按下拖动也能平移画布', { x: view.x, y: view.y });
ok(panCard.x === panCardX && panCard.y === panCardY, '右键拖动平移不会移动节点');

const vxBefore = view.x, vyBefore = view.y;
stageEl.dispatch('pointerdown', { button: 1, target: fakeCardTarget, pointerId: 10, clientX: 50, clientY: 50 });
win.dispatch('pointermove', { buttons: 4, pointerId: 10, clientX: 70, clientY: 80 });
win.dispatch('pointerup', { pointerId: 10, clientX: 70, clientY: 80 });
ok(view.x === vxBefore + 20 && view.y === vyBefore + 30, '中键在节点上按下拖动也能平移画布');

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败\n');
process.exit(fail ? 1 : 0);
