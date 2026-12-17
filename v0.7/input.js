// 输入层：只把指针/键盘事件翻译成动作调用，不做业务判断。
import { cards, selected, view, state, cardById } from './state.js';
import { cardHeight } from './measure.js';
import { settings } from './settings.js';
import { saveAsset, toPngDataUrl, toast, tauriCmd, doSave } from './io.js';
import { openSearch } from './search.js';
import { capturePointer, releasePointer } from './pointer.js';
import { copySelectedTree, parseTreeClipboard, pasteTreePayload } from './nodeclip.js';
import { groupRepId } from './graph.js';
import {
  applyView, screenToWorld, refreshSelection, updateStatus, selectOnly, selectedCard,
  startEditing, locateRoot, locateNewest, ensureVisible, centerOnCard,
} from './render.js';
import {
  nudge, scaleSelected, deleteSelected, undo, redo, createChild, createSibling, runTidy, runTidySmart,
  addTextNode, addImageNode, childDropPoint, toggleGroup, toggleOneLevel, toggleSubtree,
  startPickChild, detachChildren, cancelPickChild, enterFocus, exitFocus, jumpToNode,
} from './actions.js';

const stage = document.getElementById('stage');
const DIRS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

// ================= 导航 =================
// cursorId 是"光标"：Shift+方向加选时从它出发，连按能一路延伸。
let cursorId = null;

export function spatialGo(dir, additive) {
  const anchor = additive ? (cardById(cursorId) || selectedCard()) : selectedCard();
  if (!anchor) { selectOnly(state.ROOT_ID); cursorId = state.ROOT_ID; return; }
  const [ux, uy] = DIRS[dir];
  const ox = anchor.x + anchor.w / 2, oy = anchor.y + cardHeight(anchor) / 2;
  let best = null, bestScore = Infinity;
  for (const c of cards) {
    if (c.id === anchor.id) continue;
    const dx = c.x + c.w / 2 - ox, dy = c.y + cardHeight(c) / 2 - oy;
    const main = dx * ux + dy * uy;                       // 沿方向的投影
    if (main < 12) continue;
    const off = Math.abs(dx * uy) + Math.abs(dy * ux);    // 垂直方向的偏移
    const score = main + off * 2.5;
    if (score < bestScore) { bestScore = score; best = c; }
  }
  if (!best) return;
  cursorId = best.id;
  if (additive) { selected.add(best.id); refreshSelection(); updateStatus(); }
  else selectOnly(best.id);
  ensureVisible(best);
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
  const pointerId = e.pointerId;
  let moved = false;
  let ended = false;

  function stopTracking() {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    window.removeEventListener('blur', up);
    releasePointer(stage, pointerId);
  }

  function move(ev) {
    if (ended) return;
    if (pointerId != null && ev.pointerId != null && ev.pointerId !== pointerId) return;
    if (ev.buttons === 0) { up(ev); return; }
    if (!moved && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 4) return;
    moved = true;
    marqueeEl.style.left = Math.min(sx, ev.clientX) + 'px';
    marqueeEl.style.top = Math.min(sy, ev.clientY) + 'px';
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
    if (ended) return;
    if (pointerId != null && ev && ev.pointerId != null && ev.pointerId !== pointerId) return;
    ended = true;
    stopTracking();
    if (marqueeEl) { marqueeEl.remove(); marqueeEl = null; }
    if (!moved) { selected.clear(); refreshSelection(); updateStatus(); }
  }
  capturePointer(stage, pointerId);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  window.addEventListener('blur', up);
}

// ================= 画布指针 =================
export function bindStage() {
  stage.addEventListener('contextmenu', e => e.preventDefault());

  // 链接点击：节点内部链接跳转；外部 http/https/mailto 交给系统浏览器
  document.body.addEventListener('click', e => {
    const a = e.target && e.target.closest ? e.target.closest('a') : null;
    if (!a) return;
    if (!a.classList.contains('node-link')) {
      const href = a.getAttribute('href') || '';
      if (/^(https?:|mailto:)/i.test(href)) {
        e.preventDefault();
        if (window.__TAURI__) tauriCmd('open_url', { url: href }).catch(err => toast('打开链接失败：' + err));
        else window.open(href, '_blank', 'noopener');
      } else {
        e.preventDefault();
      }
      return;
    }
    e.preventDefault();
    let target = null;
    const idAttr = a.getAttribute('data-node');
    if (idAttr != null) target = cardById(Number(idAttr));
    else if (a.getAttribute('data-node-title')) {
      const want = String(a.getAttribute('data-node-title')).trim();
      for (const c of cards) {
        const t = c.type === 'image'
          ? (c.title || '')
          : ((String(c.text || '').split(/\r?\n/).find(l => l.trim()) || '').trim().replace(/^#{1,6}\s+/, ''));
        if (t === want) { target = c; break; }
      }
    }
    if (target) jumpToNode(target.id); else toast('找不到节点：' + (a.textContent || ''));
  }, true);

  // 聚焦路径条：点哪一级跳哪一级，「全部」退出
  const crumb = document.getElementById('crumb');
  if (crumb) crumb.addEventListener('click', e => {
    const btn = e.target && e.target.closest ? e.target.closest('button[data-focus]') : null;
    if (!btn) return;
    if (btn.dataset.focus === 'none') exitFocus();
    else enterFocus(Number(btn.dataset.focus));
  });

  stage.addEventListener('pointerdown', e => {
    const overCard = !!(e.target && e.target.closest && e.target.closest('.card'));
    // 左键落在卡片上：选择和拖动由卡片自己的监听器处理；
    // 右键/中键无论是否压在卡片上都要能拖动平移画布（卡片只处理右键双击折叠）。
    if (overCard) {
      if (e.button === 0) return;
    } else if (state.relMode !== 'idle') {
      cancelPickChild(); return;   // 连父子时点空白 = 放弃
    }
    if (e.button === 0) return startMarquee(e);
    if (e.button === 1 || e.button === 2) {
      stage.classList.add('panning');
      const sx = e.clientX, sy = e.clientY, vx = view.x, vy = view.y;
      const pointerId = e.pointerId;
      let ended = false;
      function stopTracking() {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        window.removeEventListener('blur', up);
        releasePointer(stage, pointerId);
      }
      function move(ev) {
        if (ended) return;
        if (pointerId != null && ev.pointerId != null && ev.pointerId !== pointerId) return;
        if (ev.buttons === 0) { up(ev); return; }
        view.x = vx + ev.clientX - sx; view.y = vy + ev.clientY - sy; applyView();
      }
      function up(ev) {
        if (ended) return;
        if (pointerId != null && ev && ev.pointerId != null && ev.pointerId !== pointerId) return;
        ended = true;
        stopTracking();
        stage.classList.remove('panning');
      }
      capturePointer(stage, pointerId);
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
      window.addEventListener('blur', up);
    }
  });

  // 滚轮：普通 = 上下移动；Ctrl+滚轮 = 以光标为中心缩放
  stage.addEventListener('wheel', e => {
    e.preventDefault();
    const line = e.deltaMode === 1 ? 16 : (e.deltaMode === 2 ? stage.clientHeight : 1);
    const dy = (e.deltaY || 0) * line;
    if (e.ctrlKey || e.metaKey) {
      const r = stage.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      const bx = (mx - view.x) / view.k, by = (my - view.y) / view.k;
      const k = Math.min(2.5, Math.max(0.2, view.k * (dy < 0 ? 1.1 : 0.9)));
      view.k = k;
      view.x = mx - bx * k;
      view.y = my - by * k;
    } else {
      view.y -= dy;
    }
    applyView();
  }, { passive: false });
}

// ================= 键盘 =================
// g / z 是前缀键：gg 回根 · gr 整理选中 · gb 绑定/解绑 · za 整棵折叠 · zv 进入节点 · zb 退出
let gKey = null, gAt = 0, zTimer = null;

function clearPrefixes() {
  gKey = null; gAt = 0;
  if (zTimer) { clearTimeout(zTimer); zTimer = null; }
}

const KEYMAP = {
  h: () => spatialGo('left'), ArrowLeft: () => spatialGo('left'),
  l: () => spatialGo('right'), ArrowRight: () => spatialGo('right'),
  j: () => spatialGo('down'), ArrowDown: () => spatialGo('down'),
  k: () => spatialGo('up'), ArrowUp: () => spatialGo('up'),
  Enter: () => startEditing(selectedCard()), i: () => startEditing(selectedCard()),
  o: () => createSibling(), Tab: () => createChild(),
  x: () => deleteSelected(), Delete: () => deleteSelected(),
  H: () => { if (settings.mode === 'manual') nudge(-10, 0); },
  J: () => { if (settings.mode === 'manual') nudge(0, 10); },
  K: () => { if (settings.mode === 'manual') nudge(0, -10); },
  L: () => { if (settings.mode === 'manual') nudge(10, 0); },
  '=': () => scaleSelected(1.1), '+': () => scaleSelected(1.1),
  '-': () => scaleSelected(1 / 1.1), '_': () => scaleSelected(1 / 1.1),
  u: () => undo(),
  G: () => locateNewest(),
  R: () => runTidySmart(),
  c: () => startPickChild(),
  d: () => detachChildren(),
  g: () => { gKey = 'g'; gAt = Date.now(); },
};

export function bindKeys() {
  window.addEventListener('keydown', e => {
    const mod = e.ctrlKey || e.metaKey;
    if (state.mode === 'edit') {
      // 编辑态下仍然响应保存/搜索/结束编辑；其余快捷键交给 contentEditable 原生处理
      if (mod && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
        doSave();
      } else if (mod && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
        openSearch();
      } else if (mod && e.key === 'Enter') {
        e.preventDefault();
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      }
      return;
    }
    if (document.body.classList.contains('settings-open')) return;
    if (document.body.classList.contains('editor-open')) return;
    if (e.target && e.target.tagName === 'INPUT') return;

    if (mod && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
    if (mod && (e.key === 'r' || e.key === 'R')) { e.preventDefault(); return runTidySmart(); }   // 拦掉 WebView2 刷新
    if (mod && (e.key === 's' || e.key === 'S')) { e.preventDefault(); doSave(); return; }
    if (mod && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      if (settings.mode === 'auto') return;
      const step = e.shiftKey ? 1 : 10;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      return nudge(d[0], d[1]);
    }
    if (mod && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); openSearch(); return; }
    if (mod && (e.key === 'c' || e.key === 'C')) {
      if (selected.size) { e.preventDefault(); copySelectedTree(); }
      return;
    }
    if (mod) return;

    // z 前缀
    const zAction = { a: toggleSubtree, v: () => enterFocus(selectedCard() && selectedCard().id), b: exitFocus }[e.key];
    if (zTimer && zAction) { e.preventDefault(); clearTimeout(zTimer); zTimer = null; return zAction(); }

    // g 前缀
    if (gKey === 'g' && Date.now() - gAt < 600) {
      if (e.key === 'g') { e.preventDefault(); clearPrefixes(); return locateRoot(); }
      if (e.key === 'r') { e.preventDefault(); clearPrefixes(); const c = selectedCard(); if (c) runTidy(c.id); return; }
      if (e.key === 'b') { e.preventDefault(); clearPrefixes(); return toggleGroup(); }
    }

    // Shift+方向：从光标加选
    const arrowDir = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
    if (e.shiftKey && arrowDir[e.key]) { e.preventDefault(); return spatialGo(arrowDir[e.key], true); }

    if (e.key === 'Escape') {
      e.preventDefault();
      clearPrefixes(); cancelPickChild();
      if (state.focusId != null) return exitFocus();
      return selectOnly(null);
    }
    if (e.key === 'z') {
      e.preventDefault();
      if (zTimer) { clearTimeout(zTimer); zTimer = null; return toggleOneLevel(); }
      zTimer = setTimeout(() => { zTimer = null; toggleOneLevel(); }, 350);
      return;
    }
    const fn = KEYMAP[e.key];
    if (!fn) return;
    e.preventDefault();
    fn();
  }, true);
}

// ================= 粘贴 =================
// 编辑态交给浏览器；其他时候图片 → 图片子节点，文字 → 一个文字子节点（多行不拆）。
const readFileAsDataUrl = file => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = reject;
  reader.readAsDataURL(file);
});

const probeRatio = dataUrl => new Promise(resolve => {
  const img = new Image();
  img.onload = () => resolve((img.naturalWidth || 1) / (img.naturalHeight || 1));
  img.onerror = () => resolve(1);
  img.src = dataUrl;
});

async function onPaste(e) {
  if (state.mode === 'edit') return;
  const dt = e.clipboardData;
  if (!dt) return;
  const files = (dt.items ? Array.from(dt.items) : [])
    .filter(it => it.kind === 'file' && /^image\//.test(it.type))
    .map(it => (it.getAsFile ? it.getAsFile() : it)).filter(Boolean);
  const text = dt.getData ? (dt.getData('text/plain') || '') : '';
  const html = dt.getData ? (dt.getData('text/html') || '') : '';
  if (!files.length && !text.trim() && !html.trim()) return;
  e.preventDefault();

  // 本应用复制的节点子树（HTML/标记格式）→ 跨画布恢复整棵子树与资源。
  const tree = parseTreeClipboard(html, text);
  if (tree) {
    await pasteTreePayload(tree);
    return;
  }

  const rawParent = selectedCard() || cardById(state.ROOT_ID);
  const parent = rawParent ? (cardById(groupRepId(rawParent.id)) || rawParent) : null;
  if (!parent) return;

  if (files.length) {
    let y = childDropPoint(parent).y;
    for (const file of files) {
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const ratio = await probeRatio(dataUrl);
        const card = addImageNode(parent, await saveAsset(await toPngDataUrl(dataUrl)), ratio, y);
        selectOnly(card.id);
        centerOnCard(card);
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

function onCopy(e) {
  if (state.mode === 'edit') return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  if (document.body.classList.contains('settings-open') || document.body.classList.contains('editor-open')) return;
  if (!selected.size) return;
  e.preventDefault();
  copySelectedTree();
}

export function bindPaste() {
  window.addEventListener('paste', onPaste);
  window.addEventListener('copy', onCopy);
}
