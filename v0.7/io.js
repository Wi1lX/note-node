// 存储 + 提示。Tauri 走 NodeNotesData/canvases/<id>/，浏览器退到 localStorage。
import { cards, links, groups, view, state } from './state.js';

export const IS_TAURI = !!window.__TAURI__;
const CANVAS = 'node:canvas:';
const INDEX = 'node:canvas:index';
let saveTimer = null;
let toastTimer = null;

export function tauriCmd(cmd, args) {
  return IS_TAURI ? window.__TAURI__.core.invoke(cmd, args || {}) : Promise.resolve(null);
}

export function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.style.cssText = 'position:fixed;left:50%;bottom:64px;transform:translateX(-50%);background:#242c3df0;border:1px solid #3a4560;color:#dfe6f5;padding:8px 14px;border-radius:9px;font-size:13px;z-index:99;pointer-events:none;transition:opacity .2s';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.opacity = '1';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.opacity = '0'; }, 1600);
}

export const newCanvasId = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export function serialize() {
  return JSON.stringify({
    version: 1, id: state.currentCanvas, name: state.currentName, rootId: state.ROOT_ID,
    view: { x: view.x, y: view.y, k: view.k },
    cards: cards.map(c => ({
      id: c.id, type: c.type, x: c.x, y: c.y, w: c.w > 4 ? Math.round(c.w) : 220,
      text: c.text || '', src: c.src || null, ratio: c.ratio || 1, title: c.title || '', wManual: !!c.wManual, collapsed: !!c.collapsed,
    })),
    links: links.map(l => ({ parent: l.parent, child: l.child })),
    groups: groups.map(g => ({ id: g.id, members: g.members.slice() })),
  });
}

// ---------- 浏览器存储 ----------
function readIndex() {
  try {
    const arr = JSON.parse(localStorage.getItem(INDEX) || 'null');
    if (Array.isArray(arr)) return arr;
    const legacy = JSON.parse(localStorage.getItem('node:index') || '[]');   // 旧格式迁移
    if (Array.isArray(legacy) && legacy.length) { localStorage.setItem(INDEX, JSON.stringify(legacy)); return legacy; }
  } catch (e) {}
  return [];
}
const writeIndex = ids => localStorage.setItem(INDEX, JSON.stringify(ids));

export function scheduleSave() {
  if (!state.currentCanvas) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(doSave, 600);
}
export function cancelScheduledSave() { clearTimeout(saveTimer); }

export function doSave() {
  if (!state.currentCanvas) return Promise.resolve();
  const payload = serialize();
  const id = state.currentCanvas;
  if (IS_TAURI) return tauriCmd('save_canvas', { id, json: payload }).catch(e => toast('保存失败: ' + e));
  try {
    localStorage.setItem(CANVAS + id, payload);
    const ids = readIndex();
    if (ids.indexOf(id) < 0) { ids.push(id); writeIndex(ids); }
  } catch (e) { toast('浏览器存储已满'); }
  return Promise.resolve();
}

export async function listCanvases() {
  if (IS_TAURI) return (await tauriCmd('list_canvases')) || [];
  return readIndex().map(id => {
    let name = id;
    try { name = JSON.parse(localStorage.getItem(CANVAS + id) || '{}').name || id; } catch (e) {}
    return { id, name, updated: 0 };
  });
}

export async function loadCanvas(id) {
  const raw = IS_TAURI ? await tauriCmd('load_canvas', { id }) : localStorage.getItem(CANVAS + id);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

export async function deleteCanvas(id) {
  if (!id) return;
  if (IS_TAURI) return tauriCmd('delete_canvas', { id });
  localStorage.removeItem(CANVAS + id);
  writeIndex(readIndex().filter(x => x !== id));
}

/** 改名：JSON 的 name/id 和画布目录一起改，保持「根节点 / 侧边栏 / 文件夹名」一致。 */
export async function renameCanvasFile(id, name) {
  if (!id) return { id, name };
  if (IS_TAURI) {
    try {
      const r = await tauriCmd('rename_canvas', { id, name });
      return { id: (r && r.id) || id, name: (r && r.name) || name };
    } catch (e) {
      toast('改名失败: ' + e);
      return { id, name };
    }
  }
  try {
    const raw = localStorage.getItem(CANVAS + id);
    if (raw) { const d = JSON.parse(raw); d.name = name; localStorage.setItem(CANVAS + id, JSON.stringify(d)); }
  } catch (e) {}
  return { id, name };
}

/** 启动时把「id 目录」统一改成「画布名目录」，返回改名记录。 */
export async function syncCanvasNames() {
  if (!IS_TAURI) return [];
  try { return (await tauriCmd('sync_canvas_names')) || []; } catch (e) { return []; }
}

// ---------- 图片资源 ----------
const EXT = { jpeg: 'jpg', pjpeg: 'jpg', 'svg+xml': 'svg', 'x-icon': 'ico', 'vnd.microsoft.icon': 'ico' };

function assetExt(dataUrl) {
  const m = /^data:image\/([a-z0-9+.-]+)[;,]/i.exec(String(dataUrl));
  const raw = ((m && m[1]) || 'png').toLowerCase();
  return EXT[raw] || raw || 'png';
}

export const newAssetName = dataUrl =>
  'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + '.' + assetExt(dataUrl);

export async function saveAsset(dataUrl, name) {
  if (!IS_TAURI || !/^data:/i.test(String(dataUrl))) return dataUrl;
  try {
    return await tauriCmd('save_asset', { id: state.currentCanvas, name: name || newAssetName(dataUrl), data: dataUrl });
  } catch (e) { return dataUrl; }   // 存盘失败就保留内嵌，不让用户丢图
}

export async function loadAsset(src) {
  if (!IS_TAURI || !/^assets\//.test(String(src))) return src;
  try {
    return await tauriCmd('load_asset', { id: state.currentCanvas, name: String(src).slice(7) });
  } catch (e) { return src; }
}
