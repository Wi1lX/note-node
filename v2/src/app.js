import {
  createDoc, getNode, addText, addImage, renameDoc, nodeCount,
} from './nodes/document.js';
import { textDisplayHeight } from './nodes/measure.js';
import { clampMdWidth, clampImageWidth } from './nodes/types.js';
import { mdNodeElement } from './nodes/md-node.js';
import { imageNodeElement } from './nodes/image-node.js';
import { freeCanvasLayout } from './layout/index.js';
import { configureMarkdown } from './render/markdown.js';

configureMarkdown({ marked: window.marked, purify: window.DOMPurify });

const canvas = document.getElementById('canvas');

const state = {
  doc: createDoc({ title: '未命名笔记' }),
  positions: new Map(),
  selected: null,
  editing: false,   // ★ 编辑期间禁止重绘，避免把输入框冲掉
};

function measureCtx() {
  return {
    textWidthOf: (n) => clampMdWidth(n.style.width),
    textHeightOf: (n) => textDisplayHeight(n.content, clampMdWidth(n.style.width), n.style.fontSize).height,
    imageWidthOf: (n) => clampImageWidth(n.style.width),
  };
}

function ensurePositions() {
  const missing = [...state.doc.nodes.values()].some(n => !state.positions.has(n.id));
  if (!missing) return;
  const boxes = freeCanvasLayout(state.doc, { measure: measureCtx(), gapY: 34, colWidth: 470 });
  for (const [id, box] of boxes) if (!state.positions.has(id)) state.positions.set(id, { x: box.x, y: box.y });
}

function render() {
  if (state.editing) return;   // ★ 输字时绝不重建 DOM
  ensurePositions();
  canvas.innerHTML = '';
  for (const node of state.doc.nodes.values()) {
    const pos = state.positions.get(node.id) || { x: 40, y: 40 };
    const el = node.kind === 'image'
      ? imageNodeElement(node, { onResizeWidth: commitWidth })
      : mdNodeElement(node, { onResizeWidth: commitWidth, onCommit: commitContent, onEditStart: () => { state.editing = true; } });
    el.style.left = pos.x + 'px';
    el.style.top = pos.y + 'px';
    if (state.selected === node.id) el.classList.add('sel');
    canvas.appendChild(el);
  }
  updateStatus();
}

function commitWidth(node, w) {
  node.style.width = node.kind === 'image' ? clampImageWidth(w) : clampMdWidth(w);
  render();
}

function commitContent(node, text) {
  state.editing = false;
  node.content = text;
  render();
}

function select(id) {
  state.selected = id;
  canvas.querySelectorAll('.node').forEach(el => el.classList.toggle('sel', el.dataset.id === id));
  updateStatus();
}

function updateStatus() {
  const nodes = [...state.doc.nodes.values()];
  document.getElementById('statNodes').textContent = nodeCount(state.doc) + ' 节点';
  document.getElementById('statImages').textContent = nodes.filter(n => n.kind === 'image').length + ' 图片';
  document.getElementById('statSel').textContent = state.selected ? '已选中 1 个' : '未选中';
}

// 选中 + 拖拽移动
let drag = null;
canvas.addEventListener('pointerdown', (ev) => {
  const el = ev.target.closest('.node');
  if (!el) { select(null); return; }
  if (ev.target.closest('.grip-w, .grip-corner, textarea')) return;
  const id = el.dataset.id;
  select(id);
  const pos = state.positions.get(id) || { x: 0, y: 0 };
  drag = { id, x0: ev.clientX, y0: ev.clientY, px: pos.x, py: pos.y };
  ev.preventDefault();
});
window.addEventListener('pointermove', (ev) => {
  if (!drag) return;
  const nx = drag.px + (ev.clientX - drag.x0);
  const ny = drag.py + (ev.clientY - drag.y0);
  state.positions.set(drag.id, { x: nx, y: ny });
  const el = canvas.querySelector('.node[data-id="' + drag.id + '"]');
  if (el) { el.style.left = nx + 'px'; el.style.top = ny + 'px'; }
});
window.addEventListener('pointerup', () => { drag = null; });


// 图片导入：读原始像素
const fileInput = document.getElementById('fileInput');
document.getElementById('addImage').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async () => {
  const files = [...fileInput.files];
  if (!files.length) return;
  const rootNode = getNode(state.doc, state.doc.rootId);
  for (const file of files) {
    const url = URL.createObjectURL(file);
    const dim = await readImageSize(url);
    addImage(state.doc, rootNode.id, { path: url, w: dim.w, h: dim.h });
  }
  fileInput.value = '';
  render();
});

function readImageSize(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve({ w: 800, h: 600 });
    img.src = url;
  });
}

document.getElementById('addText').addEventListener('click', () => {
  const rootNode = getNode(state.doc, state.doc.rootId);
  const n = addText(state.doc, rootNode.id, '');
  render();
  select(n.id);
});

let demo = false;
document.getElementById('toggleDemo').addEventListener('click', () => {
  demo = !demo;
  if (!demo) { render(); return; }
  const rootNode = getNode(state.doc, state.doc.rootId);
  renameDoc(state.doc, '示例：内容层');
  addText(state.doc, rootNode.id, '# 这是一张 Markdown 节点');
  addText(state.doc, rootNode.id, '这一段比较长，用来验证**框会自己变高**。\n\n- 列表一\n- 列表二\n\n再补一段，让高度继续增长。' + '补充文字。'.repeat(8));
  render();
});

render();
