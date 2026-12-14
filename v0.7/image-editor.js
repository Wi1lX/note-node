// 图片编辑器 v2（类 Windows 画图）：自由画布（四周透明、尺寸可调）、选框可调、裁剪先框选再确认。
// 所有改动在「操作完成时」写回卡片（拖动中不写）；一次打开只产出一个新资源文件。
// 编辑器不直接改画布数据，通过 api.save(patch) 交给 actions。
import { saveAsset, newAssetName, toast, renameAsset } from './io.js';

const MAX_HISTORY = 20;
const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export function openImageEditor(card, api) {
  if (document.querySelector('.editor-layer')) return;
  const domImg = card.el && card.el.querySelector('img');
  const url = (domImg && domImg.src) || card.src;
  const img = new Image();
  img.onload = () => build(card, api, img);
  img.onerror = () => { toast('图片加载失败'); if (api.close) api.close(); };
  img.src = url;
}

function build(card, api, img) {
  const escAttr = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const handlesHtml = HANDLES.map(h => `<div class="h ${h}" data-h="${h}"></div>`).join('');
  const layer = document.createElement('div');
  layer.className = 'editor-layer';
  layer.innerHTML = `
    <div class="editor-panel">
      <div class="editor-head">
        <input class="editor-title" placeholder="图片标题（可留空）" value="${escAttr(card.title)}">
        <label class="chk"><input class="editor-show" type="checkbox"> 显示标题</label>
        <span class="sep"></span>
        <button data-tool="select" class="on">框选</button>
        <button data-tool="crop">截取</button>
        <span class="sep"></span>
        <button data-act="rotL" title="左转 90°">⟲ 90°</button>
        <button data-act="rotR" title="右转 90°">⟳ 90°</button>
        <span class="sep"></span>
        <button data-act="undo">撤销</button>
        <button data-act="redo">重做</button>
        <span class="grow"></span>
        <button data-act="close" class="primary">关闭</button>
      </div>
      <div class="editor-head">
        <span class="lbl">图片缩放</span>
        <label class="num">宽 <input class="editor-w" type="number" min="8" max="12000"></label>
        <label class="num">高 <input class="editor-h" type="number" min="8" max="12000"></label>
        <label class="chk"><input class="editor-lock" type="checkbox" checked> 锁比例</label>
        <button data-act="scale">应用缩放</button>
        <span class="sep"></span>
        <span class="lbl">画布</span>
        <label class="num">宽 <input class="editor-cw" type="number" min="8" max="12000"></label>
        <label class="num">高 <input class="editor-ch" type="number" min="8" max="12000"></label>
        <button data-act="canvas">应用画布</button>
        <button data-act="trim">裁掉透明边</button>
      </div>
      <div class="editor-head">
        <span class="lbl">视图</span>
        <button data-act="vfit">适应</button>
        <button data-act="v100">100%</button>
        <button data-act="vout">−</button>
        <button data-act="vin">+</button>
        <span class="grow"></span>
        <span class="editor-info"></span>
      </div>
      <div class="editor-stage">
        <canvas class="editor-canvas"></canvas>
        <div class="editor-sel" hidden>${handlesHtml}</div>
      </div>
      <div class="editor-hint">改动在操作完成时生效（无需保存）· 框选：拖出后拖动内容，拖 8 个把手可调框 · 截取：拖框→按 Enter 确认，Esc 取消 · 标题输入即生效</div>
    </div>`;
  document.body.appendChild(layer);
  document.body.classList.add('editor-open');

  const $ = sel => layer.querySelector(sel);
  const canvas = $('.editor-canvas');
  const ctx = canvas.getContext('2d');
  const selEl = $('.editor-sel');
  const titleEl = $('.editor-title');
  const titleShowEl = $('.editor-show');
  titleShowEl.checked = !!card.titleShow;
  // 标题即文件名：没标题时显示当前文件名（去扩展名）
  if (!titleEl.value) {
    const m = /^png\/([^/]+)$/.exec(String(card.src || ''));
    if (m) titleEl.value = m[1].replace(/\.[^.]+$/, '');
  }
  const wIn = $('.editor-w'), hIn = $('.editor-h'), lockEl = $('.editor-lock');
  const cwIn = $('.editor-cw'), chIn = $('.editor-ch');
  const stage = $('.editor-stage');
  const infoEl = $('.editor-info');

  let tool = 'select';
  let sel = null;
  let history = [], redoStack = [];
  let drag = null;
  let viewZoom = 1, fitMode = true;
  let floating = null;   // 浮动选区：{ img, x, y, w, h }；点选区外/Enter 才落地
  let baseSnap = null;   // 抬起内容后的画布快照（挖掉原区域）

  // ---------- 初始：图片 + 透明留白 ----------
  const iw = img.naturalWidth || img.width || 400;
  const ih = img.naturalHeight || img.height || 300;
  // 默认画布 = 原图的两倍（图片居中，四周透明）；小图至少各留 40px 边
  canvas.width = Math.max(iw * 2, iw + 80);
  canvas.height = Math.max(ih * 2, ih + 80);
  ctx.drawImage(img, Math.floor((canvas.width - iw) / 2), Math.floor((canvas.height - ih) / 2));

  const snap = () => ({ w: canvas.width, h: canvas.height, data: ctx.getImageData(0, 0, canvas.width, canvas.height) });
  function pushHistory(state) {
    history.push(state || snap());
    if (history.length > MAX_HISTORY) history.shift();
    redoStack = [];
  }
  function restore(s) {
    canvas.width = s.w; canvas.height = s.h;
    ctx.putImageData(s.data, 0, 0);
    floating = null; baseSnap = null;
    sel = null; drawSel(); syncInputs(); applyZoom(); updateInfo();
  }

  // ---------- 实时写回 ----------
  let committing = false, commitAgain = false;
  // 覆盖节点当前使用的资源文件：assets 里每个图片节点只保留一个文件
  let assetName = null;
  const oldAsset = /^png\/([^/]+)$/.exec(String(card.src || ''));
  if (oldAsset) assetName = oldAsset[1];
  async function commitImage() {
    if (committing) { commitAgain = true; return; }
    committing = true;
    try {
      const dataUrl = canvas.toDataURL('image/png');
      if (!assetName) assetName = newAssetName(dataUrl);
      const src = await saveAsset(dataUrl, assetName);
      api.save({ src, ratio: canvas.width / canvas.height, title: String(titleEl.value || '').trim() });
    } catch (err) {
      toast('图片无法写回（可能来自网络链接）：' + (err && err.message ? err.message : err));
    } finally {
      committing = false;
      if (commitAgain) { commitAgain = false; commitImage(); }
    }
  }

  const discardFloating = () => { floating = null; baseSnap = null; };
  const undo = () => {
    // 浮动中的撤销：撤销的是"抬起"这一步，直接清掉浮动选区再回退
    if (floating) { discardFloating(); sel = null; drawSel(); }
    if (!history.length) return;
    redoStack.push(snap()); restore(history.pop()); commitImage();
  };
  const redo = () => {
    if (floating) { discardFloating(); sel = null; drawSel(); }
    if (!redoStack.length) return;
    history.push(snap()); restore(redoStack.pop()); commitImage();
  };

  function syncInputs() {
    wIn.value = canvas.width; hIn.value = canvas.height;
    cwIn.value = canvas.width; chIn.value = canvas.height;
  }
  syncInputs();

  const cloneCanvas = () => {
    const c = document.createElement('canvas');
    c.width = canvas.width; c.height = canvas.height;
    c.getContext('2d').drawImage(canvas, 0, 0);
    return c;
  };

  // ---------- 视图缩放 ----------
  function applyZoom() {
    canvas.style.width = Math.max(1, Math.round(canvas.width * viewZoom)) + 'px';
    canvas.style.height = Math.max(1, Math.round(canvas.height * viewZoom)) + 'px';
    // 100% 及以上用硬像素显示，避免浏览器对 canvas 做二次平滑造成"看起来糊"
    canvas.style.imageRendering = viewZoom >= 1 ? 'pixelated' : 'auto';
    drawSel();
    updateInfo();
  }
  function fitView() {
    const sw = stage.clientWidth - 24, sh = stage.clientHeight - 24;
    viewZoom = (sw > 0 && sh > 0) ? Math.min(1, sw / canvas.width, sh / canvas.height) : 1;
    fitMode = true;
    applyZoom();
  }
  const setZoom = z => { fitMode = false; viewZoom = Math.max(0.05, Math.min(8, z)); applyZoom(); };

  function updateInfo() {
    let s = '缩放 ' + Math.round(viewZoom * 100) + '%';
    if (sel) s += ' · 选区 ' + Math.round(sel.w) + '×' + Math.round(sel.h);
    infoEl.textContent = s;
  }

  // ---------- 选区（8 个把手可调） ----------
  function toCanvas(e) {
    const r = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) * (canvas.width / r.width),
      y: (e.clientY - r.top) * (canvas.height / r.height),
    };
  }
  const inside = (p, r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
  const norm = r => {
    let x = r.x, y = r.y, w = r.w, h = r.h;
    if (w < 0) { x += w; w = -w; }
    if (h < 0) { y += h; h = -h; }
    return { x, y, w, h };
  };
  function drawSel() {
    updateInfo();
    if (!sel || sel.w < 1 || sel.h < 1) { selEl.hidden = true; return; }
    const r = canvas.getBoundingClientRect();
    const sx = r.width / canvas.width, sy = r.height / canvas.height;
    selEl.hidden = false;
    selEl.style.left = (canvas.offsetLeft + sel.x * sx) + 'px';
    selEl.style.top = (canvas.offsetTop + sel.y * sy) + 'px';
    selEl.style.width = Math.max(1, sel.w * sx) + 'px';
    selEl.style.height = Math.max(1, sel.h * sy) + 'px';
  }

  canvas.addEventListener('pointerdown', e => {
    if (e.button === 1 || e.button === 2) {       // 右键/中键拖动 = 平移视图（和主画布一致）
      e.preventDefault();
      drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, sl: stage.scrollLeft, st: stage.scrollTop };
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    if (floating) commitFloating(false);     // 点选区外 = 浮动内容落地
    const p = toCanvas(e);
    // 点击在选区外 → 开始新选区（吸附整数像素）
    const s = { x: Math.round(p.x), y: Math.round(p.y) };
    drag = { mode: 'new', start: s };
    sel = { x: s.x, y: s.y, w: 1, h: 1 };
    drawSel();
  });

  selEl.addEventListener('pointerdown', e => {
    if (e.button === 1 || e.button === 2) {
      e.preventDefault(); e.stopPropagation();
      drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, sl: stage.scrollLeft, st: stage.scrollTop };
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const p = toCanvas(e);
    const h = e.target && e.target.dataset ? e.target.dataset.h : null;
    if (h) {
      if (floating) commitFloating(true);
      drag = { mode: 'resize', handle: h, orig: { ...sel }, start: p };
      return;
    }
    if (tool === 'crop') {
      if (floating) commitFloating(true);
      drag = { mode: 'moveRect', orig: { ...sel }, start: p };
      return;
    }
    // 点选区内 = 抬起内容成为浮动选区（画图式）；之后拖动只移动浮动内容
    if (!floating) liftSelection();
    drag = { mode: 'floatMove', start: p, orig: { x: floating.x, y: floating.y } };
  });

  function cropCanvas(srcCanvas, x, y, w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
    c.getContext('2d').drawImage(srcCanvas, x, y, w, h, 0, 0, c.width, c.height);
    return c;
  }

  // ---------- 浮动选区 ----------
  function redrawBase() {
    if (baseSnap) ctx.putImageData(baseSnap, 0, 0);
    if (floating) {
      ctx.save(); ctx.imageSmoothingEnabled = false;
      ctx.drawImage(floating.img, floating.x, floating.y);
      ctx.restore();
    }
  }
  function liftSelection() {
    const r0 = { x: Math.round(sel.x), y: Math.round(sel.y), w: Math.round(sel.w), h: Math.round(sel.h) };
    if (r0.w < 1 || r0.h < 1) return;
    const region = cropCanvas(canvas, r0.x, r0.y, r0.w, r0.h);
    pushHistory();                               // 历史记在"抬起前"
    ctx.clearRect(r0.x, r0.y, r0.w, r0.h);
    baseSnap = ctx.getImageData(0, 0, canvas.width, canvas.height);
    floating = { img: region, x: r0.x, y: r0.y, w: r0.w, h: r0.h };
    sel = { x: r0.x, y: r0.y, w: r0.w, h: r0.h };
    redrawBase(); drawSel();
  }
  function commitFloating(keepSel) {
    if (!floating) return;
    redrawBase();                                // 画布 = 底 + 浮动内容
    floating = null; baseSnap = null;
    if (!keepSel) sel = null;
    drawSel();
    commitImage();                               // 落地后写回
  }

  function resizeRect(handle, orig, p) {
    let { x, y, w, h } = orig;
    const x2 = orig.x + orig.w, y2 = orig.y + orig.h;
    if (handle.includes('w')) { x = Math.min(p.x, x2 - 1); w = x2 - x; }
    if (handle.includes('e')) { w = Math.max(1, p.x - x); }
    if (handle.includes('n')) { y = Math.min(p.y, y2 - 1); h = y2 - y; }
    if (handle.includes('s')) { h = Math.max(1, p.y - y); }
    x = Math.max(0, Math.min(x, canvas.width - 1));
    y = Math.max(0, Math.min(y, canvas.height - 1));
    w = Math.max(1, Math.min(w, canvas.width - x));
    h = Math.max(1, Math.min(h, canvas.height - y));
    return { x, y, w, h };
  }

  function moveHandler(e) {
    if (!drag) return;
    if (drag.mode === 'pan') {
      stage.scrollLeft = drag.sl - (e.clientX - drag.sx);
      stage.scrollTop = drag.st - (e.clientY - drag.sy);
      return;
    }
    const p = toCanvas(e);
    if (drag.mode === 'new') {
      const nx = Math.max(0, Math.min(canvas.width, Math.round(p.x)));
      const ny = Math.max(0, Math.min(canvas.height, Math.round(p.y)));
      sel = norm({ x: drag.start.x, y: drag.start.y, w: nx - drag.start.x, h: ny - drag.start.y });
      drawSel();
      return;
    }
    if (drag.mode === 'resize') { sel = resizeRect(drag.handle, drag.orig, p); drawSel(); return; }
    if (drag.mode === 'moveRect') {
      const dx = p.x - drag.start.x, dy = p.y - drag.start.y;
      sel = {
        x: Math.max(0, Math.min(canvas.width - drag.orig.w, Math.round(drag.orig.x + dx))),
        y: Math.max(0, Math.min(canvas.height - drag.orig.h, Math.round(drag.orig.y + dy))),
        w: drag.orig.w, h: drag.orig.h,
      };
      drawSel();
      return;
    }
    // 移动浮动选区（不落地，松手后仍浮着）
    const dx = p.x - drag.start.x, dy = p.y - drag.start.y;
    const nx = Math.max(0, Math.min(canvas.width - floating.w, Math.round(drag.orig.x + dx)));
    const ny = Math.max(0, Math.min(canvas.height - floating.h, Math.round(drag.orig.y + dy)));
    floating.x = nx; floating.y = ny;
    sel = { x: nx, y: ny, w: floating.w, h: floating.h };
    redrawBase(); drawSel();
  }

  function upHandler() {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.mode === 'pan') return;
    if (d.mode === 'new' || d.mode === 'resize' || d.mode === 'moveRect') {
      if (sel && (sel.w < 2 || sel.h < 2)) sel = null;
      drawSel();
      return;
    }
    drawSel();     // floatMove：保持浮动，松手不落地、不写回
  }

  window.addEventListener('pointermove', moveHandler);
  window.addEventListener('pointerup', upHandler);

  // ---------- 操作 ----------
  function confirmCrop() {
    if (tool !== 'crop' || !sel) return;
    if (floating) commitFloating(true);
    const r = sel; sel = null; drawSel();
    doCrop(r);
  }

  function doCrop(r) {
    if (floating) commitFloating(true);
    pushHistory();
    const old = cloneCanvas();
    const x = Math.max(0, Math.round(r.x)), y = Math.max(0, Math.round(r.y));
    const w = Math.max(1, Math.min(Math.round(r.w), canvas.width - x));
    const h = Math.max(1, Math.min(Math.round(r.h), canvas.height - y));
    canvas.width = w; canvas.height = h;
    ctx.drawImage(old, x, y, w, h, 0, 0, w, h);
    sel = null; drawSel(); syncInputs(); applyZoom(); updateInfo();
    commitImage();
  }

  function rotate(dir) {
    if (floating) commitFloating(true);
    pushHistory();
    const old = cloneCanvas(), ow = canvas.width, oh = canvas.height;
    canvas.width = oh; canvas.height = ow;
    ctx.save();
    if (dir > 0) { ctx.translate(canvas.width, 0); ctx.rotate(Math.PI / 2); }
    else { ctx.translate(0, canvas.height); ctx.rotate(-Math.PI / 2); }
    ctx.drawImage(old, 0, 0);
    ctx.restore();
    sel = null; drawSel(); syncInputs(); applyZoom(); commitImage();
  }

  function applyScale() {
    if (floating) commitFloating(true);
    let w = Math.max(8, Math.round(Number(wIn.value) || 0));
    let h = Math.max(8, Math.round(Number(hIn.value) || 0));
    if (lockEl.checked) {
      const ratio = canvas.width / canvas.height;
      if (Number(wIn.value) !== canvas.width) h = Math.max(8, Math.round(w / ratio));
      else w = Math.max(8, Math.round(h * ratio));
    }
    if (w === canvas.width && h === canvas.height) return;
    pushHistory();
    const old = cloneCanvas();
    canvas.width = w; canvas.height = h;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(old, 0, 0, w, h);
    sel = null; drawSel(); syncInputs(); applyZoom(); commitImage();
  }

  // 画布大小（不重采样：像素留在左上角，多出来的部分透明）
  function applyCanvasSize() {
    if (floating) commitFloating(true);
    const w = Math.max(8, Math.round(Number(cwIn.value) || 0));
    const h = Math.max(8, Math.round(Number(chIn.value) || 0));
    if (w === canvas.width && h === canvas.height) return;
    pushHistory();
    const old = cloneCanvas();
    canvas.width = w; canvas.height = h;
    ctx.drawImage(old, 0, 0);
    sel = null; drawSel(); syncInputs(); applyZoom(); commitImage();
  }

  function trim() {
    if (floating) commitFloating(true);
    let x0 = canvas.width, y0 = canvas.height, x1 = -1, y1 = -1;
    try {
      const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
        if (d[(y * canvas.width + x) * 4 + 3] !== 0) {
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    } catch (e) { toast('无法读取像素（图片来源受限）'); return; }
    if (x1 < 0) { toast('整张都是透明的'); return; }
    doCrop({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
  }

  // ---------- 标题实时生效 ----------
  let titleTimer = null;
  const applyTitle = () => {
    if (titleTimer) { clearTimeout(titleTimer); titleTimer = null; }
    api.save({ title: String(titleEl.value || '').trim() });
  };
  titleEl.addEventListener('input', () => {
    if (titleTimer) clearTimeout(titleTimer);
    titleTimer = setTimeout(applyTitle, 400);
  });
  titleEl.addEventListener('change', applyTitle);
  titleShowEl.addEventListener('change', () => {
    api.save({ titleShow: titleShowEl.checked });
  });

  // ---------- 工具栏 ----------
  layer.addEventListener('click', e => {
    const btn = e.target && e.target.closest ? e.target.closest('button') : null;
    if (!btn) return;
    if (btn.dataset.tool) {
      if (floating) commitFloating(false);      // 切工具 = 点选区外，先落地
      tool = btn.dataset.tool;
      layer.querySelectorAll('button[data-tool]').forEach(b => b.classList.toggle('on', b === btn));
      updateInfo();
      return;
    }
    switch (btn.dataset.act) {
      case 'rotL': rotate(-1); break;
      case 'rotR': rotate(1); break;
      case 'scale': applyScale(); break;
      case 'canvas': applyCanvasSize(); break;
      case 'trim': trim(); break;
      case 'undo': undo(); break;
      case 'redo': redo(); break;
      case 'vfit': fitView(); break;
      case 'v100': setZoom(1); break;
      case 'vout': setZoom(viewZoom / 1.25); break;
      case 'vin': setZoom(viewZoom * 1.25); break;
      case 'close': close(); break;
    }
  });

  selEl.addEventListener('dblclick', e => {
    if (tool === 'crop' && sel) { e.preventDefault(); confirmCrop(); }
  });

  // ---------- Ctrl+滚轮 ----------
  // 无选区：缩放视图（以指针为锚，和主画布一致）；有选区：缩放选区里的像素
  layer.addEventListener('wheel', e => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    if (sel && tool === 'select') { scaleSelection(e.deltaY < 0 ? 1.1 : 1 / 1.1); return; }
    const f = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    const nz = Math.max(0.05, Math.min(8, viewZoom * f));
    const r = canvas.getBoundingClientRect();
    const rx = (e.clientX - r.left) / r.width, ry = (e.clientY - r.top) / r.height;
    fitMode = false; viewZoom = nz; applyZoom();
    const r2 = canvas.getBoundingClientRect();
    stage.scrollLeft += (r2.left + rx * r2.width) - e.clientX;
    stage.scrollTop += (r2.top + ry * r2.height) - e.clientY;
  }, { passive: false });

  // 缩放选区里的像素（有选区时 Ctrl+滚轮 / 也不影响视图）
  function scaleSelection(f) {
    if (!sel) return;
    if (floating) { floating = null; baseSnap = null; }   // 先落地再按像素缩放
    const r = { x: Math.round(sel.x), y: Math.round(sel.y), w: Math.round(sel.w), h: Math.round(sel.h) };
    if (r.w < 1 || r.h < 1) return;
    const nw = Math.max(1, Math.round(r.w * f)), nh = Math.max(1, Math.round(r.h * f));
    const nx = Math.max(0, Math.min(canvas.width - nw, Math.round(r.x + (r.w - nw) / 2)));
    const ny = Math.max(0, Math.min(canvas.height - nh, Math.round(r.y + (r.h - nh) / 2)));
    const region = cropCanvas(canvas, r.x, r.y, r.w, r.h);
    pushHistory();
    ctx.clearRect(r.x, r.y, r.w, r.h);
    ctx.save(); ctx.imageSmoothingEnabled = true;
    ctx.drawImage(region, nx, ny, nw, nh);
    ctx.restore();
    sel = { x: nx, y: ny, w: nw, h: nh };
    drawSel(); commitImage();
  }

  wIn.addEventListener('input', () => {
    if (!lockEl.checked) return;
    const ratio = canvas.width / canvas.height;
    const w = Number(wIn.value);
    if (w > 0) hIn.value = Math.max(8, Math.round(w / ratio));
  });
  hIn.addEventListener('input', () => {
    if (!lockEl.checked) return;
    const ratio = canvas.width / canvas.height;
    const h = Number(hIn.value);
    if (h > 0) wIn.value = Math.max(8, Math.round(h * ratio));
  });

  // ---------- 键盘 ----------
  function onKey(e) {
    const tag = e.target && e.target.tagName;
    if ((tag === 'INPUT' || tag === 'TEXTAREA') && e.key !== 'Escape') return;   // 标题/数字输入框里不抢键
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault(); e.stopPropagation();
      if (e.shiftKey) redo(); else undo();
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault(); e.stopPropagation(); redo();
    } else if (e.key === 'Enter') {
      if (floating) { e.preventDefault(); e.stopPropagation(); commitFloating(false); }
      else if (tool === 'crop' && sel) { e.preventDefault(); e.stopPropagation(); confirmCrop(); }
    } else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      if (floating) commitFloating(false);
      else if (sel) { sel = null; drawSel(); } else close();
    } else if (e.key === 'Delete' || e.key === 'Backspace' || e.key === 'x' || e.key === 'X') {
      if (tool === 'select' && sel && !drag) {
        e.preventDefault(); e.stopPropagation();
        if (floating) {                                   // 丢弃浮动内容（原位留空）
          if (baseSnap) ctx.putImageData(baseSnap, 0, 0);
          floating = null; baseSnap = null; sel = null;
          drawSel(); commitImage(); return;
        }
        pushHistory();
        ctx.clearRect(Math.round(sel.x), Math.round(sel.y), Math.round(sel.w), Math.round(sel.h));
        drawSel(); commitImage();
      }
    }
  }
  window.addEventListener('keydown', onKey, true);

  // 编辑器内禁用浏览器右键菜单（右键用于平移）
  layer.addEventListener('contextmenu', e => e.preventDefault());

  let closing = false;
  function close() {
    if (closing) return;
    closing = true;
    if (titleTimer) applyTitle();
    const t = String(titleEl.value || '').trim();
    const cur = card.src || '';
    if (t && /^png\//.test(cur)) {
      renameAsset(cur, t).then(ns => {
        const final = ns || cur;
        const stem = final.replace(/^png\//, '').replace(/\.[^.]+$/, '');
        const patch = {};
        if (final !== cur) patch.src = final;
        if (card.title !== stem) patch.title = stem;   // 标题与文件名严格一致
        if (Object.keys(patch).length) api.save(patch);
        finishClose();
      }).catch(() => finishClose());
      return;
    }
    if (t && card.title !== t) api.save({ title: t });
    finishClose();
  }

  function finishClose() {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('pointermove', moveHandler);
    window.removeEventListener('pointerup', upHandler);
    layer.remove();
    document.body.classList.remove('editor-open');
    if (api.close) api.close();
  }

  fitView();
  applyZoom();
  // 默认 100% 显示（1:1 像素最清晰）；需要看全图点「适应」
  setZoom(1);
}
