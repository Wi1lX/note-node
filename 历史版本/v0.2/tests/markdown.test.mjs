import { test, runAll, eq, ok } from './run.mjs';
import { renderMarkdown, plainTextOf, configureMarkdown } from '../src/render/markdown.js';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';

// Node 里给 DOMPurify 一个 window
const dom = new JSDOM('');
configureMarkdown({ marked, purify: DOMPurify(dom.window) });


test('标题/列表/粗体/代码块都能渲染', () => {
  const md = ['# 标题', '', '- 甲', '- **乙**', '', '```bash', 'ls -la', '```'].join('\n');
  const html = renderMarkdown(md);
  ok(html.includes('<h1'), '缺标题');
  ok(html.includes('<li>'), '缺列表');
  ok(html.includes('<strong>'), '缺粗体');
  ok(html.includes('<pre>') || html.includes('<code>'), '缺代码块');
});

test('内容不丢：渲染后文字与原文逐字一致', () => {
  const md = ['## 露营', '', '- 帐篷 ×1', '- **气罐** ×2', '', '正文里有一句话。'].join('\n');
  const html = renderMarkdown(md);
  const plain = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, '');
  eq(plain, plainTextOf(md), '渲染后文字与原文不一致');
});

test('防注入：脚本与事件属性被清掉', () => {
  const html = renderMarkdown('<img src=x onerror=alert(1)><script>alert(2)</script>\n\n正常文字');
  ok(!/onerror/i.test(html), 'onerror 未被清除');
  ok(!/<script/i.test(html), 'script 未被清除');
  ok(html.includes('正常文字'));
});

await runAll('Markdown');