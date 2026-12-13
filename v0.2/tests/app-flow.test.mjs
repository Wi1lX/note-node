import { test, runAll, eq, ok } from './run.mjs';
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const dom = new JSDOM('<!doctype html><html><body><main id="stage"><div id="canvas"></div></main>' +
  '<button id="addText"></button><button id="addImage"></button><button id="toggleDemo"></button>' +
  '<input id="fileInput" type="file"/>' +
  '<span id="statNodes"></span><span id="statImages"></span><span id="statSel"></span></body></html>');
globalThis.document = dom.window.document;
globalThis.window = dom.window;
globalThis.Image = dom.window.Image;
globalThis.URL = dom.window.URL;

import { marked } from 'marked';
import DOMPurify from 'dompurify';
const { configureMarkdown } = await import('../src/render/markdown.js');
configureMarkdown({ marked, purify: DOMPurify(dom.window) });

const { createDoc, addText } = await import('../src/nodes/document.js');
const { mdNodeElement } = await import('../src/nodes/md-node.js');

test('完整链路：渲染 → 双击 → 输入多行 → 失焦 → 内容与显示都还在', () => {
  const doc = createDoc({ title: 't' });
  const n = addText(doc, doc.rootId, '');
  const canvas = document.getElementById('canvas');

  const mount = () => {
    canvas.innerHTML = '';
    const el = mdNodeElement(n, { onCommit: (node, v) => { node.content = v; mount(); } });
    canvas.appendChild(el);
    return el;
  };
  const el = mount();

  el.dispatchEvent(new dom.window.Event('dblclick', { bubbles: true }));
  const ta = el.querySelector('textarea');
  ok(!!ta, '无编辑框');
  const typed = ['# 标题', '', '- 第一项', '- 第二项', '', '正文段落一', '正文段落二', '正文段落三'].join('\n');
  ta.value = typed;
  ta.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  ta.dispatchEvent(new dom.window.Event('blur', { bubbles: true }));

  eq(n.content, typed, '节点内容丢字');
  const fresh = canvas.querySelector('.node');
  ok(fresh && !!fresh.querySelector('.node-body'), '重渲染失败');
  const html = fresh.querySelector('.node-body').innerHTML;
  for (const piece of ['标题', '第一项', '第二项', '正文段落一', '正文段落二', '正文段落三']) {
    ok(html.includes(piece), '显示丢失了：' + piece + '  | html=' + html.slice(0, 200));
  }
  ok(/<br\s*\/?>|<p>/.test(html), '换行没有被渲染成段落/换行');
});

await runAll('完整链路');
