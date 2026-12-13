// 装配层：把各层接起来，提供工具栏/侧边栏动作，最后启动。
//
// 只有这里 import 所有模块；其他文件都只依赖下层。
// 侧边栏用 data-id + 事件委托，不再拼内联 onclick（画布名里有引号也不会坏）。

import { cards, view, state } from './state.js';
import {
  applyView, locateRoot, updateStatus, selectOnly, startEditing, centerOnCard,
} from './render.js';
import {
  addTextNode, clearAll, restoreFrom, defaultParent,
  bindSelected, unbindSelected, unlinkSelected, deleteSelected, enterMode,
  addImageNode, childDropPoint, buildTree, runTidy,
  renameCurrentCanvas, setRefreshListHook, resetFocus,
} from './actions.js';
import { parseOpml } from './importers.js';
import { tauriCmd, doSave, listCanvases, loadCanvas, deleteCanvas, scheduleSave, newCanvasId, toast, saveAsset, loadAsset, renameCanvasFile, syncCanvasNames } from './io.js';
import { clearHistory } from './history.js';
import { loadSettings, openSettings } from './settings.js';
import { bindStage, bindKeys, bindPaste } from './input.js';

// ================= 侧边栏 =================
let entries = [];          // [{ id, name }]

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
  });
}

async function refreshList() {
  entries = (await listCanvases()) || [];
  if (!entries.length) {
    state.currentCanvas = newCanvasId();
    state.currentName = '笔记 1';
    createEmptyCanvas();
    await doSave();
    entries = (await listCanvases()) || [];
  }
  const box = document.getElementById('canvasList');
  if (!box) return;
  box.innerHTML = entries.map(function (e) {
    const on = e.id === state.currentCanvas ? ' on' : '';
    return '<div class="item' + on + '" data-id="' + escapeHtml(e.id) + '">' +
      '<span class="dot"></span>' + escapeHtml(e.name || e.id) + '</div>';
  }).join('');
  box.onclick = function (ev) {
    const item = ev.target && ev.target.closest ? ev.target.closest('.item') : null;
    if (item && item.dataset.id) openCanvas(item.dataset.id);
  };
}

async function openCanvas(id) {
  if (!id) return;
  if (state.currentCanvas && state.currentCanvas !== id) doSave();
  state.currentCanvas = id;
  localStorage.setItem('node:last', id);
  clearHistory();               // 换画布后不能拿上一张的撤销记录来用
  const data = await loadCanvas(id);
  if (data) {
    state.currentName = data.name || id;
    restoreFrom(JSON.stringify(data));
  } else {
    state.currentName = id;
    createEmptyCanvas();
  }
  if (data && data.view) { Object.assign(view, data.view); applyView(); }
  resetFocus();                 // 换画布后不能沿用上一张的聚焦状态
  await migrateAssets();
  refreshList(); updateStatus();
}

/** 把旧画布里内嵌的 base64 图片转存到 assets/，只做一次。 */
async function migrateAssets() {
  if (!window.__TAURI__) return;
  let n = 0;
  for (const c of cards) {
    if (c.type !== 'image' || !/^data:/i.test(c.src || '')) continue;
    const src = await saveAsset(c.src);
    if (src === c.src) continue;
    c.src = src;
    n++;
    const img = c.el && c.el.querySelector('img');
    if (img) loadAsset(src).then(function (url) { img.src = url; }).catch(function () {});
  }
  if (n) {
    doSave();
    toast('已把 ' + n + ' 张内嵌图片转存到 assets/');
  }
}

function createEmptyCanvas() {
  clearHistory();
  state.suppressHistory = true;
  clearAll();
  state.seq = 0;
  view.x = 0; view.y = 0; view.k = 1;
  const root = addTextNode(340, 120, state.currentName || '未命名画布', null);
  state.ROOT_ID = root.id;
  applyView(); locateRoot();
  state.suppressHistory = false;
  setTimeout(function () { view.x = 0; view.y = 0; view.k = 1; locateRoot(); }, 0);
}

async function newCanvas() {
  doSave();
  let i = entries.length + 1, name = '笔记 ' + i;
  while (entries.some(function (e) { return e.name === name; })) { i++; name = '笔记 ' + i; }
  state.currentCanvas = newCanvasId();
  state.currentName = name;
  createEmptyCanvas();
  await doSave();
  // 目录直接按名字建，别留一个 id 命名的目录
  const r = await renameCanvasFile(state.currentCanvas, name);
  if (r.id) { state.currentCanvas = r.id; localStorage.setItem('node:last', r.id); }
  state.currentName = r.name || name;
  await refreshList();
}

async function renameCanvas() {
  if (!state.currentCanvas) return;
  const next = prompt('新名字：', state.currentName || state.currentCanvas);
  if (!next || next === state.currentName) return;
  await renameCurrentCanvas(next);   // 根节点文字 + 侧边栏 + 文件夹名一起改
}

async function removeCanvas() {
  if (!state.currentCanvas) return;
  const label = state.currentName || state.currentCanvas;
  if (!confirm('删除「' + label + '」？')) return;
  const id = state.currentCanvas;
  state.currentCanvas = null;
  state.currentName = '';
  await deleteCanvas(id);
  await refreshList();
  if (!state.currentCanvas) {
    const list = await listCanvases();
    if (list.length) await openCanvas(list[0].id);
  }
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
  reader.onload = async function () {
    const dataUrl = reader.result;
    const probe = new Image();
    probe.onload = async function () {
      const p = defaultParent();
      if (!p) return;
      const src = await saveAsset(dataUrl);   // Tauri：落盘成 assets/xxx
      const card = addImageNode(p, src,
        probe.naturalWidth / probe.naturalHeight, childDropPoint(p).y);
      selectOnly(card.id);
      centerOnCard(card);
    };
    probe.src = dataUrl;
  };
  reader.readAsDataURL(file);
}

// ================= 启动 =================
async function boot() {
  loadSettings();
  bindStage();
  bindKeys();
  bindPaste();
  applyView();
  // 旧结构（扁 JSON + 全局 assets）→ 一画布一目录；迁移前 Rust 会自动备份
  try {
    const msg = await tauriCmd('migrate_storage');
    if (msg) toast(msg);
  } catch (e) {}
  // 目录名统一成画布名（id 命名的目录改成名字）
  try {
    const renamed = await syncCanvasNames();
    if (renamed.length) {
      const last0 = localStorage.getItem('node:last');
      const hit = renamed.find(function (r) { return r.from === last0; });
      if (hit) localStorage.setItem('node:last', hit.to);
      toast('已同步 ' + renamed.length + ' 个画布目录名');
    }
  } catch (e) {}
  setRefreshListHook(function () { refreshList(); });
  try {
    const vp = await tauriCmd('vault_path');
    const el = document.getElementById('vaultPath');
    if (vp && el) el.textContent = vp;
  } catch (e) {}
  await refreshList();
  const last = localStorage.getItem('node:last');
  const found = entries.find(function (e) { return e.id === last; });
  const target = found ? found.id : (entries[0] && entries[0].id);
  if (target) await openCanvas(target);
  setInterval(scheduleSave, 15000);
}

// ================= 导入 =================
function pickImport() {
  const el = document.getElementById('importFile');
  if (el) el.click();
}

async function importFile(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  input.value = '';

  let text;
  try { text = await file.text(); } catch (e) { toast('读不到这个文件'); return; }

  const parsed = parseOpml(text);
  if (!parsed.roots.length) { toast('没有解析到大纲节点'); return; }

  doSave();                                  // 先把当前画布存掉
  const baseName = (file.name || '导入').replace(/\.[^.]+$/, '');
  state.currentCanvas = newCanvasId();
  state.currentName = parsed.title || baseName;
  clearHistory();
  clearAll();
  state.seq = 0;
  state.suppressHistory = true;

  const rid = buildTree(parsed.roots, parsed.title || baseName);
  state.ROOT_ID = rid;
  runTidy(null);                             // 抑制历史期间布局，不产生撤销步

  state.suppressHistory = false;
  clearHistory();                            // 导入本身不进撤销栈
  locateRoot();
  await doSave();
  // 目录名跟着文档标题走
  const r = await renameCanvasFile(state.currentCanvas, state.currentName || baseName);
  if (r.id) { state.currentCanvas = r.id; localStorage.setItem('node:last', r.id); }
  state.currentName = r.name || state.currentName;
  refreshList(); updateStatus();
  toast('导入了 ' + cards.length + ' 个节点');
}

// 内联 onclick 需要全局函数；集中在这里暴露，方便以后改成事件绑定。
Object.assign(window, {
  newCanvas, renameCanvas, removeCanvas, openVault,
  addText, pickImage, insertImage, pickImport, importFile,
  bindSelected, unbindSelected, unlinkSelected, enterMode, deleteSelected,
  locateRoot, openCanvas, openSettings,
});

boot();
