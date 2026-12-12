import { test, runAll, eq, ok } from './run.mjs';
import {
  createDoc, getNode, childrenOf, descendantsOf, addText, addImage,
  removeSubtree, moveNode, renameDoc, serializableNodes, nodeCount, isDescendant, _resetIdSeq,
} from '../src/nodes/document.js';
import { createMdNode, createImageNode, displayHeight, imageRatio, clampMdWidth } from '../src/nodes/types.js';

let doc;
const fresh = () => { _resetIdSeq(); doc = createDoc({ title: '测试笔记' }); return doc; };


test('新文档只有一个根节点', () => {
  const d = fresh();
  eq(nodeCount(d), 1);
  const root = getNode(d, d.rootId);
  eq(root.kind, 'md');
  eq(root.content, '测试笔记');
  ok(!('x' in root) && !('y' in root), '节点不得包含位置字段');
});

test('根节点不能删、不能移', () => {
  const d = fresh();
  let threw = 0;
  try { removeSubtree(d, d.rootId); } catch { threw++; }
  try { moveNode(d, d.rootId, d.rootId); } catch { threw++; }
  eq(threw, 2);
});

test('加文字子节点并保持层级', () => {
  const d = fresh();
  const a = addText(d, d.rootId, '第一章');
  const b = addText(d, a.id, '第一节');
  eq(childrenOf(d, d.rootId).length, 1);
  eq(childrenOf(d, a.id)[0].id, b.id);
  eq(descendantsOf(d, d.rootId).length, 2);
});

test('加图片节点必须带合法原始尺寸', () => {
  const d = fresh();
  const img = addImage(d, d.rootId, { path: 'assets/a.png', w: 4000, h: 3000 });
  eq(img.w, 4000);
  eq(img.h, 3000);
});

test('图片显示高度由比例推出，永不改变长宽比', () => {
  const img = createImageNode({ id: 'i1', path: 'x.png', w: 4000, h: 3000 });
  eq(imageRatio(img), 4 / 3);
  const h1 = displayHeight(img, 400);
  const h2 = displayHeight(img, 800);
  eq(h1, 300);
  eq(h2, 600);
  eq(imageRatio(img), 4 / 3, '改显示宽度不得改比例');
});

test('移动节点：合法迁移生效', () => {
  const d = fresh();
  const a = addText(d, d.rootId, 'A');
  const b = addText(d, d.rootId, 'B');
  moveNode(d, b.id, a.id);
  eq(childrenOf(d, a.id)[0].id, b.id);
  eq(childrenOf(d, d.rootId).length, 1);
});

test('移动节点：禁止移进自己子树（防环）', () => {
  const d = fresh();
  const a = addText(d, d.rootId, 'A');
  const b = addText(d, a.id, 'B');
  const c = addText(d, b.id, 'C');
  ok(isDescendant(d, a.id, c.id));
  let threw = false;
  try { moveNode(d, a.id, c.id); } catch { threw = true; }
  ok(threw, '移进子树必须被拒绝');
});

test('删除子树：连带子孙一起删', () => {
  const d = fresh();
  const a = addText(d, d.rootId, 'A');
  addText(d, a.id, 'B');
  addText(d, a.id, 'C');
  eq(nodeCount(d), 4);
  const removed = removeSubtree(d, a.id);
  eq(removed, 3);
  eq(nodeCount(d), 1);
});

test('重命名同步根节点内容', () => {
  const d = fresh();
  renameDoc(d, '新标题');
  eq(d.title, '新标题');
  eq(getNode(d, d.rootId).content, '新标题');
});

test('序列化保持树序、且不含位置字段', () => {
  const d = fresh();
  const a = addText(d, d.rootId, 'A');
  addText(d, a.id, 'A1');
  addText(d, d.rootId, 'B');
  const arr = serializableNodes(d);
  eq(arr.map(n => n.content || n.kind), ['测试笔记', 'A', 'A1', 'B']);
  const hasPos = arr.some(n => 'x' in n || 'y' in n || 'w' in n || 'h' in n);
  eq(hasPos, false, '序列化不得出现位置字段');
});

test('文本框宽度有上下限，越界被夹住', () => {
  eq(clampMdWidth(50), 180);
  eq(clampMdWidth(99999), 1400);
  eq(clampMdWidth(360), 360);
});

await runAll('节点层');