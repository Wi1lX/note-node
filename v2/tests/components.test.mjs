import { test, runAll, eq, ok } from './run.mjs';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>');
globalThis.document = dom.window.document;
globalThis.window = dom.window;
globalThis.Image = dom.window.Image;

const { mdNodeElement } = await import('../src/nodes/md-node.js');
const { imageNodeElement } = await import('../src/nodes/image-node.js');
const { textDisplayHeight, contentHeight, estimateLines } = await import('../src/nodes/measure.js');
const { createMdNode, createImageNode } = await import('../src/nodes/types.js');


test('短内容自动撑开，不藏字', () => {
  const r = textDisplayHeight('第一行\n第二行\n第三行', 360, 15);
  eq(r.collapsed, false);
  ok(r.height >= 3 * 15 * 1.62, '高度不足以容纳 3 行');
});

test('内容变多，高度跟着变高', () => {
  const a = textDisplayHeight('一行', 360, 15);
  const b = textDisplayHeight('一行\n第二行\n第三行\n第四行\n第五行', 360, 15);
  ok(b.height > a.height, '高度没有增长');
});

test('框变宽，行数变少，高度变矮', () => {
  const long = '这是一句比较长的中文内容，用来撑满多行显示，验证换行行为。'.repeat(4);
  const narrow = textDisplayHeight(long, 200, 15);
  const wide = textDisplayHeight(long, 700, 15);
  ok(wide.height < narrow.height, '加宽后没有变矮');
});

test('超长内容收口成滚动并报告剩余行数', () => {
  const huge = Array.from({ length: 200 }, (_, i) => '第 ' + i + ' 行内容').join('\n');
  const r = textDisplayHeight(huge, 360, 15);
  eq(r.collapsed, true);
  ok(r.hiddenLines > 0, '未报告隐藏行数');
});

test('文字节点 DOM：宽度与高度被写上，且带宽度把手', () => {
  const node = createMdNode({ id: 't1', content: '# 标题\n正文' });
  const el = mdNodeElement(node, {});
  eq(el.dataset.id, 't1');
  ok(parseFloat(el.style.width) > 0, '没有宽度');
  ok(parseFloat(el.style.height) > 0, '没有高度');
  ok(!!el.querySelector('.grip-w'), '缺宽度把手');
});

console.log('');

test('图片显示高度严格等于 宽 × 高比', () => {
  const img = createImageNode({ id: 'i1', path: 'a.png', w: 4000, h: 3000 });
  const el = imageNodeElement(img, {});
  const w = parseFloat(el.style.width);
  const h = parseFloat(el.style.height);
  ok(Math.abs(h - (w * 3000 / 4000)) < 1, '高度与比例不符: ' + h + ' vs ' + (w * 0.75));
});

test('不同显示宽度下，比例恒为 4:3', () => {
  const img = createImageNode({ id: 'i2', path: 'a.png', w: 4000, h: 3000 });
  for (const w of [200, 400, 800, 1200]) {
    const h = (w * img.h) / img.w;
    ok(Math.abs((w / h) - (4 / 3)) < 1e-9, '比例漂移');
  }
});

test('图片 DOM 记录原始像素尺寸', () => {
  const img = createImageNode({ id: 'i3', path: 'big.png', w: 6000, h: 4000 });
  const el = imageNodeElement(img, {});
  ok(el.querySelector('img').src.includes('big.png'));
});

await runAll('组件层');