// 一键整理：叶序 tidy tree，单位是“绑定组”。
//
// 这一层是纯计算：不 import DOM、不 import state、不写 el.style。
// 输入（cards / links / groups / measure）全部由调用方传进来，
// 输出是直接改卡片上的 x、y —— 由调用方负责把坐标刷到屏幕上。
// 好处：以后可以拿 Node 直接跑布局快照测试。

export const GAP_X = 76;
export const GAP_Y = 18;

function groupIndexOf(groups, id) {
  return groups.find(g => g.members.indexOf(id) >= 0) || null;
}

function unitKeyOf(groups, id) {
  const g = groupIndexOf(groups, id);
  return g ? 'G:' + g.id : 'N:' + id;
}

/** 递归摆放一个单元：叶子的 cursor 往下走，父节点居中对齐首尾子节点。 */
function layoutUnit(u) {
  if (!u.children.length) {
    u._top = u.cursor;
    u._bottom = u._top + u.h;
    u.cursor = u._bottom + GAP_Y;
    return;
  }
  for (const c of u.children) {
    c.cursor = u.cursor;
    layoutUnit(c);
    u.cursor = c.cursor;
  }
  const first = u.children[0];
  const last = u.children[u.children.length - 1];
  u._top = (first._top + last._bottom) / 2 - u.h / 2;
  u._bottom = Math.max(last._bottom, u._top + u.h);
}

/**
 * @param {Array} cards   节点数组（会被改 x/y）
 * @param {Array} links   { parent, child }
 * @param {Array} groups  { id, members }
 * @param {(card) => number} measure  卡片高度
 * @param {number|null} scopeRootId   只整理这个节点的子树；null = 全部
 * @returns {boolean} 是否真的进行了布局
 */
export function tidyLayout(cards, links, groups, measure, scopeRootId) {
  if (!cards.length) return false;

  const units = new Map();
  for (const c of cards) {
    const k = unitKeyOf(groups, c.id);
    if (!units.has(k)) units.set(k, { key: k, members: [], children: [] });
    units.get(k).members.push(c);
  }
  for (const u of units.values()) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const m of u.members) {
      minX = Math.min(minX, m.x); minY = Math.min(minY, m.y);
      maxX = Math.max(maxX, m.x + m.w); maxY = Math.max(maxY, m.y + measure(m));
    }
    u.x = minX; u.y = minY; u.w = maxX - minX; u.h = maxY - minY;
  }

  const seenEdge = new Set();
  for (const l of links) {
    const a = unitKeyOf(groups, l.parent), b = unitKeyOf(groups, l.child);
    if (a === b) continue;
    const pc = cards.find(c => c.id === l.parent);
    if (pc && pc.collapsed) continue;
    const key = a + '>' + b;
    if (seenEdge.has(key)) continue;
    seenEdge.add(key);
    const ua = units.get(a), ub = units.get(b);
    if (ua && ub) ua.children.push(ub);
  }
  for (const u of units.values()) u.children.sort((a, b) => a.y - b.y);

  const childKeys = new Set();
  for (const u of units.values()) for (const c of u.children) childKeys.add(c.key);
  let roots;
  if (scopeRootId != null) {
    const su = units.get(unitKeyOf(groups, scopeRootId));
    if (!su) return false;
    roots = [su];
  } else {
    roots = [...units.values()].filter(u => !childKeys.has(u.key));
  }

  const placed = new Set();
  function place(u, left) {
    if (placed.has(u.key)) return;
    placed.add(u.key);
    const dx = left - u.x, dy = u._top - u.y;
    for (const m of u.members) {
      m.x += dx; m.y += dy;
    }
    u.x = left; u.y = u._top;
    for (const c of u.children) place(c, left + u.w + GAP_X);
  }

  let cursor = 100;
  for (const r of roots) {
    r.cursor = cursor;
    layoutUnit(r);
    place(r, 100);
    cursor = r.cursor + GAP_Y * 2;
  }
  return true;
}
