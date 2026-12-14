// 树/组结构算法：只读 state 数组，不碰 DOM / 视图。
import { cards, links, groupOf } from './state.js';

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

/** 成组后的结构收敛：删组内父子、外部父级收拢到代表节点。 */
export function normalizeGroup(g) {
  const ids = new Set(g.members);
  const rep = g.members[0];
  for (let i = links.length - 1; i >= 0; i--) {
    if (ids.has(links[i].parent) && ids.has(links[i].child)) links.splice(i, 1);
  }
  const seen = new Set();
  for (let i = links.length - 1; i >= 0; i--) {
    const l = links[i];
    if (!ids.has(l.child) || ids.has(l.parent)) continue;
    if (seen.has(l.parent)) links.splice(i, 1);
    else { seen.add(l.parent); l.child = rep; }
  }
}
