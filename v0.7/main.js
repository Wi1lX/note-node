// 装配层：接起各层，提供侧边栏/工具栏动作，最后启动。只有这里 import 全部模块。
import { cards, view, state } from './state.js';
import { applyView, locateRoot, updateStatus, selectOnly, startEditing, centerOnCard } from './render.js';
import {
  addTextNode, clearAll, restoreFrom, defaultParent, bindSelected, unbindSelected, unlinkSelected,
  deleteSelected, enterMode, addImageNode, childDropPoint, buildTree, runTidy,
  renameCurrentCanvas, setRefreshListHook, resetFocus, cleanupCanvasAssets,
} from './actions.js';
import { parseOpml } from './importers.js';
import {
  tauriCmd, doSave, listCanvases, loadCanvas, deleteCanvas, scheduleSave, newCanvasId, toast, cleanupNodeFiles,
  saveAsset, loadAsset, renameCanvasFile, syncCanvasNames, toPngDataUrl,
} from './io.js';
import { clearHistory } from './history.js';
import { loadSettings, openSettings } from './settings.js';
import { bindStage, bindKeys, bindPaste } from './input.js';

let entries = [];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const remember = id => localStorage.setItem('node:last', id);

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
  box.innerHTML = entries.map(e =>
    `<div class="item${e.id === state.currentCanvas ? ' on' : ''}" data-id="${esc(e.id)}"><span class="dot"></span>${esc(e.name || e.id)}</div>`
  ).join('');
  box.onclick = ev => {
    const item = ev.target && ev.target.closest ? ev.target.closest('.item') : null;
    if (item && item.dataset.id) openCanvas(item.dataset.id);
  };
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
  setTimeout(() => { view.x = 0; view.y = 0; view.k = 1; locateRoot(); }, 0);
}

async function openCanvas(id) {
  if (!id) return;
  if (state.currentCanvas && state.currentCanvas !== id) doSave();
  state.currentCanvas = id;
  remember(id);
  clearHistory();
  const data = await loadCanvas(id);
  if (data) { state.currentName = data.name || id; restoreFrom(JSON.stringify(data)); }
  else { state.currentName = id; createEmptyCanvas(); }
  if (data && data.view) { Object.assign(view, data.view); applyView(); }
  resetFocus();
  await migrateAssets();
  cleanupCanvasAssets();   // 清掉没有被任何节点引用的图片副本/孤儿文件
  cleanupNodeFiles();      // 清掉没有被任何节点引用的 md 文件
  refreshList(); updateStatus();
}

/** 旧画布里的内嵌 base64 图片转存到 png/，只做一次。 */
async function migrateAssets() {
  if (!window.__TAURI__) return;
  let n = 0;
  for (const c of cards) {
    if (c.type !== 'image' || !/^data:/i.test(c.src || '')) continue;
    const src = await saveAsset(c.src);
    if (src === c.src) continue;
    c.src = src; n++;
    const img = c.el && c.el.querySelector('img');
    if (img) loadAsset(src).then(url => { img.src = url; }).catch(() => {});
  }
  if (n) { doSave(); toast(`已把 ${n} 张内嵌图片转存到 png/`); }
}

async function newCanvas() {
  doSave();
  let i = entries.length + 1, name = `笔记 ${i}`;
  while (entries.some(e => e.name === name)) name = `笔记 ${++i}`;
  state.currentCanvas = newCanvasId();
  state.currentName = name;
  createEmptyCanvas();
  await doSave();
  const r = await renameCanvasFile(state.currentCanvas, name);   // 目录直接按名字建
  if (r.id) { state.currentCanvas = r.id; remember(r.id); }
  state.currentName = r.name || name;
  await refreshList();
}

async function renameCanvas() {
  if (!state.currentCanvas) return;
  const next = prompt('新名字：', state.currentName || state.currentCanvas);
  if (!next || next === state.currentName) return;
  await renameCurrentCanvas(next);
}

async function removeCanvas() {
  if (!state.currentCanvas) return;
  if (!confirm(`删除「${state.currentName || state.currentCanvas}」？`)) return;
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

function addText() {
  const p = defaultParent();
  if (!p) return;
  const n = addTextNode(p.x + p.w + 110, p.y, '', p);
  selectOnly(n.id);
  startEditing(n);
}

const pickImage = () => document.getElementById('file').click();
const pickImport = () => { const el = document.getElementById('importFile'); if (el) el.click(); };

function insertImage(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  input.value = '';
  const reader = new FileReader();
  reader.onload = async () => {
    const dataUrl = reader.result;
    const probe = new Image();
    probe.onload = async () => {
      const p = defaultParent();
      if (!p) return;
      const src = await saveAsset(await toPngDataUrl(dataUrl));
      const card = addImageNode(p, src, probe.naturalWidth / probe.naturalHeight, childDropPoint(p).y);
      selectOnly(card.id);
      centerOnCard(card);
    };
    probe.src = dataUrl;
  };
  reader.readAsDataURL(file);
}

async function importFile(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  input.value = '';
  let text;
  try { text = await file.text(); } catch (e) { toast('读不到这个文件'); return; }
  const parsed = parseOpml(text);
  if (!parsed.roots.length) { toast('没有解析到大纲节点'); return; }

  doSave();
  const baseName = (file.name || '导入').replace(/\.[^.]+$/, '');
  state.currentCanvas = newCanvasId();
  state.currentName = parsed.title || baseName;
  clearHistory(); clearAll();
  state.seq = 0;
  state.suppressHistory = true;
  state.ROOT_ID = buildTree(parsed.roots, state.currentName);
  runTidy(null);
  state.suppressHistory = false;
  clearHistory();
  locateRoot();
  await doSave();
  const r = await renameCanvasFile(state.currentCanvas, state.currentName);
  if (r.id) { state.currentCanvas = r.id; remember(r.id); }
  state.currentName = r.name || state.currentName;
  refreshList(); updateStatus();
  toast(`导入了 ${cards.length} 个节点`);
}

async function boot() {
  loadSettings();
  bindStage(); bindKeys(); bindPaste();
  applyView();
  try { const msg = await tauriCmd('migrate_storage'); if (msg) toast(msg); } catch (e) {}
  try {
    const renamed = await syncCanvasNames();
    if (renamed.length) {
      const last0 = localStorage.getItem('node:last');
      const hit = renamed.find(r => r.from === last0);
      if (hit) remember(hit.to);
      toast(`已同步 ${renamed.length} 个画布目录名`);
    }
  } catch (e) {}
  setRefreshListHook(() => refreshList());
  try {
    const vp = await tauriCmd('vault_path');
    const el = document.getElementById('vaultPath');
    if (vp && el) el.textContent = vp;
  } catch (e) {}
  await refreshList();
  const last = localStorage.getItem('node:last');
  const target = entries.find(e => e.id === last) || entries[0];
  if (target) await openCanvas(target.id);
  setInterval(scheduleSave, 15000);
}

Object.assign(window, {
  newCanvas, renameCanvas, removeCanvas, openVault,
  addText, pickImage, insertImage, pickImport, importFile,
  bindSelected, unbindSelected, unlinkSelected, enterMode, deleteSelected,
  locateRoot, openCanvas, openSettings,
});

boot();
