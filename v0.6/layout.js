// 一键整理：可见节点的树形布局（纯计算）。
//
// 不碰 DOM、不读全局 state，输入全部由调用方传入；输出只改 card.x / card.y。
//
// 旧实现有三个真 bug，这次一起修掉：
//   1. 被折叠节点藏起来的子孙仍在 units 里，但它们的父边被跳过 → 变成“野生根”，
//      排在画布上占位、把别的根往下顶。
//   2. 父节点比子树高时 _top 允许为负，但子树高度没把这段算进去 → 压到上一个兄弟。
//   3. 多父节点被两个父各排一次，place 去重后留下空洞。
//
// 现在的做法：
//   - 先算可见集合，只排可见节点；折叠节点的子孙跟着父节点整体平移。
//   - 竖向：子节点带从上往下堆，父节点按子带中心居中；父向上溢出的量计入子树高度。
//   - 横向：按深度列对齐，同层同 x，列宽取该层最宽的那个。
//   - 多父：同一个子只认第一条父边，其余父边只画线不参与排版。

export const GAP_X = 76;
export const GAP_Y = 18;

function groupIndexOf(groups, id) {
  return groups.find(g => g.members.indexOf(id) >= 0) || null;
}

function unitKeyOf(groups, id) {
  const g = groupIndexOf(groups, id);
  return g ? 'G:' + g.id : 'N:' + id;
}

/** 一个单元及其子树里，最靠上的那个 y（用来给局部整理定基准）。 */
function subtreeTopY(u) {
  let top = Infinity;
  for (const m of u.members) top = Math.min(top, m.y);
  for (const c of u.children) top = Math.min(top, subtreeTopY(c));
  return top === Infinity ? u.y0 : top;
}

/** 被折叠节点藏起来的全部子孙（纯函数）。 */
export function hiddenIds(cards, links) {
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
  return hidden;
}

/**
 * @param {Array} cards   节点数组（会被改 x/y）
 * @param {Array} links   { parent, child }
 * @param {Array} groups  { id, members }
 * @param {(card) => number} measure  卡片高度
 * @param {number|null} scopeRootId   只整理这个节点的子树；null = 全部
 * @param {{mode?: 'columns'|'compact'}} [opts]
 *        columns（默认）：同层同 x，列宽取该层最宽 —— 整齐，但宽节点会把整层推远
 *        compact：子节点紧跟父节点右侧 —— 紧凑，但列会参差
 * @returns {boolean} 是否真的进行了布局
 */
export function tidyLayout(cards, links, groups, measure, scopeRootId, opts) {
  const mode = (opts && opts.mode) === 'compact' ? 'compact' : 'columns';
  if (!cards.length) return false;

  const hidden = hiddenIds(cards, links);
  const visible = cards.filter(c => !hidden.has(c.id));
  if (!visible.length) return false;

  // ---------- 1. 可见节点 → 单元（绑定组算一个整体） ----------
  const units = new Map();
  const unitOf = new Map();          // cardId -> unit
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
      const w = m.w > 4 ? m.w : 220;   // 宽度为 0 的历史数据按默认宽度算，别把树压成一条线
      minX = Math.min(minX, m.x); minY = Math.min(minY, m.y);
      maxX = Math.max(maxX, m.x + w); maxY = Math.max(maxY, m.y + measure(m));
    }
    u.x0 = minX; u.y0 = minY; u.w = maxX - minX; u.h = maxY - minY;
  }

  // ---------- 2. 边：只看可见单元；同一个子只认第一条父边 ----------
  for (const l of links) {
    const a = unitOf.get(l.parent), b = unitOf.get(l.child);
    if (!a || !b || a === b) continue;
    if (b.parent) continue;
    b.parent = a;
    a.children.push(b);
  }
  for (const u of units.values()) u.children.sort((a, b) => a.y0 - b.y0);

  // ---------- 3. 根与起点 ----------
  let roots, baseX = 100, baseY = 100;
  if (scopeRootId != null) {
    const su = unitOf.get(scopeRootId);
    if (!su) return false;
    roots = [su];
    baseX = su.x0;
    // 基准要用「整棵子树包围盒的顶部」，不能用选中节点自己的 y：
    // 父节点在子节点带里居中，会落到 baseY + 偏移；下一次基准又变成新 y，
    // 每按一次就往下漂一段（局部整理越按越往下的原因）。
    baseY = subtreeTopY(su);
  } else {
    roots = [...units.values()].filter(u => !u.parent);
    roots.sort((a, b) => a.y0 - b.y0);   // 多根时按当前上下顺序排，别按数组顺序
  }
  if (!roots.length) return false;

  // ---------- 4. 深度列（仅 columns 模式需要） ----------
  const maxW = [];
  function scan(u, level) {
    maxW[level] = Math.max(maxW[level] || 0, u.w);
    for (const c of u.children) scan(c, level + 1);
  }
  const colX = [];
  if (mode === 'columns') {
    for (const r of roots) scan(r, 0);
    let cursorX = baseX;
    for (let i = 0; i < maxW.length; i++) {
      colX[i] = cursorX;
      cursorX += maxW[i] + GAP_X;
    }
  }

  // ---------- 5. 竖向测量（相对坐标，允许父节点负偏移） ----------
  // visiting 防环：连父子没有环检测，万一出现 A→B→A，这里按叶子处理，不递归到爆栈。
  const visiting = new Set();
  function measureUnit(u) {
    if (visiting.has(u.key)) {
      u.children = [];
      u._top = 0; u._min = 0; u._h = u.h;
      return;
    }
    visiting.add(u.key);
    if (!u.children.length) {
      visiting.delete(u.key);
      u._top = 0; u._min = 0; u._h = u.h;
      return;
    }
    let y = 0;
    for (const c of u.children) {
      measureUnit(c);
      c._bandY = y;
      y += c._h + GAP_Y;
    }
    const span = y - GAP_Y;
    const first = u.children[0];
    const last = u.children[u.children.length - 1];
    const center = (first._bandY + (last._bandY + last._h)) / 2;
    u._top = center - u.h / 2;       // 父比子高时这里是负数
    u._min = Math.min(u._top, 0);
    const bottom = Math.max(u._top + u.h, span);
    u._h = bottom - u._min;          // 向上溢出的量计入子树高度
    visiting.delete(u.key);
  }

  // ---------- 6. 落位 ----------
  const oldPos = new Map(cards.map(c => [c.id, { x: c.x, y: c.y }]));

  function place(u, top, left, level) {
    const unitTop = top + (u._top - u._min);
    const x = (mode === 'compact') ? left : colX[level];
    const dx = x - u.x0;
    const dy = unitTop - u.y0;
    for (const m of u.members) { m.x += dx; m.y += dy; }
    for (const c of u.children) {
      place(c, top + (c._bandY - u._min), x + u.w + GAP_X, level + 1);
    }
  }

  let cursorY = baseY;
  for (const r of roots) {
    measureUnit(r);
    place(r, cursorY, baseX, 0);
    cursorY += r._h + GAP_Y * 2;
  }

  // ---------- 7. 折叠节点的子孙跟着整体平移 ----------
  const shifted = new Set();
  const kids = new Map();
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
      shifted.add(id);
      const dc = cards.find(x => x.id === id);
      if (dc) { dc.x += mx; dc.y += my; }
      const next = kids.get(id);
      if (next) for (const n of next) stack.push(n);
    }
  }

  return true;
}
