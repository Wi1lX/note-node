// 装配层：接起各层，提供侧边栏/工具栏动作，最后启动。只有这里 import 全部模块。
import { cards, view, state, cardById } from './state.js';
import { applyView, locateRoot, updateStatus, selectOnly, startEditing, centerOnCard } from './render.js';
import {
  addTextNode, clearAll, restoreFrom, defaultParent, bindSelected, unbindSelected, unlinkSelected, setGroupRep,
  deleteSelected, enterMode, addImageNode, childDropPoint, buildTree, runTidy,
  renameCurrentCanvas, setRefreshListHook, resetFocus, cleanupCanvasAssets,
} from './actions.js';
import { parseOpml } from './importers.js';
import {
  tauriCmd, doSave, loadCanvas, scheduleSave, newCanvasId, toast, cleanupNodeFiles,
  saveAsset, loadAsset, toPngDataUrl, createFolder, createCanvasDir, renameEntry,
  moveEntry, deleteEntries, flushSaves, cancelScheduledSave, resetNodeFileCache,
} from './io.js';
import { clearHistory } from './history.js';
import { loadSettings, openSettings } from './settings.js';
import { bindStage, bindKeys, bindPaste } from './input.js';
import {
  initTree, refreshTree, selectedTreeEntry, entryById, entryByPath, allEntries,
  expandFolder, confirmDialog, treeNewCanvas, treeNewFolder, treeRename, treeDelete,
  treeToggleBatch, selectPath,
} from './tree.js';

const remember = id => localStorage.setItem('node:last', id);
const parentOfPath = p => { const i = String(p || '').lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); };
const isWithin = (e, path) => e && (e.path === path || e.path.startsWith(path + '/'));

function nextCanvasName(parent) {
  const names = new Set(allEntries()
    .filter(e => e.kind === 'canvas' && parentOfPath(e.path) === parent)
    .map(e => String(e.name).toLowerCase()));
  let i = 1;
  while (names.has(('笔记 ' + i).toLowerCase())) i++;
  return `笔记 ${i}`;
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

async function openCanvas(id, path) {
  if (!id) return;
  if (state.currentCanvas) {
    cancelScheduledSave();
    await doSave();
  }
  const e = entryById(id);
  if (e) path = e.path;
  let data = null;
  try {
    data = await loadCanvas(id);
  } catch (err) {
    toast('读取画布失败: ' + err);
    return;
  }
  state.currentCanvas = id;
  remember(id);
  state.currentPath = path != null ? path : state.currentPath;
  clearHistory();
  resetNodeFileCache();
  if (data) {
    state.currentName = (e && e.name) || data.name || id;
    restoreFrom(JSON.stringify(data));
    // 外部重命名了画布目录：目录名是画布名的事实来源，根节点若仍是旧名字就跟着改。
    const root = cardById(state.ROOT_ID);
    if (e && data.name && data.name !== e.name && root && root.type === 'text' && root.text === data.name) {
      root.text = e.name;
      if (root.body) root.body.textContent = e.name;
    }
  } else {
    state.currentName = (e && e.name) || state.currentName || id;
    createEmptyCanvas();
  }
  if (data && data.view) { Object.assign(view, data.view); applyView(); }
  resetFocus();
  await migrateAssets();
  await cleanupCanvasAssets();   // 清掉没有被任何节点引用的图片副本/孤儿文件
  await cleanupNodeFiles();      // 清掉没有被任何节点引用的 md 文件
  await refreshTree();
  updateStatus();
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

async function newCanvas(parent = '') {
  if (state.currentCanvas) {
    cancelScheduledSave();
    await doSave();
  }
  const name = nextCanvasName(parent || '');
  const id = newCanvasId();
  let entry;
  try {
    entry = await createCanvasDir(id, name, parent || '');
  } catch (e) {
    toast('新建画布失败: ' + e);
    return;
  }
  state.currentCanvas = entry.id || id;
  state.currentName = entry.name || name;
  state.currentPath = entry.path || ((parent ? parent + '/' : '') + state.currentName);
  remember(state.currentCanvas);
  clearHistory();
  resetNodeFileCache();
  createEmptyCanvas();
  await doSave();
  await refreshTree();
  if (parent) expandFolder(parent);
  updateStatus();
}

async function handleNewFolder(parent = '') {
  const name = prompt('新文件夹名字：', '新文件夹');
  if (!name || !name.trim()) return;
  try {
    const r = await createFolder(parent || '', name.trim());
    await refreshTree();
    if (parent) expandFolder(parent);
    if (r && r.path) selectPath(r.path);
  } catch (e) {
    toast('新建文件夹失败: ' + e);
  }
}

async function handleRename(path, name) {
  const entry = entryByPath(path);
  if (!entry) return;
  if (entry.kind === 'canvas' && state.currentCanvas === entry.id) {
    await renameCurrentCanvas(name);
    await refreshTree();
    return;
  }
  const r = await renameEntry(path, name);
  await refreshTree();
  if (entry.kind === 'canvas' && state.currentCanvas === entry.id) {
    state.currentCanvas = (r && r.id) || state.currentCanvas;
    state.currentPath = (r && r.path) || state.currentPath;
    state.currentName = (r && r.name) || name;
  }
}

async function handleMove(paths, dest) {
  const list = Array.isArray(paths) ? paths : [paths];
  const entries = [];
  for (const p of list) {
    const e = entryByPath(p);
    if (e) entries.push(e);
  }
  const top = [];
  for (const e of entries.sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path))) {
    if (!top.some(t => isWithin(e, t.path))) top.push(e);
  }
  if (!top.length) return;
  if (state.currentCanvas) {
    cancelScheduledSave();
    await doSave();
  }
  const target = dest || '';
  let failed = 0;
  for (const e of top) {
    if (parentOfPath(e.path) === target) continue;
    try {
      await moveEntry(e.path, target);
    } catch (err) {
      failed++;
      toast('移动失败: ' + err);
    }
  }
  await refreshTree();
  if (target) expandFolder(target);
  if (failed) toast(`有 ${failed} 项移动失败`);
  else if (top.length > 1) toast(`已移动 ${top.length} 项`);
}

async function requestDelete(paths) {
  const selected = [];
  for (const p of paths || []) {
    const e = entryByPath(p);
    if (e) selected.push(e);
  }
  if (!selected.length) return;
  // 如果同时选了一个文件夹和它里面的项，只保留最外层路径。
  const sorted = selected.slice().sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path));
  const top = [];
  for (const e of sorted) if (!top.some(t => isWithin(e, t.path))) top.push(e);
  const canvasEntries = allEntries().filter(e => e.kind === 'canvas' && top.some(t => isWithin(e, t.path)));
  const items = top.map(e => {
    if (e.kind === 'canvas') return `画布「${e.name}」`;
    const n = canvasEntries.filter(c => isWithin(c, e.path)).length;
    return n ? `文件夹「${e.name}」及其中 ${n} 个画布` : `空文件夹「${e.name}」`;
  });
  const deletingCurrent = !!(state.currentCanvas && canvasEntries.some(e => e.id === state.currentCanvas));
  const ok = await confirmDialog({
    title: '永久删除',
    message: `将从磁盘永久删除以下 ${top.length} 项${canvasEntries.length ? `（共 ${canvasEntries.length} 个画布）` : ''}，其中的 canvas.json、md、png 等文件全部删除，无法恢复。${deletingCurrent ? '当前打开的画布也会关闭。' : ''}`,
    items,
    confirmText: `永久删除${canvasEntries.length ? ' ' + canvasEntries.length + ' 个画布' : ''}`,
    danger: true,
  });
  if (!ok) return;
  cancelScheduledSave();
  await flushSaves();
  if (state.currentCanvas && !deletingCurrent) await doSave();
  let results = [];
  try {
    results = await deleteEntries(top.map(e => e.path)) || [];
  } catch (e) {
    toast('删除失败: ' + e);
    return;
  }
  if (deletingCurrent) {
    state.currentCanvas = null;
    state.currentName = '';
    state.currentPath = '';
    state.ROOT_ID = null;
    clearHistory();
    resetNodeFileCache();
    clearAll();
  }
  await refreshTree();
  if (deletingCurrent) {
    const next = allEntries().find(e => e.kind === 'canvas');
    if (next) await openCanvas(next.id, next.path);
    else await newCanvas('');
  }
  const failed = results.filter(r => r && r.ok === false);
  if (failed.length) toast(`有 ${failed.length} 项删除失败，其余已删除`);
}

async function renameCanvas() { treeRename(); }
async function removeCanvas() {
  const e = selectedTreeEntry();
  const paths = e ? [e.path] : (state.currentPath ? [state.currentPath] : []);
  await requestDelete(paths);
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

  if (state.currentCanvas) {
    cancelScheduledSave();
    await doSave();
  }
  const baseName = (file.name || '导入').replace(/\.[^.]+$/, '');
  const desired = parsed.title || baseName || nextCanvasName('');
  const id = newCanvasId();
  let entry;
  try {
    entry = await createCanvasDir(id, desired, '');
  } catch (e) {
    toast('新建导入画布失败: ' + e);
    return;
  }
  state.currentCanvas = entry.id || id;
  state.currentName = entry.name || desired;
  state.currentPath = entry.path || state.currentName;
  remember(state.currentCanvas);
  clearHistory(); clearAll();
  state.seq = 0;
  state.suppressHistory = true;
  state.ROOT_ID = buildTree(parsed.roots, state.currentName);
  runTidy(null);
  state.suppressHistory = false;
  clearHistory();
  locateRoot();
  resetNodeFileCache();
  await doSave();
  await refreshTree();
  updateStatus();
  toast(`导入了 ${cards.length} 个节点`);
}

let missingNotified = false;
async function rescanTree() {
  await refreshTree();
  const e = state.currentCanvas ? entryById(state.currentCanvas) : null;
  if (state.currentCanvas && !e) {
    if (!missingNotified) {
      missingNotified = true;
      toast('当前画布目录已被移动或删除，请从侧边栏重新打开');
    }
  } else if (e) missingNotified = false;
}

async function boot() {
  loadSettings();
  bindStage(); bindKeys(); bindPaste();
  applyView();
  try { const msg = await tauriCmd('migrate_storage'); if (msg) toast(msg); } catch (e) {}
  setRefreshListHook(() => refreshTree());
  initTree({
    onOpen: (id, path) => openCanvas(id, path),
    onNewCanvas: parent => newCanvas(parent),
    onNewFolder: parent => handleNewFolder(parent),
    onRename: (path, name) => handleRename(path, name),
    onDelete: paths => requestDelete(paths),
    onMove: (path, dest) => handleMove(path, dest),
  });
  try {
    const vp = await tauriCmd('vault_path');
    const el = document.getElementById('vaultPath');
    if (vp && el) el.textContent = vp;
  } catch (e) {}
  await refreshTree();
  const list = allEntries().filter(e => e.kind === 'canvas');
  const last = localStorage.getItem('node:last');
  const target = list.find(e => e.id === last) || list[0];
  if (target) await openCanvas(target.id, target.path);
  else await newCanvas('');
  setInterval(scheduleSave, 15000);
  window.addEventListener('focus', () => { rescanTree().catch(() => {}); });
}

Object.assign(window, {
  newCanvas: () => newCanvas(''), renameCanvas, removeCanvas, openVault,
  treeNewCanvas, treeNewFolder, treeRename, treeDelete, treeToggleBatch,
  treeRefresh: () => rescanTree(), refreshTree: () => rescanTree(),
  addText, pickImage, insertImage, pickImport, importFile,
  bindSelected, unbindSelected, unlinkSelected, setGroupRep, enterMode, deleteSelected,
  locateRoot, openCanvas, openSettings,
});

boot();
