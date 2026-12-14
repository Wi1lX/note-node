// 树/组结构算法：只读 state 数组，不碰 DOM / 视图。
import { cards, links, groups, groupOf, state } from './state.js';

/** 组的代表节点；兼容没有 rep 字段的旧数据（回退到第一个成员）。 */
export function groupRepOf(g) {
  if (!g || !Array.isArray(g.members) || !g.members.length) return null;
  return g.members.includes(g.rep) ? g.rep : g.members[0];
}

/** 节点所在组的代表 id；不在组里就返回自己。 */
export function groupRepId(id) {
  const g = groupOf(id);
  return g ? (groupRepOf(g) ?? id) : id;
}

/** 这个节点是否是所在组的代表。 */
export function isGroupRep(id) {
  const g = groupOf(id);
  return !!g && groupRepOf(g) === id;
}

/** id 的全部后代（Set 防多父重复访问）。 */
export function descendantsOf(id) {
  const out = new Set();
  (function walk(pid) {
    for (const l of links) if (l.parent === pid && !out.has(l.child)) { out.add(l.child); walk(l.child); }
  })(id);
  return out;
}

/** 被折叠节点藏起来的那些节点。 */
export function hiddenSet() {
  const hidden = new Set();
  for (const c of cards) if (c.collapsed) for (const d of descendantsOf(c.id)) hidden.add(d);
  // 绑定组是不可拆分的单元：只要有一个成员被折叠藏住，整组都跟着藏住，
  // 否则代表被藏时其他成员还留在外面，组框也会被拉伸变形。
  let changed = true;
  while (changed) {
    changed = false;
    for (const g of groups) {
      if (!g.members.some(id => hidden.has(id))) continue;
      for (const id of g.members) if (!hidden.has(id)) { hidden.add(id); changed = true; }
    }
    for (const id of [...hidden]) {
      for (const d of descendantsOf(id)) if (!hidden.has(d)) { hidden.add(d); changed = true; }
    }
  }
  return hidden;
}

/** 拖动一个节点要一起带走的东西：自己、后代、绑定组里的同伴。 */
export function affectedBy(id) {
  const set = new Set([id, ...descendantsOf(id)]);
  for (const nodeId of [...set]) {
    const g = groupOf(nodeId);
    if (!g) continue;
    for (const m of g.members) { set.add(m); for (const d of descendantsOf(m)) set.add(d); }
  }
  return set;
}

/** 节点挂着的父级连线（最多一条）。 */
export const childLinkOf = id => links.find(l => l.child === id) || null;

export const hasDirectLink = (parentId, childId) => links.some(l => l.child === childId && l.parent === parentId);

/**
 * 成组后的结构收敛：所有组外父子关系都只挂在代表节点上。
 * - 节点是组成员（含非代表）时，把连线端点映射到代表
 * - 删除组内连线和自环；同一子节点只保留第一条父边；避免映射后成环
 */
export function normalizeGroup(g) {
  if (!g) return;
  if (!Array.isArray(g.members)) g.members = [];
  g.members = g.members.filter((id, i, arr) => arr.indexOf(id) === i);
  if (g.members.length < 2) {
    g.rep = g.members.length ? g.members[0] : null;
    return;
  }
  let rep = groupRepOf(g);
  if (state.ROOT_ID != null && g.members.includes(state.ROOT_ID)) rep = state.ROOT_ID;
  g.rep = rep;
  const ids = new Set(g.members);

  const out = [];
  const children = new Map();       // parent -> [child]
  const seenChild = new Set();
  const reaches = (from, to) => {
    const stack = [from], seen = new Set();
    while (stack.length) {
      const cur = stack.pop();
      if (cur === to) return true;
      if (seen.has(cur)) continue;
      seen.add(cur);
      for (const ch of children.get(cur) || []) stack.push(ch);
    }
    return false;
  };
  for (const l of links) {
    let p = l.parent, c = l.child;
    if (ids.has(p)) p = rep;
    if (ids.has(c)) c = rep;
    if (p === c || seenChild.has(c)) continue;
    if (reaches(c, p)) continue;   // 映射端点后不能形成环
    out.push({ parent: p, child: c });
    seenChild.add(c);
    if (!children.has(p)) children.set(p, []);
    children.get(p).push(c);
  }
  links.splice(0, links.length, ...out);
}
