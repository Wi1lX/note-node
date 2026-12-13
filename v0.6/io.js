// 存储 + 系统提示。
//
// 文件名用「画布 id」，不用画布名：名字是用户随时能改的元数据，
// 改名只更新 JSON 里的 name 字段，不动文件。
// （旧实现拿名字当文件名：改名要删旧建新，名字带非法字符还会静默失败。）
//
// Tauri 里走 exe 同级的 NodeNotesData/canvases/<id>.json；
// 浏览器里退化到 localStorage。

import { cards, links, groups, view, state } from './state.js';

export const IS_TAURI = !!window.__TAURI__;

const CANVAS_PREFIX = 'node:canvas:';
const INDEX_KEY = 'node:canvas:index';

let saveTimer = null;

export function tauriCmd(cmd, args) {
  if (!IS_TAURI) return Promise.resolve(null);
  return window.__TAURI__.core.invoke(cmd, args || {});
}

let toastTimer = null;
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
  toastTimer = setTimeout(function () { el.style.opacity = '0'; }, 1600);
}

/** 新画布 id：时间 + 随机后缀，够用且不重复。 */
export function newCanvasId() {
  return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

export function serialize() {
  return JSON.stringify({
    version: 1,
    id: state.currentCanvas,
    name: state.currentName,
    rootId: state.ROOT_ID,
    view: { x: view.x, y: view.y, k: view.k },
    cards: cards.map(function (c) {
      return { id: c.id, type: c.type, x: c.x, y: c.y, w: (c.w > 4 ? Math.round(c.w) : 220),
        text: c.text || '', src: c.src || null, ratio: c.ratio || 1, collapsed: !!c.collapsed };
    }),
    links: links.map(function (l) { return { parent: l.parent, child: l.child }; }),
    groups: groups.map(function (g) { return { id: g.id, members: g.members.slice() }; })
  });
}

// ---------- 浏览器：localStorage ----------
function readIndex() {
  try {
    const raw = localStorage.getItem(INDEX_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return arr;
    }
    // 从旧格式迁移：以前 index 里存的是画布名，直接当 id 用
    const legacy = JSON.parse(localStorage.getItem('node:index') || '[]');
    if (Array.isArray(legacy) && legacy.length) {
      localStorage.setItem(INDEX_KEY, JSON.stringify(legacy));
      return legacy;
    }
  } catch (e) {}
  return [];
}
function writeIndex(ids) {
  localStorage.setItem(INDEX_KEY, JSON.stringify(ids));
}

export function scheduleSave() {
  if (!state.currentCanvas) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(doSave, 600);
}

/** 取消待执行的自动保存（改名换目录前必须先取消，否则会往旧目录写出一份副本）。 */
export function cancelScheduledSave() {
  clearTimeout(saveTimer);
}

export function doSave() {
  if (!state.currentCanvas) return Promise.resolve();
  const payload = serialize();
  const id = state.currentCanvas;
  if (IS_TAURI) {
    return tauriCmd('save_canvas', { id: id, json: payload }).catch(function (e) { toast('保存失败: ' + e); });
  } else {
    try {
      localStorage.setItem(CANVAS_PREFIX + id, payload);
      const ids = readIndex();
      if (ids.indexOf(id) < 0) { ids.push(id); writeIndex(ids); }
    } catch (e) { toast('浏览器存储已满'); }
    return Promise.resolve();
  }
}

export async function listCanvases() {
  if (IS_TAURI) return (await tauriCmd('list_canvases')) || [];
  const ids = readIndex();
  const out = [];
  for (const id of ids) {
    let name = id;
    const raw = localStorage.getItem(CANVAS_PREFIX + id);
    if (raw) { try { name = JSON.parse(raw).name || id; } catch (e) {} }
    out.push({ id, name, updated: 0 });
  }
  return out;
}

export async function loadCanvas(id) {
  const raw = IS_TAURI ? await tauriCmd('load_canvas', { id: id }) : localStorage.getItem(CANVAS_PREFIX + id);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

export async function deleteCanvas(id) {
  if (!id) return;
  if (IS_TAURI) {
    await tauriCmd('delete_canvas', { id: id });
    return;
  }
  localStorage.removeItem(CANVAS_PREFIX + id);
  writeIndex(readIndex().filter(x => x !== id));
}

/**
 * 改名：JSON 里的 name/id 和画布目录一起改，让「根节点 / 侧边栏 / 文件夹名」保持一致。
 * 返回最终的 { id, name }（目标目录重名时 id 会带序号）。
 */
export async function renameCanvasFile(id, name) {
  if (!id) return { id: id, name: name };
  if (IS_TAURI) {
    try {
      const r = await tauriCmd('rename_canvas', { id: id, name: name });
      return { id: (r && r.id) || id, name: (r && r.name) || name };
    } catch (e) {
      toast('改名失败: ' + e);
      return { id: id, name: name };
    }
  }
  // 浏览器模式：id 不变，只改 localStorage 里的 name
  const raw = localStorage.getItem(CANVAS_PREFIX + id);
  if (raw) {
    try {
      const d = JSON.parse(raw);
      d.name = name;
      localStorage.setItem(CANVAS_PREFIX + id, JSON.stringify(d));
    } catch (e) {}
  }
  return { id: id, name: name };
}

/** 启动时把「id 命名的目录」统一改成「画布名命名的目录」，返回改名记录。 */
export async function syncCanvasNames() {
  if (!IS_TAURI) return [];
  try {
    return (await tauriCmd('sync_canvas_names')) || [];
  } catch (e) {
    return [];
  }
}

// ================= 图片资源 =================
// Tauri：图片落盘到 assets/，JSON 只存 assets/xxx.png（几百 KB 的 base64 不再进画布文件）。
// 浏览器：没有文件系统，保持 dataURL。

function assetExt(dataUrl) {
  const m = /^data:image\/([a-z0-9+.-]+)[;,]/i.exec(String(dataUrl));
  const map = {
    jpeg: 'jpg',
    pjpeg: 'jpg',
    'svg+xml': 'svg',
    'x-icon': 'ico',
    'vnd.microsoft.icon': 'ico',
  };
  const raw = ((m && m[1]) || 'png').toLowerCase();
  return map[raw] || raw || 'png';
}

export function newAssetName(dataUrl) {
  return 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + '.' + assetExt(dataUrl);
}

/** dataURL → assets/xxx（浏览器里原样返回 dataURL）。图片存在当前画布自己的目录里。 */
export async function saveAsset(dataUrl) {
  if (!IS_TAURI) return dataUrl;
  if (!/^data:/i.test(String(dataUrl))) return dataUrl;
  const name = newAssetName(dataUrl);
  try {
    return await tauriCmd('save_asset', { id: state.currentCanvas, name: name, data: dataUrl });
  } catch (e) {
    return dataUrl;   // 存盘失败就继续用内嵌，不让用户丢图
  }
}

/** assets/xxx → dataURL（浏览器里原样返回路径，serve.mjs 会当成静态文件）。 */
export async function loadAsset(src) {
  if (!IS_TAURI) return src;
  if (!/^assets\//.test(String(src))) return src;
  try {
    return await tauriCmd('load_asset', { id: state.currentCanvas, name: String(src).slice('assets/'.length) });
  } catch (e) {
    return src;
  }
}
