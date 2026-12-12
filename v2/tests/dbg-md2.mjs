import { JSDOM } from 'jsdom';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { configureMarkdown, renderMarkdown } from '../src/render/markdown.js';

const dom = new JSDOM('');
const pure = DOMPurify(dom.window);
configureMarkdown({ marked, purify: pure });
const md = ['# 标题','','- 第一项','','正文段落一','正文段落二'].join('\n');
console.log('RENDERED:', JSON.stringify(renderMarkdown(md)));
console.log('PLAIN:', JSON.stringify(renderMarkdown(md).replace(/<[^>]+>/g,' ')));
