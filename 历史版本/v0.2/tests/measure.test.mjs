import { test, runAll, eq, ok } from './run.mjs';
import { visualWidth, estimateLines, contentHeight, textDisplayHeight, LINE_HEIGHT, AUTO_GROW_MAX_LINES } from '../src/nodes/measure.js';


test('中文按 1、英文按 0.55 计宽', () => {
  eq(visualWidth('中文'), 2);
  ok(Math.abs(visualWidth('abcd') - 2.2) < 1e-9);
});

test('硬换行计入行数', () => {
  ok(estimateLines('a\nb\nc', 1000, 15) >= 3);
});

test('宽度越大，需要的高度越小', () => {
  const t = '内容'.repeat(200);
  ok(contentHeight(t, 300, 15) > contentHeight(t, 900, 15));
});

test('收口高度上限稳定，不随字数增长', () => {
  const a = 'x'.repeat(5000), b = 'x'.repeat(50000);
  const ra = textDisplayHeight(a, 360, 15), rb = textDisplayHeight(b, 360, 15);
  eq(ra.height, rb.height, '收口高度不应随字数变化');
  ok(rb.hiddenLines > ra.hiddenLines);
});

test('行高与上限是明确常量（防止哪天被悄悄改）', () => {
  eq(LINE_HEIGHT, 1.62);
  eq(AUTO_GROW_MAX_LINES, 60);
});

await runAll('测量层');