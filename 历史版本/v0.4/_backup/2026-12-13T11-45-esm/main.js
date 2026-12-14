// 装配层：把各层接起来，提供工具栏/侧边栏动作，最后启动。
//
// 只有这里 import 所有模块；其他文件都只依赖下层。
// 为了让 index.html 里的内联 onclick 继续可用，末尾把动作挂到 window 上
// （后续可以改成 addEventListener，那时就能删掉那段）。

import { cards, links, view, state, pushHistory } from './state.js';
import {
  applyView, locateRoot, updateStatus, renderImage, redrawEdges,
  refreshVisibility, selectOnly, startEditing,
} from './render.js';
import {
  addTextNode, clearAll, restoreFrom, defaultParent,
  bindSelected, unbindSelected, unlinkSelected, deleteSelected, enterMode,
  attachDrag, attachResize,
} from './actions.js';
import { tauriCmd, doSave, listCanvases, loadCanvas, scheduleSave, toast } from './io.js';
import { bindStage, bindKeys } from './input.js';

// ================= 侧边栏 =================
let listNames = [];

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
  });
}

async function refreshList() {
  listNames = (await listCanvases()) || [];
  const box = document.getElementById('canvasList');
  if (!listNames.length) {
    state.currentCanvas = '笔记 1';
    createEmptyCanvas();
    await doSave();
    listNames = ['笔记 1'];
  }
  if (box) {
    box.innerHTML = listNames.map(function (n) {
      return '<div class="item ' + (n === state.currentCanvas ? 'on' : '') + '" onclick="openCanvas(\'' + n.replace(/'/g, '') + '\')">' +
        '<span class="dot"></span>' + escapeHtml(n) + '</div>';
    }).join('');
  }
}

async function openCanvas(name) {
  if (!name) return;
  if (state.currentCanvas && state.currentCanvas !== name) doSave();
  state.currentCanvas = name;
  localStorage.setItem('node:last', name);
  const data = await loadCanvas(name);
  if (data) restoreFrom(JSON.stringify(data));
  else createEmptyCanvas();
  if (data && data.view) { Object.assign(view, data.view); applyView(); }
  refreshList(); updateStatus();
}

export function createEmptyCanvas() {
  state.suppressHistory = true;
  clearAll();
  state.seq = 0;
  view.x = 0; view.y = 0; view.k = 1;
  const root = addTextNode(340, 120, '根节点\n\n双击改名。新建的节点默认挂在根节点下面。', null);
  state.ROOT_ID = root.id;
  applyView(); locateRoot();
  state.suppressHistory = false;
  setTimeout(function () { view.x = 0; view.y = 0; view.k = 1; locateRoot(); }, 0);
}

async function newCanvas() {
  doSave();
  let i = listNames.length + 1, name = '笔记 ' + i;
  while (listNames.indexOf(name) >= 0) { i++; name = '笔记 ' + i; }
  state.currentCanvas = name;
  createEmptyCanvas();
  await doSave();
  listNames.push(name);
  refreshList();
}

async function renameCanvas() {
  if (!state.currentCanvas) return;
  const next = prompt('新名字：', state.currentCanvas);
  if (!next || next === state.currentCanvas) return;
  const old = state.currentCanvas;
  doSave();
  state.currentCanvas = next;
  await doSave();
  if (window.__TAURI__) await tauriCmd('delete_canvas', { name: old });
  else { localStorage.removeItem('node:canvas:' + old); }
  refreshList();
}

async function removeCanvas() {
  if (!state.currentCanvas) return;
  if (!confirm('删除「' + state.currentCanvas + '」？')) return;
  const name = state.currentCanvas;
  if (window.__TAURI__) await tauriCmd('delete_canvas', { name: name });
  else localStorage.removeItem('node:canvas:' + name);
  state.currentCanvas = null;
  refreshList();
}

async function openVault() {
  if (window.__TAURI__) await tauriCmd('open_vault');
  else toast('浏览器模式下没有文件夹');
}

// ================= 工具栏 =================
function addText() {
  const p = defaultParent();
  if (!p) return;
  const n = addTextNode(p.x + p.w + 110, p.y, '', p);
  selectOnly(n.id);
  startEditing(n);
}

function pickImage() { document.getElementById('file').click(); }

function insertImage(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  input.value = '';
  const reader = new FileReader();
  reader.onload = function () {
    const dataUrl = reader.result;
    const probe = new Image();
    probe.onload = function () {
      const p = defaultParent();
      if (!p) return;
      pushHistory();
      const card = { id: ++state.seq, type: 'image', x: p.x + p.w + 110, y: p.y, w: 380,
        src: dataUrl, ratio: probe.naturalWidth / probe.naturalHeight, collapsed: false };
      cards.push(card);
      renderImage(card);
      attachResize(card.el, card);
      attachDrag(card.el, card);
      links.push({ parent: p.id, child: card.id });
      refreshVisibility(); redrawEdges(); scheduleSave();
      selectOnly(card.id);
    };
    probe.src = dataUrl;
  };
  reader.readAsDataURL(file);
}

// ================= 启动 =================
async function boot() {
  bindStage();
  bindKeys();
  applyView();
  try {
    const vp = await tauriCmd('vault_path');
    const el = document.getElementById('vaultPath');
    if (vp && el) el.textContent = vp;
  } catch (e) {}
  await refreshList();
  const last = localStorage.getItem('node:last');
  const name = listNames.indexOf(last) >= 0 ? last : listNames[0];
  await openCanvas(name);
  setInterval(scheduleSave, 15000);
}

// 内联 onclick 需要全局函数；集中在这里暴露，方便以后改成事件绑定。
Object.assign(window, {
  newCanvas, renameCanvas, removeCanvas, openVault,
  addText, pickImage, insertImage,
  bindSelected, unbindSelected, unlinkSelected, enterMode, deleteSelected,
  locateRoot, openCanvas,
});

boot();
