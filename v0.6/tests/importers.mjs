// OPML 解析器专项测试：用真实的幕布导出文件，不靠手写的假数据。
import { parseOpml, countNodes, htmlToText, decodeEntities } from '../importers.js';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  →  ' + JSON.stringify(extra) : '')); }
}

const xml = readFileSync(new URL('../../docs/政治.opml', import.meta.url), 'utf8');

console.log('\n[1] 实体与富文本');
ok(decodeEntities('&lt;a&gt; &amp; &quot;b&quot;') === '<a> & "b"', '解 XML 实体');
ok(htmlToText('%3Cspan%3E%E4%BD%A0%0A%E5%A5%BD%3C/span%3E') === '你\n好', 'URL 编码的富文本还原换行');

console.log('\n[2] 真实文件结构');
const parsed = parseOpml(xml);
ok(parsed.title === '政治', '标题来自 <title>', parsed.title);
ok(parsed.roots.length >= 1, '至少一个顶层节点', parsed.roots.length);

const outlines = (xml.match(/<outline\b/g) || []).length;
let outlineNodes = 0;
(function walk(list) { for (const n of list) { outlineNodes++; walk(n.children); } })(parsed.roots);
ok(outlineNodes === outlines, '每个 outline 都变成一个节点', { outlineNodes, outlines });

const total = countNodes(parsed.roots);
ok(total === outlines + 2, '两张图片各算一个节点', total);

console.log('\n[3] 内容');
const root = parsed.roots[0];
ok(root.text === '马克思主义基本原理', '根节点文字', root.text);
ok(root.note === '22%～3+5+1', '备注被读出来', root.note);
ok(root.children.some(n => n.text === '马哲'), '有子节点「马哲」');
const mazhe = root.children.find(n => n.text === '马哲');
ok(mazhe.children.some(n => n.text === '唯物辩证法'), '层级正确：马哲 → 唯物辩证法');

let withNote = 0, withImage = 0, withNewline = 0;
(function walk(list) {
  for (const n of list) {
    if (n.note) withNote++;
    if (n.images.length) withImage++;
    if (n.text.includes('\n')) withNewline++;
    walk(n.children);
  }
})(parsed.roots);
ok(withNote === (xml.match(/(?<!_mubu)_note="[^"]+"/g) || []).length, '备注数量和源文件一致', withNote);
ok(withImage === 2, '2 个图片节点', withImage);
ok(withNewline > 0, '多行内容保留了换行', withNewline);

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败\n');
process.exit(fail ? 1 : 0);
