// 全库搜索（Ctrl+F）：搜索所有画布的节点标题/正文，回车打开目标画布并跳转选中。
import { state } from './state.js';
import { jumpToNode } from './actions.js';
import { searchCanvases, toast } from './io.js';

const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

function hl(text, q) {
  const s = String(text == null ? '' : text);
  const i = q ? s.toLowerCase().indexOf(q) : -1;
  if (i < 0) return esc(s);
  return esc(s.slice(0, i)) + '<mark>' + esc(s.slice(i, i + q.length)) + '</mark>' + esc(s.slice(i + q.length));
}

let layer = null, inputEl = null, listEl = null, results = [], active = 0;
let seqToken = 0, searchTimer = null;

export function openSearch() {
  if (layer) { inputEl.focus(); if (inputEl.select) inputEl.select(); return; }
  layer = document.createElement('div');
  layer.className = 'search-layer';
  layer.innerHTML = '<div class="search-panel">' +
    '<input class="search-input" placeholder="搜索所有画布的节点标题或内容…">' +
    '<div class="search-list"></div>' +
    '<div class="search-hint">↑↓ 选择 · Enter 跳转 · Esc 关闭</div></div>';
  document.body.appendChild(layer);
  inputEl = layer.querySelector('.search-input');
  listEl = layer.querySelector('.search-list');
  inputEl.addEventListener('input', () => { active = 0; searchNow(); });
  inputEl.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); move(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); go(active); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSearch(); }
  });
  layer.addEventListener('mousedown', e => { if (e.target === layer) closeSearch(); });
  listEl.addEventListener('click', e => {
    const item = e.target && e.target.closest ? e.target.closest('.search-item') : null;
    if (item) go(Number(item.dataset.idx));
  });
  searchNow();
  inputEl.focus();
}

export function closeSearch() {
  if (!layer) return;
  clearTimeout(searchTimer);
  searchTimer = null;
  seqToken++;
  layer.remove();
  layer = null; inputEl = null; listEl = null; results = []; active = 0;
}

function move(d) {
  if (!results.length) return;
  active = (active + d + results.length) % results.length;
  paint();
}

async function go(i) {
  const r = results[i];
  if (!r) return;
  if (state.currentCanvas !== r.canvasId) {
    const open = window.openCanvas;
    if (typeof open !== 'function') { toast('无法打开目标画布'); return; }
    try { await open(r.canvasId, r.canvasPath); } catch (e) { toast('打开画布失败: ' + e); return; }
    if (state.currentCanvas !== r.canvasId) return;
  }
  closeSearch();
  if (!jumpToNode(r.cardId)) toast('找不到目标节点，可能已被修改');
}

function paint() {
  if (!listEl) return;
  const items = listEl.querySelectorAll('.search-item');
  items.forEach((el, i) => el.classList.toggle('on', i === active));
  const cur = listEl.querySelector('.search-item.on');
  if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
}

function searchNow() {
  if (!inputEl || !listEl) return;
  const raw = String(inputEl.value || '').trim();
  const q = raw.toLowerCase();
  const token = ++seqToken;
  results = [];
  active = 0;
  clearTimeout(searchTimer);
  if (!q) {
    listEl.innerHTML = '<div class="search-empty">输入关键词搜索所有画布的节点</div>';
    return;
  }
  listEl.innerHTML = '<div class="search-empty">搜索中…</div>';
  searchTimer = setTimeout(async () => {
    let hits = [];
    try {
      hits = (await searchCanvases(raw)) || [];
    } catch (e) {
      if (token === seqToken && listEl) listEl.innerHTML = '<div class="search-empty">搜索失败：' + esc(e) + '</div>';
      return;
    }
    if (token !== seqToken || !listEl) return;
    const shown = [];
    for (const hit of hits) {
      const cardId = Number(hit && hit.cardId);
      if (!Number.isFinite(cardId)) continue;
      const isImage = hit.kind === 'image';
      const title = String(hit.title || '').trim() || (isImage ? '图片' : '未命名');
      const body = isImage ? '' : String(hit.text || '');
      const tHit = title.toLowerCase().includes(q);
      const bHit = body.toLowerCase().includes(q);
      if (!tHit && !bHit) continue;
      let snip = '';
      if (bHit) {
        const low = body.toLowerCase();
        const idx = low.indexOf(q);
        if (idx >= 0) {
          const start = Math.max(0, idx - 16), end = Math.min(body.length, idx + q.length + 28);
          snip = (start > 0 ? '…' : '') + body.slice(start, end).replace(/\s+/g, ' ') + (end < body.length ? '…' : '');
        }
      }
      shown.push({
        cardId,
        canvasId: String(hit.canvasId || ''),
        canvasName: hit.canvasName || '',
        canvasPath: hit.canvasPath || hit.canvasName || '',
        title,
        snip,
      });
      if (shown.length >= 100) break;
    }
    results = shown;
    if (!results.length) listEl.innerHTML = '<div class="search-empty">没有匹配的节点</div>';
    else {
      listEl.innerHTML = results.map((r, i) =>
        `<div class="search-item${i === active ? ' on' : ''}" data-idx="${i}"><div class="s-title">${hl(r.title, q)}</div>` +
        `<div class="s-path">${esc(r.canvasPath || r.canvasName)}</div>` +
        (r.snip ? `<div class="s-snip">${hl(r.snip, q)}</div>` : '') + '</div>').join('');
    }
    active = Math.min(active, Math.max(0, results.length - 1));
  }, 120);
}
