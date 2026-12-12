// 文档 = 纯内容树。这里没有任何 x/y/像素。
import {
  createMdNode, createImageNode, clampMdWidth, clampImageWidth,
} from './types.js';

let seq = 0;
export function nextId(prefix = 'n') {
  seq += 1;
  return prefix + String(Date.now().toString(36)) + seq.toString(36).padStart(3, '0');
}
export function _resetIdSeq() { seq = 0; }

export function createDoc({ title = '未命名笔记' } = {}) {
  const root = createMdNode({ id: nextId('root'), content: title });
  root.parentId = null;
  return { title, rootId: root.id, nodes: new Map([[root.id, root]]) };
}

export function getNode(doc, id) {
  return doc.nodes.get(id) || null;
}

export function childrenOf(doc, parentId) {
  const out = [];
  for (const n of doc.nodes.values()) if (n.parentId === parentId) out.push(n);
  return out;
}

export function descendantsOf(doc, id) {
  const out = [];
  const walk = (pid) => { for (const c of childrenOf(doc, pid)) { out.push(c); walk(c.id); } };
  walk(id);
  return out;
}

export function isDescendant(doc, ancestorId, maybeDescendantId) {
  if (ancestorId === maybeDescendantId) return true;
  let cur = getNode(doc, maybeDescendantId);
  while (cur && cur.parentId != null) {
    if (cur.parentId === ancestorId) return true;
    cur = getNode(doc, cur.parentId);
  }
  return false;
}

export function addText(doc, parentId, content = '') {
  const parent = getNode(doc, parentId);
  if (!parent) throw new Error('parent not found: ' + parentId);
  const node = createMdNode({ id: nextId(), content, parentId });
  doc.nodes.set(node.id, node);
  return node;
}

export function addImage(doc, parentId, { path, w, h }, opts = {}) {
  const parent = getNode(doc, parentId);
  if (!parent) throw new Error('parent not found: ' + parentId);
  const node = createImageNode({ id: nextId('img'), path, w, h, parentId });
  if (opts.style) Object.assign(node.style, opts.style);
  doc.nodes.set(node.id, node);
  return node;
}

export function removeSubtree(doc, id) {
  const node = getNode(doc, id);
  if (!node) return 0;
  if (node.id === doc.rootId) throw new Error('cannot remove root node');
  const victims = [node, ...descendantsOf(doc, id)];
  for (const v of victims) doc.nodes.delete(v.id);
  return victims.length;
}

/** 移动节点到新父级。禁止移进自己的子树（会成环）。 */
export function moveNode(doc, id, newParentId) {
  const node = getNode(doc, id);
  if (!node) throw new Error('node not found: ' + id);
  if (id === doc.rootId) throw new Error('cannot move root node');
  if (!getNode(doc, newParentId)) throw new Error('new parent not found: ' + newParentId);
  if (isDescendant(doc, id, newParentId)) throw new Error('cannot move node into its own subtree');
  node.parentId = newParentId;
  return node;
}

export function renameDoc(doc, title) {
  doc.title = String(title || '未命名笔记');
  const root = getNode(doc, doc.rootId);
  if (root) root.content = doc.title;
  return doc;
}

/** 序列化：节点按树序展开，保证稳定可 diff */
export function serializableNodes(doc) {
  const out = [];
  const walk = (n) => {
    out.push({ ...n, style: { ...n.style } });
    for (const c of childrenOf(doc, n.id)) walk(c);
  };
  walk(getNode(doc, doc.rootId));
  return out;
}

export function nodeCount(doc) { return doc.nodes.size; }
