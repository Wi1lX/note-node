// 画布内搜索（Ctrl+F）：搜当前画布所有节点的标题/正文，回车跳转并选中。
import { cards } from './state.js';
import { jumpToNode } from './actions.js';

const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

function titleOf(c) {
  if (c.type === 'image') return c.title || '';
  return (String(c.text || '').split(/\r?\n/).find(l => l.trim()) || '').trim().replace(/^#{1,6}\s+/, '');
}

function hl(text, q) {
  const s = String(text == null ? '' : text);
  const i = q ? s.toLowerCase().indexOf(q) : -1;
  if (i < 0) return esc(s);
  return esc(s.slice(0, i)) + '<mark>' + esc(s.slice(i, i + q.length)) + '</mark>' + esc(s.slice(i + q.length));
}

let layer = null, inputEl = null, listEl = null, results = [], active = 0;

export function openSearch() {
  if (layer) { inputEl.focus(); if (inputEl.select) inputEl.select(); return; }
  layer = document.createElement('div');
  layer.className = 'search-layer';
  layer.innerHTML = '<div class="search-panel">' +
    '<input class="search-input" placeholder="搜索节点标题或内容…">' +
    '<div class="search-list"></div>' +
    '<div class="search-hint">↑↓ 选择 · Enter 跳转 · Esc 关闭</div></div>';
  document.body.appendChild(layer);
  inputEl = layer.querySelector('.search-input');
  listEl = layer.querySelector('.search-list');
  inputEl.addEventListener('input', () => { active = 0; render(); });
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
  render();
  inputEl.focus();
}

export function closeSearch() {
  if (!layer) return;
  layer.remove();
  layer = null; inputEl = null; listEl = null; results = []; active = 0;
}

function move(d) {
  if (!results.length) return;
  active = (active + d + results.length) % results.length;
  paint();
}

function go(i) {
  const r = results[i];
  if (!r) return;
  jumpToNode(r.card.id);
  closeSearch();
}

function paint() {
  if (!listEl) return;
  const items = listEl.querySelectorAll('.search-item');
  items.forEach((el, i) => el.classList.toggle('on', i === active));
  const cur = listEl.querySelector('.search-item.on');
  if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
}

function render() {
  const q = String(inputEl.value || '').trim().toLowerCase();
  results = [];
  if (q) {
    for (const c of cards) {
      const title = titleOf(c);
      const body = c.type === 'image' ? (c.title || '') : (c.text || '');
      const tHit = title.toLowerCase().includes(q);
      const bHit = body.toLowerCase().includes(q);
      if (!tHit && !bHit) continue;
      let snip = '';
      if (bHit && c.type !== 'image') {
        const low = body.toLowerCase();
        const idx = low.indexOf(q);
        const start = Math.max(0, idx - 16), end = Math.min(body.length, idx + q.length + 28);
        snip = (start > 0 ? '…' : '') + body.slice(start, end).replace(/\s+/g, ' ') + (end < body.length ? '…' : '');
      }
      results.push({ card: c, title: title || (c.type === 'image' ? '图片' : '未命名'), snip });
      if (results.length >= 60) break;
    }
  }
  if (!q) listEl.innerHTML = '<div class="search-empty">输入关键词搜索当前画布的所有节点</div>';
  else if (!results.length) listEl.innerHTML = '<div class="search-empty">没有匹配的节点</div>';
  else {
    listEl.innerHTML = results.map((r, i) =>
      `<div class="search-item${i === active ? ' on' : ''}" data-idx="${i}"><div class="s-title">${hl(r.title, q)}</div>` +
      (r.snip ? `<div class="s-snip">${hl(r.snip, q)}</div>` : '') + '</div>').join('');
  }
  active = Math.min(active, Math.max(0, results.length - 1));
}
