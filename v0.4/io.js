// 存储 + 系统提示。
//
// Tauri 里走 exe 同级的 NodeNotesData/canvases/*.json；
// 浏览器里退化到 localStorage（只为开发预览，不承诺数据安全）。

import { cards, links, groups, view, state } from './state.js';

export const IS_TAURI = !!window.__TAURI__;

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

export function lsKey(name) { return 'node:canvas:' + name; }
export function lsIndex() {
  try { return JSON.parse(localStorage.getItem('node:index') || '[]'); } catch (e) { return []; }
}

export function serialize() {
  return JSON.stringify({
    version: 1,
    rootId: state.ROOT_ID,
    view: { x: view.x, y: view.y, k: view.k },
    cards: cards.map(function (c) {
      return { id: c.id, type: c.type, x: c.x, y: c.y, w: c.w,
        text: c.text || '', src: c.src || null, ratio: c.ratio || 1, collapsed: !!c.collapsed };
    }),
    links: links.map(function (l) { return { parent: l.parent, child: l.child }; }),
    groups: groups.map(function (g) { return { id: g.id, members: g.members.slice() }; })
  });
}

export function scheduleSave() {
  if (!state.currentCanvas) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(doSave, 600);
}

export function doSave() {
  if (!state.currentCanvas) return;
  const payload = serialize();
  const name = state.currentCanvas;
  if (IS_TAURI) {
    tauriCmd('save_canvas', { name: name, json: payload }).catch(function (e) { toast('保存失败: ' + e); });
  } else {
    try {
      localStorage.setItem(lsKey(name), payload);
      const idx = lsIndex();
      if (idx.indexOf(name) < 0) { idx.push(name); localStorage.setItem('node:index', JSON.stringify(idx)); }
    } catch (e) { toast('浏览器存储已满'); }
  }
}

export async function listCanvases() {
  if (IS_TAURI) return await tauriCmd('list_canvases');
  return lsIndex();
}

export async function loadCanvas(name) {
  const raw = IS_TAURI ? await tauriCmd('load_canvas', { name: name }) : localStorage.getItem(lsKey(name));
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}
