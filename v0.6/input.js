// 输入层：只负责把指针和键盘事件翻译成“动作调用”。
//
// 这里没有任何业务判断（比如“松手要换父级”在 actions.reparent 里），
// 只做坐标换算、命中判断、模式守卫、连击记时。

import { cards, selected, view, state, cardById } from './state.js';
import { cardHeight } from './measure.js';
import { settings } from './settings.js';
import { saveAsset } from './io.js';
import {
  applyView, screenToWorld, refreshSelection, updateStatus,
  selectOnly, selectedCard, startEditing, locateRoot, locateNewest,
  ensureVisible, centerOnCard,
} from './render.js';
import {
  nudge, scaleSelected, deleteSelected, undo, redo,
  createChild, createSibling, runTidy, runTidySmart,
  addTextNode, addImageNode, childDropPoint,
  toggleGroup, toggleOneLevel, toggleSubtree, startPickChild, detachChildren, cancelPickChild,
  enterFocus, exitFocus,
} from './actions.js';

const stage = document.getElementById('stage');

// ================= 导航 =================
// cursorId = “光标”：最后一次用方向键落到的节点。
// Shift+方向键加选时从光标出发，这样连按会一路延伸，不会在两点间来回跳。
let cursorId = null;

export function spatialGo(dir, additive) {
  const anchor = additive
    ? (cardById(cursorId) || selectedCard())
    : selectedCard();
  if (!anchor) { selectOnly(state.ROOT_ID); cursorId = state.ROOT_ID; return; }
  const ox = anchor.x + anchor.w / 2, oy = anchor.y + cardHeight(anchor) / 2;
  let best = null, bestScore = Infinity;
  for (const c of cards) {
    if (c.id === anchor.id) continue;
    const dx = (c.x + c.w / 2) - ox, dy = (c.y + cardHeight(c) / 2) - oy;
    let main, off;
    if (dir === 'left') { if (dx > -12) continue; main = -dx; off = Math.abs(dy); }
    else if (dir === 'right') { if (dx < 12) continue; main = dx; off = Math.abs(dy); }
    else if (dir === 'up') { if (dy > -12) continue; main = -dy; off = Math.abs(dx); }
    else { if (dy < 12) continue; main = dy; off = Math.abs(dx); }
    const score = main + off * 2.5;
    if (score < bestScore) { bestScore = score; best = c; }
  }
  if (!best) return;
  cursorId = best.id;
  if (additive) {
    selected.add(best.id);
    refreshSelection(); updateStatus();
  } else {
    selectOnly(best.id);
  }
  ensureVisible(best);   // 选中了但不在视野里 → 最小位移挪进来
}

// ================= 框选 =================
let marqueeEl = null;
export function startMarquee(e) {
  if (marqueeEl) marqueeEl.remove();
  marqueeEl = document.createElement('div');
  marqueeEl.style.cssText = 'position:fixed;border:1px solid #7c9cff;background:#7c9cff22;z-index:50;pointer-events:none;border-radius:3px';
  document.body.appendChild(marqueeEl);
  const sx = e.clientX, sy = e.clientY;
  const w0 = screenToWorld(sx, sy);
  let moved = false;

  function move(ev) {
    if (!moved && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 4) return;
    moved = true;
    const x1 = Math.min(sx, ev.clientX), y1 = Math.min(sy, ev.clientY);
    marqueeEl.style.left = x1 + 'px'; marqueeEl.style.top = y1 + 'px';
    marqueeEl.style.width = Math.abs(ev.clientX - sx) + 'px';
    marqueeEl.style.height = Math.abs(ev.clientY - sy) + 'px';

    const w1 = screenToWorld(ev.clientX, ev.clientY);
    const minX = Math.min(w0.x, w1.x), maxX = Math.max(w0.x, w1.x);
    const minY = Math.min(w0.y, w1.y), maxY = Math.max(w0.y, w1.y);
    selected.clear();
    for (const c of cards) {
      const hit = c.x < maxX && c.x + c.w > minX && c.y < maxY && c.y + cardHeight(c) > minY;
      if (hit) selected.add(c.id);
      if (c.el) c.el.classList.toggle('sel', hit);
    }
    updateStatus();
  }
  function up(ev) {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    if (marqueeEl) { marqueeEl.remove(); marqueeEl = null; }
    if (!moved) { selected.clear(); refreshSelection(); updateStatus(); }
  }
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

// ================= 画布指针 =================
export function bindStage() {
  stage.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  // 聚焦路径条：点哪一级就跳哪一级，「全部」退出
  const crumb = document.getElementById('crumb');
  if (crumb) {
    crumb.addEventListener('click', function (e) {
      const btn = e.target && e.target.closest ? e.target.closest('button[data-focus]') : null;
      if (!btn) return;
      const v = btn.dataset.focus;
      if (v === 'none') exitFocus();
      else enterFocus(Number(v));
    });
  }

  stage.addEventListener('pointerdown', function (e) {
    if (e.target.closest('.card')) return;
    // 连接模式中点空白 = 放弃这次连接
    if (state.relMode !== 'idle') { cancelPickChild(); return; }

    if (e.button === 0) { startMarquee(e); return; }
    if (e.button === 1 || e.button === 2) {
      stage.classList.add('panning');
      const sx = e.clientX, sy = e.clientY, vx = view.x, vy = view.y;
      function move(ev) { view.x = vx + ev.clientX - sx; view.y = vy + ev.clientY - sy; applyView(); }
      function up() {
        stage.classList.remove('panning');
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      }
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    }
  });

  // 滚轮：普通 = 画布上下移动；Ctrl+滚轮 = 以光标为中心缩放
  stage.addEventListener('wheel', function (e) {
    e.preventDefault();
    const line = e.deltaMode === 1 ? 16 : (e.deltaMode === 2 ? stage.clientHeight : 1);
    const dy = (e.deltaY || 0) * line;

    if (e.ctrlKey || e.metaKey) {
      const r = stage.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      const before = { x: (mx - view.x) / view.k, y: (my - view.y) / view.k };
      const k = Math.min(2.5, Math.max(0.2, view.k * (dy < 0 ? 1.1 : 0.9)));
      view.k = k;
      view.x = mx - before.x * k;
      view.y = my - before.y * k;
    } else {
      view.y -= dy;   // 向下滚 → 内容向上走，看到下方
    }
    applyView();
  }, { passive: false });
}

// ================= 键盘 =================
// vim 风格：g / z 是前缀键。
//   g g 回根 · g r 整理选中 · g b 绑定 · g B 解绑
//   z a 折叠 · z o 展开 · z c 收起（z 单独按 350ms 后 = z a）
let gKey = null, gAt = 0;
let zTimer = null;

function clearPrefixes() {
  gKey = null; gAt = 0;
  if (zTimer) { clearTimeout(zTimer); zTimer = null; }
}

export function bindKeys() {
  window.addEventListener('keydown', function (e) {
    if (state.mode === 'edit') return;
    if (document.body.classList.contains('settings-open')) return;
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT') return;

    const mod = e.ctrlKey || e.metaKey;
    if (mod && (e.key === 'z' || e.key === 'Z')) {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
      return;
    }
    if (mod && (e.key === 'r' || e.key === 'R')) {
      // WebView2 默认把 Ctrl+R 当刷新；这里拦下来当作整理
      e.preventDefault();
      runTidySmart();
      return;
    }
    if (mod && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].indexOf(e.key) >= 0) {
      e.preventDefault();
      if (settings.mode === 'auto') return;   // 自动模式下位置由整理决定，不给手挪
      const step = e.shiftKey ? 1 : 10;
      const map = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      const d = map[e.key];
      nudge(d[0], d[1]);
      return;
    }
    if (mod) return;

    // ---- z 前缀：za 整棵折叠，zi 进入节点，zo 退出 ----
    if (zTimer && e.key === 'a') {
      e.preventDefault();
      clearTimeout(zTimer); zTimer = null;
      toggleSubtree();
      return;
    }
    if (zTimer && e.key === 'v') {
      e.preventDefault();
      clearTimeout(zTimer); zTimer = null;
      enterFocus(selectedCard() ? selectedCard().id : null);
      return;
    }
    if (zTimer && e.key === 'b') {
      e.preventDefault();
      clearTimeout(zTimer); zTimer = null;
      exitFocus();
      return;
    }

    // ---- g 前缀 ----
    if (gKey === 'g' && Date.now() - gAt < 600) {
      if (e.key === 'g') { e.preventDefault(); clearPrefixes(); locateRoot(); return; }
      if (e.key === 'r') { e.preventDefault(); clearPrefixes(); const cur = selectedCard(); if (cur) runTidy(cur.id); return; }
      if (e.key === 'b') { e.preventDefault(); clearPrefixes(); toggleGroup(); return; }
    }

    // ---- Shift+方向：从光标出发加选 ----
    const arrowDir = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
    if (e.shiftKey && arrowDir[e.key]) {
      e.preventDefault();
      spatialGo(arrowDir[e.key], true);
      return;
    }

    let handled = true;
    switch (e.key) {
      case 'Escape':
        clearPrefixes(); cancelPickChild();
        if (state.focusId != null) { exitFocus(); break; }   // 聚焦时 Esc 先退一层视角
        selectOnly(null);
        break;
      case 'h': case 'ArrowLeft': spatialGo('left'); break;
      case 'l': case 'ArrowRight': spatialGo('right'); break;
      case 'j': case 'ArrowDown': spatialGo('down'); break;
      case 'k': case 'ArrowUp': spatialGo('up'); break;
      case 'Enter': case 'i': startEditing(selectedCard()); break;
      case 'o': createSibling(); break;
      case 'Tab': createChild(); break;
      case 'x': case 'Delete': deleteSelected(); break;
      case 'H': if (settings.mode !== 'manual') break; nudge(-10, 0); break;
      case 'J': if (settings.mode !== 'manual') break; nudge(0, 10); break;
      case 'K': if (settings.mode !== 'manual') break; nudge(0, -10); break;
      case 'L': if (settings.mode !== 'manual') break; nudge(10, 0); break;
      case '=': case '+': scaleSelected(1.1); break;
      case '-': case '_': scaleSelected(1 / 1.1); break;
      case 'u': undo(); break;
      case 'z': {
        if (zTimer) { clearTimeout(zTimer); zTimer = null; toggleOneLevel(); }
        else { zTimer = setTimeout(function () { zTimer = null; toggleOneLevel(); }, 350); }
        break;
      }
      case 'G': locateNewest(); break;
      case 'R': runTidySmart(); break;
      case 'c': startPickChild(); break;
      case 'd': detachChildren(); break;
      case 'g': gKey = 'g'; gAt = Date.now(); break;
      default: handled = false;
    }
    if (handled) e.preventDefault();
  }, true);
}

// ================= 粘贴 =================
// 编辑态不拦：输入框里的粘贴交给浏览器自己处理。
// 其他时候：图片 → 图片子节点；文字 → 一个文字子节点（多行也不拆）。
function readFileAsDataUrl(file) {
  return new Promise(function (resolve, reject) {
    const reader = new FileReader();
    reader.onload = function () { resolve(reader.result); };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function probeRatio(dataUrl) {
  return new Promise(function (resolve) {
    const img = new Image();
    img.onload = function () { resolve((img.naturalWidth || 1) / (img.naturalHeight || 1)); };
    img.onerror = function () { resolve(1); };
    img.src = dataUrl;
  });
}

async function onPaste(e) {
  if (state.mode === 'edit') return;
  const dt = e.clipboardData;
  if (!dt) return;

  const items = dt.items ? Array.from(dt.items) : [];
  const files = items
    .filter(function (it) { return it.kind === 'file' && /^image\//.test(it.type); })
    .map(function (it) { return it.getAsFile ? it.getAsFile() : it; })
    .filter(Boolean);
  const text = dt.getData ? (dt.getData('text/plain') || '') : '';

  if (!files.length && !text.trim()) return;
  e.preventDefault();

  const parent = selectedCard() || cardById(state.ROOT_ID);
  if (!parent) return;

  if (files.length) {
    let y = childDropPoint(parent).y;
    for (const file of files) {
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const ratio = await probeRatio(dataUrl);
        const src = await saveAsset(dataUrl);   // Tauri：落盘成 assets/xxx，浏览器：保持 dataURL
        const card = addImageNode(parent, src, ratio, y);
        selectOnly(card.id);          // 选中新图，方便直接 = / - 调大小
        centerOnCard(card);           // 新建后居中，别让它落在视野边角
        y = card.y + Math.round(380 / ratio) + 40;
      } catch (err) { /* 单张失败不影响其他 */ }
    }
    return;
  }

  const at = childDropPoint(parent);
  const card = addTextNode(at.x, at.y, text, parent);
  selectOnly(card.id);
  centerOnCard(card);
}

export function bindPaste() {
  window.addEventListener('paste', onPaste);
}
