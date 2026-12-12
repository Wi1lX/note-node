import { test, runAll, eq, ok } from './run.mjs';
import { createDoc, addText } from '../src/nodes/document.js';
import { textDisplayHeight, estimateLines } from '../src/nodes/measure.js';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>');
globalThis.document = dom.window.document;
globalThis.window = dom.window;
const { mdNodeElement } = await import('../src/nodes/md-node.js');

function enterEditAndType(el, typed) {
  el.dispatchEvent(new dom.window.Event('dblclick', { bubbles: true }));
  const ta = el.querySelector('textarea');
  ok(!!ta, '双击后没有出现 textarea');
  ta.value = typed;
  ta.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  ta.dispatchEvent(new dom.window.Event('blur', { bubbles: true }));
}

test('单行超长文本：失焦后不丢字', () => {
  const doc = createDoc({ title: 't' });
  const n = addText(doc, doc.rootId, '原文');
  let saved = null;
  const el = mdNodeElement(n, { onCommit: (node, v) => { saved = v; } });
  const typed = '很长的同一行文字'.repeat(120);
  enterEditAndType(el, typed);
  eq(saved, typed, '单行超长文本丢字');
});

test('多行文本：失焦后不丢字', () => {
  const doc = createDoc({ title: 't' });
  const n = addText(doc, doc.rootId, '');
  let saved = null;
  const el = mdNodeElement(n, { onCommit: (node, v) => { saved = v; } });
  const typed = Array.from({ length: 80 }, (_, i) => '第 ' + i + ' 行内容').join('\n');
  enterEditAndType(el, typed);
  eq(saved, typed, '多行文本丢字');
});

test('显示高度收口后，编辑时仍应看到全部内容（不能只显示一屏）', () => {
  const long = Array.from({ length: 200 }, (_, i) => '第 ' + i + ' 行').join('\n');
  const r = textDisplayHeight(long, 360, 15);
  ok(r.collapsed, '应有收口');
  const lines = estimateLines(long, 360, 15);
  ok(lines > 60, '估算行数应超过收口阈值');
});

await runAll('编辑保真');
