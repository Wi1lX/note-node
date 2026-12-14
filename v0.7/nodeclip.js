// 节点子树剪贴板：Ctrl+C 复制选中节点及其后代，跨画布 Ctrl+V 粘贴。
// 剪贴板同时写结构化 HTML（应用内部用）和缩进文本（粘到外部至少可读）。
import { cards, links, groups, selected, state, view, cardById } from './state.js';
import {
  renderText, renderImage, renderGroupsLayer, refreshVisibility, redrawEdges,
  refreshSelection, updateStatus, autoWidthText,
} from './render.js';
import { attachDrag, attachResize } from './actions.js';
import { cardHeight } from './measure.js';
import { copyAsset, scheduleSave, toast } from './io.js';
import { withHistory } from './history.js';
import { groupRepId, groupRepOf, normalizeGroup } from './graph.js';

const PREFIX = 'note-node-tree:v1:';

function childrenOf() {
  const byParent = new Map();
  for (const l of links) {
    if (!byParent.has(l.parent)) byParent.set(l.parent, []);
    byParent.get(l.parent).push(l.child);
  }
  return byParent;
}

function collectSubtree(ids) {
  const byId = new Map(cards.map(c => [c.id, c]));
  const byParent = childrenOf();
  const parentOf = new Map(links.map(l => [l.child, l.parent]));
  const selectedSet = new Set(ids.filter(id => byId.has(id)));
  // 只从"没有祖先也被选中"的节点开始收集，避免同一子树重复进入。
  const roots = [...selectedSet].filter(id => {
    let p = parentOf.get(id);
    const seenParents = new Set([id]);
    while (p != null) {
      if (seenParents.has(p)) break;
      if (selectedSet.has(p)) return false;
      seenParents.add(p);
      p = parentOf.get(p);
    }
    return true;
  });
  const order = [], seen = new Set();
  const walk = id => {
    if (seen.has(id) || !byId.has(id)) return;
    seen.add(id); order.push(id);
    for (const ch of byParent.get(id) || []) walk(ch);
  };
  for (const r of roots) walk(r);
  return { order, orderSet: seen, roots, byId };
}

export function buildTreePayload(ids) {
  const { order, orderSet, roots, byId } = collectSubtree(ids || []);
  if (!order.length) return null;
  const nodes = order.map(id => {
    const c = byId.get(id);
    const o = {
      id: c.id, type: c.type, x: c.x, y: c.y, w: c.w,
      wManual: !!c.wManual, collapsed: !!c.collapsed,
    };
    if (c.type === 'text') {
      o.text = c.text || '';
      o.file = c.file || '';
    } else {
      o.src = c.src || null; o.ratio = c.ratio || 1;
      o.title = c.title || ''; o.titleShow = !!c.titleShow;
    }
    return o;
  });
  const linksOut = links.filter(l => orderSet.has(l.parent) && orderSet.has(l.child))
    .map(l => ({ parent: l.parent, child: l.child }));
  const groupsOut = groups.filter(g => g.members.length && g.members.every(m => orderSet.has(m)))
    .map(g => ({ id: g.id, rep: groupRepOf(g), members: g.members.slice() }));
  // 纯文本大纲：外部编辑器也能看懂。
  const childMap = new Map();
  for (const l of linksOut) {
    if (!childMap.has(l.parent)) childMap.set(l.parent, []);
    childMap.get(l.parent).push(l.child);
  }
  const plainLines = [];
  const plainWalk = (id, depth, seen) => {
    if (seen.has(id)) return;
    seen.add(id);
    const c = byId.get(id);
    const title = c.type === 'image'
      ? (c.title || '[图片]')
      : (String(c.text || '').split(/\r?\n/).find(l => l.trim()) || '未命名').trim();
    plainLines.push('  '.repeat(depth) + title);
    for (const ch of childMap.get(id) || []) plainWalk(ch, depth + 1, seen);
  };
  const plainSeen = new Set();
  for (const r of roots) plainWalk(r, 0, plainSeen);
  return {
    app: 'note-node', v: 1, kind: 'node-tree',
    sourceId: state.currentCanvas || '', sourcePath: state.currentPath || '',
    roots, nodes, links: linksOut, groups: groupsOut,
    plain: plainLines.join('\n'),
  };
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

async function writeClipboard(payload) {
  const encoded = encodeURIComponent(JSON.stringify(payload));
  const html = `<div data-note-tree="${encoded}">${escapeHtml(payload.plain).replace(/\n/g, '<br>')}</div>`;
  if (navigator.clipboard && window.ClipboardItem) {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/plain': new Blob([payload.plain], { type: 'text/plain' }),
        'text/html': new Blob([html], { type: 'text/html' }),
      })]);
      return true;
    } catch (e) { /* 退回纯文本形式 */ }
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(PREFIX + encoded);
      return true;
    } catch (e) {}
  }
  toast('剪贴板不可用');
  return false;
}

export async function copySelectedTree() {
  const payload = buildTreePayload([...selected]);
  if (!payload) { toast('先选中要复制的节点'); return false; }
  const ok = await writeClipboard(payload);
  if (ok) toast(`已复制 ${payload.nodes.length} 个节点（含子节点）`);
  return ok;
}

/** 从粘贴事件里解析应用自己的节点树；不是本应用格式返回 null。 */
export function parseTreeClipboard(html, text) {
  try {
    let raw = null;
    const h = String(html || '');
    const m = h.match(/data-note-tree="([^"]+)"/);
    if (m) raw = decodeURIComponent(m[1]);
    else if (String(text || '').startsWith(PREFIX)) raw = decodeURIComponent(String(text).slice(PREFIX.length));
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (!p || p.app !== 'note-node' || p.kind !== 'node-tree' || !Array.isArray(p.nodes)) return null;
    return p;
  } catch (e) { return null; }
}

function remapNodeLinks(text, map) {
  return String(text || '').replace(/\(node:(\d+)\)/g, (all, id) => {
    const nid = map.get(Number(id));
    return nid == null ? all : `(node:${nid})`;
  });
}

export async function pasteTreePayload(payload) {
  if (!payload || !Array.isArray(payload.nodes) || !payload.nodes.length) return 0;
  const oldIds = payload.nodes.map(n => n.id);
  const idMap = new Map();
  let next = state.seq;
  for (const old of oldIds) {
    if (next < old) next = old;
    idMap.set(old, ++next);
  }

  // 先把图片复制到当前画布；失败时保留原 src，节点本身不丢，最后提示。
  const missing = [];
  const nodeSrc = new Map();
  for (const n of payload.nodes) {
    if (n.type !== 'image' || !n.src) continue;
    let src = n.src;
    if (/^(png|assets)\//.test(src) && payload.sourceId) {
      try {
        src = await copyAsset(payload.sourceId, src);
      } catch (e) {
        missing.push(n.title || src);
      }
    }
    nodeSrc.set(n.id, src);
  }

  const byId = new Map(payload.nodes.map(n => [n.id, n]));
  // 以整棵子树包围盒中心放到当前视口中心，保持节点间相对位置。
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of payload.nodes) {
    minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
    const h = n.type === 'image' ? (n.w || 380) / (n.ratio || 1) : cardHeight(n);
    maxX = Math.max(maxX, n.x + (n.w || 240));
    maxY = Math.max(maxY, n.y + h);
  }
  const stageEl = document.getElementById('stage');
  const rect = stageEl && stageEl.getBoundingClientRect
    ? stageEl.getBoundingClientRect()
    : { left: 0, top: 0, width: window.innerWidth || 900, height: window.innerHeight || 600 };
  const vw = rect.width || window.innerWidth || 900;
  const vh = rect.height || window.innerHeight || 600;
  const cx = ((rect.left + vw / 2) - view.x) / view.k;
  const cy = ((rect.top + vh / 2) - view.y) / view.k;
  const dx = Math.round(cx - (minX + maxX) / 2);
  const dy = Math.round(cy - (minY + maxY) / 2);

  const parentCard = [...selected].map(id => cardById(groupRepId(id))).find(c => c)
    || cardById(state.ROOT_ID)
    && cardById(groupRepId(state.ROOT_ID));
  const addedCards = [];
  const addedGroups = [];
  let addedGroupCount = 0;

  withHistory('粘贴节点树', () => {
    state.seq = next;
    for (const old of oldIds) {
      const n = byId.get(old);
      const id = idMap.get(old);
      const c = {
        id, type: n.type, x: Math.round(n.x + dx), y: Math.round(n.y + dy),
        w: Math.max(4, Math.round(n.w || (n.type === 'image' ? 380 : 240))),
        wManual: !!n.wManual, collapsed: !!n.collapsed,
      };
      if (n.type === 'text') {
        c.text = remapNodeLinks(n.text, idMap);
        c.file = '';
      } else {
        c.src = nodeSrc.get(old) || n.src || null;
        c.ratio = n.ratio || 1;
        c.title = n.title || ''; c.titleShow = !!n.titleShow;
      }
      cards.push(c);
      addedCards.push(c);
    }
    for (const l of payload.links || []) {
      const parent = idMap.get(l.parent), child = idMap.get(l.child);
      if (parent != null && child != null) links.push({ parent, child });
    }
    if (parentCard) {
      if (parentCard.collapsed) parentCard.collapsed = false;   // 粘贴的节点不能被折叠藏住
      for (const r of payload.roots || []) {
        const nid = idMap.get(r);
        if (nid != null) links.push({ parent: parentCard.id, child: nid });
      }
    }
    for (const g of payload.groups || []) {
      const members = g.members.map(m => idMap.get(m)).filter(m => m != null);
      if (members.length >= 2) {
        const mappedRep = idMap.get(g.rep);
        const rep = members.includes(mappedRep) ? mappedRep : members[0];
        const group = { id: 'g' + (++state.seq), rep, members };
        groups.push(group);
        addedGroups.push(group);
        addedGroupCount++;
      }
    }
    for (const g of addedGroups) normalizeGroup(g);
  });

  for (const c of addedCards) {
    if (c.type === 'image') { renderImage(c); attachResize(c.el, c); }
    else { renderText(c); attachResize(c.el, c); autoWidthText(c); }
    attachDrag(c.el, c);
  }
  selected.clear();
  for (const r of payload.roots || []) {
    const id = idMap.get(r);
    if (id != null && cardById(id)) selected.add(id);
  }
  if (!selected.size && addedCards.length) selected.add(addedCards[0].id);
  renderGroupsLayer(); refreshVisibility(); redrawEdges(); refreshSelection(); updateStatus(); scheduleSave();

  if (missing.length) toast(`已粘贴，但有 ${missing.length} 张图片复制失败：${missing.slice(0, 3).join('、')}${missing.length > 3 ? '…' : ''}`);
  else toast(`已粘贴 ${addedCards.length} 个节点`);
  return addedCards.length;
}
