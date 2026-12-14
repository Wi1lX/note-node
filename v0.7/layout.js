// 一键整理：可见节点的树形布局（纯计算，不碰 DOM / 全局 state）。
// 竖向：子节点带从上往下堆，父按子带中心居中；向上溢出计入子树高度。横向：columns 同层同 x，compact 紧跟父右侧。
// 多父只认第一条父边；折叠节点的子孙不参与排版，但跟着父整体平移。
export const GAP_X = 76;
export const GAP_Y = 18;

const groupIndexOf = (groups, id) => groups.find(g => g.members.indexOf(id) >= 0) || null;
const unitKeyOf = (groups, id) => { const g = groupIndexOf(groups, id); return g ? 'G:' + g.id : 'N:' + id; };

/** 被折叠节点藏起来的全部子孙。 */
export function hiddenIds(cards, links, groups = []) {
  const kids = new Map();
  for (const l of links) {
    if (!kids.has(l.parent)) kids.set(l.parent, []);
    kids.get(l.parent).push(l.child);
  }
  const hidden = new Set();
  for (const c of cards) {
    if (!c.collapsed) continue;
    const stack = (kids.get(c.id) || []).slice();
    while (stack.length) {
      const id = stack.pop();
      if (hidden.has(id)) continue;
      hidden.add(id);
      const next = kids.get(id);
      if (next) for (const n of next) stack.push(n);
    }
  }
  // 绑定组按整体隐藏：任意成员被折叠藏起来，整组都不参与排版
  const queue = [...hidden];
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    const g = groupIndexOf(groups, id);
    if (g) for (const m of g.members) if (!hidden.has(m)) { hidden.add(m); queue.push(m); }
    const next = kids.get(id);
    if (next) for (const n of next) if (!hidden.has(n)) { hidden.add(n); queue.push(n); }
  }
  return hidden;
}

/** 单元及其子树里最靠上的 y（局部整理的基准）。 */
function subtreeTopY(u) {
  let top = Infinity;
  for (const m of u.members) top = Math.min(top, m.y);
  for (const c of u.children) top = Math.min(top, subtreeTopY(c));
  return top === Infinity ? u.y0 : top;
}

/**
 * @param {(card) => number} measure 卡片高度
 * @param {number|null} scopeRootId 只整理这个子树；null = 全部
 * @param {{mode?: 'columns'|'compact'}} [opts]
 */
export function tidyLayout(cards, links, groups, measure, scopeRootId, opts) {
  const mode = opts && opts.mode === 'compact' ? 'compact' : 'columns';
  if (!cards.length) return false;
  const hidden = hiddenIds(cards, links, groups);
  const visible = cards.filter(c => !hidden.has(c.id));
  if (!visible.length) return false;

  // 1. 可见节点 → 单元（绑定组算整体）
  const units = new Map(), unitOf = new Map();
  for (const c of visible) {
    const key = unitKeyOf(groups, c.id);
    let u = units.get(key);
    if (!u) { u = { key, members: [], children: [], parent: null }; units.set(key, u); }
    u.members.push(c);
    unitOf.set(c.id, u);
  }
  for (const u of units.values()) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const m of u.members) {
      const w = m.w > 4 ? m.w : 220;   // 宽度为 0 的历史数据按默认宽度
      minX = Math.min(minX, m.x); minY = Math.min(minY, m.y);
      maxX = Math.max(maxX, m.x + w); maxY = Math.max(maxY, m.y + measure(m));
    }
    u.x0 = minX; u.y0 = minY; u.w = maxX - minX; u.h = maxY - minY;
  }

  // 2. 边：同一个子只认第一条父边
  for (const l of links) {
    const a = unitOf.get(l.parent), b = unitOf.get(l.child);
    if (!a || !b || a === b || b.parent) continue;
    b.parent = a;
    a.children.push(b);
  }
  for (const u of units.values()) u.children.sort((a, b) => a.y0 - b.y0);

  // 3. 根与起点
  let roots, baseX = 100, baseY = 100;
  if (scopeRootId != null) {
    const su = unitOf.get(scopeRootId);
    if (!su) return false;
    roots = [su];
    baseX = su.x0;
    baseY = subtreeTopY(su);   // 用子树包围盒顶部，避免每按一次往下漂
  } else {
    roots = [...units.values()].filter(u => !u.parent).sort((a, b) => a.y0 - b.y0);
  }
  if (!roots.length) return false;

  // 4. 深度列（仅 columns）
  const maxW = [];
  const scan = (u, level) => {
    maxW[level] = Math.max(maxW[level] || 0, u.w);
    for (const c of u.children) scan(c, level + 1);
  };
  const colX = [];
  if (mode === 'columns') {
    for (const r of roots) scan(r, 0);
    let cursorX = baseX;
    for (let i = 0; i < maxW.length; i++) { colX[i] = cursorX; cursorX += maxW[i] + GAP_X; }
  }

  // 5. 竖向测量（相对坐标，允许父负偏移）
  const visiting = new Set();
  function measureUnit(u) {
    if (visiting.has(u.key)) { u.children = []; u._top = 0; u._min = 0; u._h = u.h; return; }   // 防环
    visiting.add(u.key);
    if (!u.children.length) { visiting.delete(u.key); u._top = 0; u._min = 0; u._h = u.h; return; }
    let y = 0;
    for (const c of u.children) { measureUnit(c); c._bandY = y; y += c._h + GAP_Y; }
    const span = y - GAP_Y;
    const first = u.children[0], last = u.children[u.children.length - 1];
    const center = (first._bandY + last._bandY + last._h) / 2;
    u._top = center - u.h / 2;
    u._min = Math.min(u._top, 0);
    u._h = Math.max(u._top + u.h, span) - u._min;
    visiting.delete(u.key);
  }

  // 6. 落位
  const oldPos = new Map(cards.map(c => [c.id, { x: c.x, y: c.y }]));
  function place(u, top, left, level) {
    const unitTop = top + (u._top - u._min);
    const x = mode === 'compact' ? left : colX[level];
    const dx = x - u.x0, dy = unitTop - u.y0;
    for (const m of u.members) { m.x += dx; m.y += dy; }
    for (const c of u.children) place(c, top + (c._bandY - u._min), x + u.w + GAP_X, level + 1);
  }
  let cursorY = baseY;
  for (const r of roots) { measureUnit(r); place(r, cursorY, baseX, 0); cursorY += r._h + GAP_Y * 2; }

  // 7. 折叠节点的子孙跟着父整体平移
  const shifted = new Set(), kids = new Map();
  for (const l of links) {
    if (!kids.has(l.parent)) kids.set(l.parent, []);
    kids.get(l.parent).push(l.child);
  }
  for (const c of cards) {
    if (!c.collapsed || hidden.has(c.id)) continue;
    const before = oldPos.get(c.id);
    if (!before) continue;
    const mx = c.x - before.x, my = c.y - before.y;
    if (!mx && !my) continue;
    const stack = (kids.get(c.id) || []).slice();
    while (stack.length) {
      const id = stack.pop();
      if (shifted.has(id)) continue;
      // 绑定组一起平移：被折叠藏住的组也必须保持内部相对位置，
      // 否则展开后组框会缩水/变形（代表随父移动、成员留在原地）。
      const g = groupIndexOf(groups, id);
      for (const mid of g ? g.members : [id]) {
        if (shifted.has(mid)) continue;
        shifted.add(mid);
        const dc = cards.find(x => x.id === mid);
        if (dc) { dc.x += mx; dc.y += my; }
        const next = kids.get(mid);
        if (next) for (const n of next) stack.push(n);
      }
    }
  }
  return true;
}
