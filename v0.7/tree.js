// 侧边栏目录树：只显示文件夹和画布，磁盘上的 canvases/ 是唯一事实来源。
import { state } from './state.js';
import { listTree, toast } from './io.js';

let handlers = {};
let tree = [];
let byPath = new Map();
let byId = new Map();
let selectedPath = '';
let batch = false;
let checked = new Set();
let menuEl = null;
let modalCleanup = null;
let moveCleanup = null;

function loadExpanded() {
  try {
    const a = JSON.parse(localStorage.getItem('node:treeExpanded') || '[]');
    return new Set(Array.isArray(a) ? a : []);
  } catch (e) { return new Set(); }
}
let expanded = loadExpanded();
function saveExpanded() {
  try { localStorage.setItem('node:treeExpanded', JSON.stringify([...expanded])); } catch (e) {}
}

export function initTree(h) {
  handlers = h || {};
  const box = document.getElementById('canvasList');
  if (!box) return;
  box.addEventListener('click', onBoxClick);
  box.addEventListener('contextmenu', onBoxContext);
  box.addEventListener('dragstart', onDragStart);
  box.addEventListener('dragover', onDragOver);
  box.addEventListener('dragleave', onDragLeave);
  box.addEventListener('drop', onDrop);
  box.addEventListener('dragend', () => { dragPath = ''; });
  window.addEventListener('keydown', onTreeKey, true);
  if (document.addEventListener) {
    document.addEventListener('click', ev => {
      if (menuEl && !menuEl.contains(ev.target)) hideMenu();
    });
  }
}

const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const parentOfPath = p => { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); };

function topLevelPaths(paths) {
  const uniq = [...new Set((paths || []).filter(p => byPath.has(p)))];
  return uniq
    .filter(p => !uniq.some(o => o !== p && p.startsWith(o + '/')))
    .sort((a, b) => a.localeCompare(b));
}

function flatten(entries) {
  const out = [];
  const walk = list => {
    for (const e of list || []) {
      if (!e || !e.path) continue;
      out.push(e);
      if (e.kind === 'folder') walk(e.children || []);
    }
  };
  walk(entries);
  return out;
}

function rebuildIndex() {
  byPath.clear(); byId.clear();
  for (const e of flatten(tree)) {
    byPath.set(e.path, e);
    if (e.kind === 'canvas' && e.id) byId.set(e.id, e);
  }
}

function expandAncestors(path) {
  const parts = String(path || '').split('/').filter(Boolean);
  let acc = '';
  for (let i = 0; i < parts.length - 1; i++) {
    acc = acc ? acc + '/' + parts[i] : parts[i];
    expanded.add(acc);
  }
  for (let i = 0; i < parts.length; i++) {
    const p = parts.slice(0, i + 1).join('/');
    const e = byPath.get(p);
    if (e && e.kind === 'folder') expanded.add(p);
  }
  saveExpanded();
}

export function expandFolder(path) {
  if (!path) return;
  const e = byPath.get(path);
  if (e && e.kind === 'folder') { expanded.add(path); saveExpanded(); render(); }
}

function isCurrent(e) {
  return e && ((e.kind === 'canvas' && state.currentCanvas && e.id === state.currentCanvas)
    || (state.currentPath && e.path === state.currentPath));
}

function checkboxHtml(e) {
  return batch ? `<input type="checkbox" class="tree-check"${checked.has(e.path) ? ' checked' : ''}/>` : '';
}

function renderEntries(list, depth) {
  let html = '';
  for (const e of list || []) {
    const pad = 8 + depth * 15;
    if (e.kind === 'canvas') {
      html += `<div class="item canvas${isCurrent(e) ? ' on' : ''}${checked.has(e.path) ? ' checked' : ''}" data-path="${esc(e.path)}" data-kind="canvas" draggable="${batch ? 'false' : 'true'}" style="padding-left:${pad}px">`
        + checkboxHtml(e)
        + `<span class="ico">▧</span><span class="name">${esc(e.name)}</span></div>`;
    } else {
      const open = expanded.has(e.path);
      html += `<div class="item folder${selectedPath === e.path ? ' sel' : ''}${checked.has(e.path) ? ' checked' : ''}" data-path="${esc(e.path)}" data-kind="folder" draggable="${batch ? 'false' : 'true'}" style="padding-left:${pad}px">`
        + `<span class="twisty">${open ? '▾' : '▸'}</span>`
        + checkboxHtml(e)
        + `<span class="ico">▱</span><span class="name">${esc(e.name)}</span></div>`;
      if (open) html += renderEntries(e.children || [], depth + 1);
    }
  }
  return html;
}

function render() {
  const box = document.getElementById('canvasList');
  if (!box) return;
  box.innerHTML = renderEntries(tree, 0) || '<div class="empty">还没有画布</div>';
  const btn = document.getElementById('btnBatch');
  if (btn) {
    btn.textContent = batch ? `退出批量${checked.size ? ` (${checked.size})` : ''}` : '批量';
    btn.classList.toggle('on', batch);
  }
}

export async function refreshTree() {
  try {
    tree = (await listTree()) || [];
  } catch (e) {
    tree = [];
    toast('读取画布目录失败: ' + e);
  }
  rebuildIndex();
  for (const p of [...checked]) if (!byPath.has(p)) checked.delete(p);
  if (selectedPath && !byPath.has(selectedPath)) selectedPath = '';
  if (state.currentCanvas) {
    const cur = byId.get(state.currentCanvas);
    if (cur) {
      state.currentPath = cur.path;
      expandAncestors(cur.path);
    } else if (state.currentPath) {
      state.currentPath = '';
    }
  }
  render();
  return tree;
}

export function selectedTreeEntry() {
  if (selectedPath && byPath.has(selectedPath)) return byPath.get(selectedPath);
  if (state.currentCanvas) return byId.get(state.currentCanvas) || null;
  return null;
}

export function entryByPath(path) { return byPath.get(path) || null; }
export function entryById(id) { return id ? (byId.get(id) || null) : null; }
export function allEntries() { return flatten(tree); }
export function selectPath(path) {
  if (path && byPath.has(path)) { selectedPath = path; render(); }
}

function targetFolderPath() {
  const e = selectedTreeEntry();
  if (!e) return '';
  return e.kind === 'folder' ? e.path : parentOfPath(e.path);
}

export async function treeNewCanvas() {
  if (handlers.onNewCanvas) await handlers.onNewCanvas(targetFolderPath());
}
export async function treeNewFolder() {
  if (handlers.onNewFolder) await handlers.onNewFolder(targetFolderPath());
}

export function treeRename() {
  const e = selectedTreeEntry();
  if (!e) return toast('先选中画布或文件夹');
  startRename(e.path);
}

export async function treeDelete() {
  const paths = batch ? [...checked] : (selectedPath ? [selectedPath] : (state.currentPath ? [state.currentPath] : []));
  if (!paths.length) return toast('先选中要删除的画布或文件夹');
  if (handlers.onDelete) await handlers.onDelete(paths);
}

export function treeMove() {
  const sources = batch
    ? topLevelPaths([...checked])
    : topLevelPaths(selectedPath ? [selectedPath] : (state.currentPath ? [state.currentPath] : []));
  if (!sources.length) return toast('先选中要移动的画布或文件夹');
  showMoveDialog(sources);
}

export function treeToggleBatch() {
  batch = !batch;
  if (!batch) checked.clear();
  render();
}

function toggleChecked(path, value) {
  const on = value == null ? !checked.has(path) : !!value;
  if (on) checked.add(path); else checked.delete(path);
  render();
}

function toggleExpanded(path) {
  if (expanded.has(path)) expanded.delete(path); else expanded.add(path);
  saveExpanded();
}

function onBoxClick(ev) {
  const row = ev.target && ev.target.closest ? ev.target.closest('.item') : null;
  if (!row) return;
  const path = row.dataset.path;
  const e = byPath.get(path);
  if (!e) return;
  const check = ev.target.closest ? ev.target.closest('.tree-check') : null;
  const twisty = ev.target.closest ? ev.target.closest('.twisty') : null;
  if (check) {
    ev.stopPropagation();
    toggleChecked(path, check.checked);
    return;
  }
  if (twisty && e.kind === 'folder') {
    selectedPath = path; toggleExpanded(path); render();
    return;
  }
  if (batch) { toggleChecked(path); return; }
  if (e.kind === 'folder') {
    selectedPath = path;
    toggleExpanded(path);
    render();
    return;
  }
  selectedPath = path;
  render();
  if (handlers.onOpen) handlers.onOpen(e.id, e.path);
}

function hideMenu() {
  if (menuEl) { menuEl.remove(); menuEl = null; }
}

function addMenuButton(label, fn, danger) {
  const b = document.createElement('button');
  b.textContent = label;
  if (danger) b.className = 'danger';
  b.onclick = () => { hideMenu(); fn(); };
  menuEl.appendChild(b);
}

function showMenu(x, y, e) {
  hideMenu();
  menuEl = document.createElement('div');
  menuEl.className = 'tree-menu';
  menuEl.style.left = Math.min(x, (window.innerWidth || 900) - 170) + 'px';
  menuEl.style.top = Math.min(y, (window.innerHeight || 600) - 180) + 'px';
  const folder = e ? targetFolderPath() : '';
  addMenuButton('新建画布', () => handlers.onNewCanvas && handlers.onNewCanvas(folder));
  addMenuButton('新建文件夹', () => handlers.onNewFolder && handlers.onNewFolder(folder));
  const moveSources = batch && checked.size
    ? topLevelPaths(e && !checked.has(e.path) ? [e.path] : [...checked])
    : (e ? [e.path] : (selectedPath ? [selectedPath] : []));
  if (moveSources.length) {
    addMenuButton(moveSources.length > 1 ? `移动选中的 ${moveSources.length} 项…` : '移动到…', () => showMoveDialog(moveSources));
  }
  if (e) {
    addMenuButton('重命名', () => startRename(e.path));
  }
  if (moveSources.length) {
    addMenuButton(moveSources.length > 1 ? `删除 ${moveSources.length} 项` : '删除',
      () => handlers.onDelete && handlers.onDelete(moveSources), true);
  }
  document.body.appendChild(menuEl);
}

function onBoxContext(ev) {
  const row = ev.target && ev.target.closest ? ev.target.closest('.item') : null;
  if (row) {
    const path = row.dataset.path;
    if (byPath.has(path)) selectedPath = path;
  }
  ev.preventDefault();
  render();
  showMenu(ev.clientX, ev.clientY, row ? byPath.get(row.dataset.path) : null);
}

function startRename(path) {
  const e = byPath.get(path);
  if (!e) return;
  const box = document.getElementById('canvasList');
  const rows = box ? box.querySelectorAll('.item') : [];
  let row = null;
  for (const r of rows) if (r.dataset && r.dataset.path === path) { row = r; break; }
  if (!row) return;
  const nameEl = row.querySelector('.name');
  if (!nameEl) return;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'tree-rename';
  input.value = e.name;
  let done = false;
  const finish = async commit => {
    if (done) return;
    done = true;
    const next = String(input.value || '').trim();
    if (!commit || !next || next === e.name) { render(); return; }
    try {
      if (handlers.onRename) await handlers.onRename(path, next);
    } catch (err) {
      toast('重命名失败: ' + err);
    }
    render();
  };
  input.addEventListener('click', ev => ev.stopPropagation());
  input.addEventListener('keydown', ev => {
    ev.stopPropagation();
    if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
    else if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
  nameEl.textContent = '';
  nameEl.appendChild(input);
  input.focus();
  if (input.select) input.select();
}

function onTreeKey(ev) {
  if (ev.key !== 'F2') return;
  const t = ev.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  if (state.mode === 'edit') return;
  if (document.body.classList.contains('settings-open') || document.body.classList.contains('editor-open')) return;
  if (!selectedPath) return;
  ev.preventDefault();
  ev.stopPropagation();
  startRename(selectedPath);
}

let dragPath = '';
function onDragStart(ev) {
  if (batch) { ev.preventDefault(); return; }
  const row = ev.target && ev.target.closest ? ev.target.closest('.item') : null;
  if (!row) return;
  dragPath = row.dataset.path || '';
  if (ev.dataTransfer) {
    ev.dataTransfer.effectAllowed = 'move';
    try { ev.dataTransfer.setData('text/plain', dragPath); } catch (e) {}
  }
  row.classList.add('dragging');
}

function dropTargetPath(ev) {
  const box = document.getElementById('canvasList');
  const row = ev.target && ev.target.closest ? ev.target.closest('.item') : null;
  if (!row || row === box) return { ok: true, dest: '' };
  const e = byPath.get(row.dataset.path);
  if (!e) return { ok: false };
  return { ok: true, dest: e.kind === 'folder' ? e.path : parentOfPath(e.path), row };
}

function onDragOver(ev) {
  if (batch || !dragPath) return;
  const t = dropTargetPath(ev);
  if (!t.ok) return;
  ev.preventDefault();
  if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
  const box = document.getElementById('canvasList');
  for (const r of box.querySelectorAll('.item.drop')) r.classList.remove('drop');
  if (t.row) t.row.classList.add('drop');
  else box.classList.add('drop-root');
}

function onDragLeave(ev) {
  const box = document.getElementById('canvasList');
  if (box && !box.contains(ev.relatedTarget)) {
    box.classList.remove('drop-root');
    for (const r of box.querySelectorAll('.item.drop')) r.classList.remove('drop');
  }
}

async function onDrop(ev) {
  if (batch || !dragPath) return;
  const t = dropTargetPath(ev);
  const box = document.getElementById('canvasList');
  for (const r of box.querySelectorAll('.item.drop')) r.classList.remove('drop');
  box.classList.remove('drop-root');
  if (!t.ok) return;
  ev.preventDefault();
  const src = dragPath;
  dragPath = '';
  const dest = t.dest;
  if (src === dest || (dest && (dest === src || dest.startsWith(src + '/')))) {
    toast('不能移动到自身或子文件夹');
    return;
  }
  if (parentOfPath(src) === dest) return;
  try {
    if (handlers.onMove) await handlers.onMove([src], dest);
  } catch (err) { toast('移动失败: ' + err); }
}

function hideMoveDialog() {
  if (moveCleanup) { moveCleanup(); moveCleanup = null; }
}

/** 选择目标文件夹的弹窗：批量复选框、右键菜单和“移动到”按钮共用。 */
function showMoveDialog(paths) {
  const sources = topLevelPaths(paths);
  if (!sources.length) { toast('先选中要移动的画布或文件夹'); return; }
  hideMenu();
  hideMoveDialog();
  const invalidDest = dest => sources.some(s => dest === s || dest.startsWith(s + '/'));
  const folders = flatten(tree).filter(e => e.kind === 'folder');
  const options = [{ path: '', label: '根目录（canvases/）', depth: 0 }]
    .concat(folders.map(e => ({ path: e.path, label: e.path, depth: e.path.split('/').length - 1 })))
    .filter(d => !invalidDest(d.path))
    .filter(d => !sources.every(s => parentOfPath(s) === d.path));
  if (!options.length) { toast('没有可移动到的目标文件夹'); return; }

  const layer = document.createElement('div');
  layer.className = 'move-layer';
  layer.innerHTML = '<div class="move-panel" role="dialog" aria-modal="true">'
    + `<div class="move-title">移动 ${sources.length} 项到…</div>`
    + '<div class="move-sub">选择目标文件夹。只显示文件夹，md/png 等画布内部文件不会参与移动。</div>'
    + '<div class="move-list"></div>'
    + '<div class="move-acts"><button type="button" class="move-cancel">取消</button>'
    + '<button type="button" class="move-ok" disabled>移动</button></div></div>';
  const list = layer.querySelector('.move-list');
  const okBtn = layer.querySelector('.move-ok');
  const cancelBtn = layer.querySelector('.move-cancel');
  for (const d of options) {
    const label = document.createElement('label');
    label.className = 'move-item';
    label.style.paddingLeft = (10 + d.depth * 16) + 'px';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'move-check';
    input.value = d.path;
    const textEl = document.createElement('span');
    textEl.className = 'move-name';
    textEl.textContent = d.label;
    textEl.title = d.path || 'canvases/';
    label.appendChild(input);
    label.appendChild(textEl);
    list.appendChild(label);
  }
  list.addEventListener('change', ev => {
    const box = ev.target;
    if (!box || !box.classList || !box.classList.contains('move-check')) return;
    const checks = list.querySelectorAll('.move-check');
    checks.forEach(c => { if (c !== box) c.checked = false; });
    okBtn.disabled = ![...checks].some(c => c.checked);
  });

  const onKey = ev => {
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(false); }
    else if (ev.key === 'Enter' && !okBtn.disabled) { ev.preventDefault(); ev.stopPropagation(); finish(true); }
  };
  const onBackdrop = ev => { if (ev.target === layer) finish(false); };
  const cleanup = () => {
    window.removeEventListener('keydown', onKey, true);
    layer.removeEventListener('mousedown', onBackdrop);
    document.body.classList.remove('modal-open');
    layer.remove();
  };
  const finish = ok => {
    if (!moveCleanup) return;
    let dest = '';
    if (ok) {
      const picked = list.querySelector('.move-check:checked');
      if (!picked) return;
      dest = picked.value;
    }
    moveCleanup = null;
    cleanup();
    if (ok) {
      Promise.resolve()
        .then(() => handlers.onMove && handlers.onMove(sources, dest))
        .catch(err => toast('移动失败: ' + err));
    }
  };
  moveCleanup = cleanup;
  document.body.appendChild(layer);
  document.body.classList.add('modal-open');
  window.addEventListener('keydown', onKey, true);
  layer.addEventListener('mousedown', onBackdrop);
  okBtn.addEventListener('click', () => finish(true));
  cancelBtn.addEventListener('click', () => finish(false));
  if (okBtn.focus) okBtn.focus();
}

export function confirmDialog({ title = '确认', message = '', items = [], confirmText = '删除', danger = true } = {}) {
  return new Promise(resolve => {
    if (modalCleanup) { modalCleanup(); modalCleanup = null; }
    const modal = document.getElementById('modal');
    if (!modal) { resolve((window.confirm || globalThis.confirm)(message || title)); return; }
    const titleEl = document.getElementById('modalTitle');
    const msgEl = document.getElementById('modalMsg');
    const listEl = document.getElementById('modalList');
    const okEl = document.getElementById('modalOk');
    const cancelEl = document.getElementById('modalCancel');
    if (titleEl) titleEl.textContent = title;
    if (msgEl) msgEl.textContent = message;
    if (listEl) {
      listEl.innerHTML = '';
      for (const item of items || []) {
        const li = document.createElement('div');
        li.className = 'modal-item';
        li.textContent = item;
        listEl.appendChild(li);
      }
      listEl.hidden = !(items && items.length);
    }
    if (okEl) {
      okEl.textContent = confirmText;
      okEl.classList.toggle('danger', !!danger);
    }
    if (cancelEl) cancelEl.textContent = '取消';
    modal.hidden = false;
    modal.classList.add('open');
    document.body.classList.add('modal-open');

    const finish = value => {
      if (!modalCleanup) return;
      const cleanup = modalCleanup;
      modalCleanup = null;
      modal.hidden = true;
      modal.classList.remove('open');
      document.body.classList.remove('modal-open');
      cleanup();
      resolve(value);
    };
    const onKey = ev => {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(false); }
      else if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); finish(true); }
    };
    const onBackdrop = ev => { if (ev.target === modal) finish(false); };
    const onOk = () => finish(true);
    const onCancel = () => finish(false);
    window.addEventListener('keydown', onKey, true);
    modal.addEventListener('mousedown', onBackdrop);
    if (okEl) okEl.addEventListener('click', onOk);
    if (cancelEl) cancelEl.addEventListener('click', onCancel);
    modalCleanup = () => {
      window.removeEventListener('keydown', onKey, true);
      modal.removeEventListener('mousedown', onBackdrop);
      if (okEl) okEl.removeEventListener('click', onOk);
      if (cancelEl) cancelEl.removeEventListener('click', onCancel);
    };
    if (cancelEl && cancelEl.focus) cancelEl.focus();
  });
}
