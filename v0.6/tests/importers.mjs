// OPML 解析器测试：用自带 fixture，不依赖用户数据。
import { parseOpml, countNodes, htmlToText, decodeEntities } from '../importers.js';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  →  ' + JSON.stringify(extra) : '')); }
}

const xml = readFileSync(new URL('./fixtures/sample.opml', import.meta.url), 'utf8');

console.log('\n[1] 实体与富文本');
ok(decodeEntities('&lt;a&gt; &amp; &quot;b&quot;') === '<a> & "b"', '解 XML 实体');
ok(htmlToText('%3Cspan%3E%E4%BD%A0%0A%E5%A5%BD%3C/span%3E') === '你\n好', 'URL 编码的富文本还原换行');

console.log('\n[2] 结构');
const parsed = parseOpml(xml);
ok(parsed.title === '测试大纲', '标题来自 <title>', parsed.title);
ok(parsed.roots.length === 1, '一个顶层节点', parsed.roots.length);

const outlines = (xml.match(/<outline\b/g) || []).length;
let walked = 0;
(function walk(list) { for (const n of list) { walked++; walk(n.children); } })(parsed.roots);
ok(walked === outlines, '每个 outline 都变成一个节点', { walked, outlines });
ok(countNodes(parsed.roots) === outlines + 1, '图片多算一个节点', countNodes(parsed.roots));

console.log('\n[3] 内容');
const root = parsed.roots[0];
ok(root.text === '根', '根节点文字', root.text);
const a = root.children.find(n => n.text === '子 A');
ok(a && a.note === '备注一', '备注被读出来', a && a.note);
const b = root.children.find(n => n.text === '子 B');
const img = b && b.children[0];
ok(img && img.images.length === 1 && img.images[0].uri === 'https://x/y.png', '图片 JSON 解析成 uri', img && img.images);
ok(root.children.some(n => n.text === '两行\n文字'), '实体换行保留');

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败\n');
process.exit(fail ? 1 : 0);
