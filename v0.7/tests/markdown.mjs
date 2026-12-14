// Markdown 渲染器测试：渲染正确、危险内容被转义、不支持的语法不丢文字。
import { renderMarkdown } from '../markdown.js';

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  →  ' + JSON.stringify(extra) : '')); }
}
const md = s => renderMarkdown(s);

console.log('\n[1] 块级语法');
ok(/<h1>标题<\/h1>/.test(md('# 标题')), '标题');
ok(/<p>#标题<\/p>/.test(md('#标题')), '# 后没有空格不算标题（严格 Markdown）');
ok(/<p>##二级<\/p>/.test(md('##二级')), '多级标题同样要空格');
ok(/<h3>小标题<\/h3>/.test(md('### 小标题')), '三级标题');
ok(/<pre><code>const a = 1 &lt; 2;<\/code><\/pre>/.test(md('```js\nconst a = 1 < 2;\n```')), '代码块转义');
ok(/<ul><li>一<\/li><li>二<ul><li>二之一<\/li><\/ul><\/li><\/ul>/.test(md('- 一\n- 二\n  - 二之一')), '嵌套列表');
ok(/<ol><li>a<\/li><li>b<\/li><\/ol>/.test(md('1. a\n2. b')), '有序列表');
ok(/<blockquote>引用<br>第二行<\/blockquote>/.test(md('> 引用\n> 第二行')), '引用');
ok(/<hr>/.test(md('---')), '分割线');
ok(/<table><thead><tr><th>a<\/th><th>b<\/th><\/tr><\/thead><tbody><tr><td>1<\/td><td>2<\/td><\/tr><\/tbody><\/table>/.test(md('| a | b |\n| --- | --- |\n| 1 | 2 |')), '表格');
ok(/<p>第一行<br>第二行<\/p>/.test(md('第一行\n第二行')), '段落内换行');

console.log('\n[2] 行内语法');
ok(/<strong>粗<\/strong>/.test(md('**粗**')), '粗体');
ok(/<em>斜<\/em>/.test(md('*斜*')), '斜体');
ok(/<del>删<\/del>/.test(md('~~删~~')), '删除线');
ok(/<code>码<\/code>/.test(md('`码`')), '行内代码');
ok(/<a href="https:\/\/x\.com" target="_blank" rel="noopener">链接<\/a>/.test(md('[链接](https://x.com)')), '链接');
ok(/data-node="5"/.test(md('[去](node:5)')) && !/target="_blank"/.test(md('[去](node:5)')), '节点 id 链接（应用内，无 target）');
ok(/data-node-title="标题"/.test(md('[[标题]]')), '双链 [[标题]]');
ok(/<img alt="图" class="md-img" data-asset="png\/a\.png">/.test(md('![图](png/a.png)')), '本地图片标记 data-asset（渲染后读取）');
ok(/<img alt="图" src="https:\/\/x\.com\/a\.png">/.test(md('![图](https://x.com/a.png)')), '远程图片直接 src');
ok(/data-asset="C:\\Users\\Me\\My Pictures\\screen shot 1\.png"/.test(md('![图](C:\\Users\\Me\\My Pictures\\screen shot 1.png)')), 'Windows 绝对路径带空格');
ok(/data-asset="png\/my file\.png"/.test(md('![图](<png/my file.png>)')), '尖括号包裹的带空格路径');
ok(/data-asset="D:\\a b\\c\.png"/.test(md('![图]("D:\\a b\\c.png"](https://markdown.com.cn)')), '引号包裹的图片路径');
ok(/<a href="https:\/\/x\.com\/\?a=1&amp;b=2" target="_blank" rel="noopener">链接<\/a>/.test(md('[链接](https://x.com/?a=1&b=2)')), '链接 URL 中的 & 不被二次转义');
ok(/<a href="https:\/\/x\.com" target="_blank" rel="noopener">https:\/\/x\.com<\/a>/.test(md('<https://x.com>')), '自动链接 <https://...>');
ok(/<a href="mailto:a@b\.com" target="_blank" rel="noopener">a@b\.com<\/a>/.test(md('<a@b.com>')), '自动链接 <邮箱>');
ok(/<span class="math-inline" data-math="a\^2"><\/span>/.test(md('$a^2$')) && !/<em>/.test(md('$a*b*c$')), '行内数学公式占位且不参与斜体解析');
ok(/<div class="math-block" data-math="a\+b"><\/div>/.test(md('$$\na+b\n$$')), '块级数学公式 $$...$$');
ok(/<div class="math-block" data-math="x=1"><\/div>/.test(md('$$x=1$$')), '单行块级公式 $$...$$');
ok(/<pre><code class="language-mermaid">graph TD; A--&gt;B;<\/code><\/pre>/.test(md('```mermaid\ngraph TD; A-->B;\n```')), 'mermaid 代码块保留语言标记');
ok(/<p>a   b<\/p>/.test(md('a   b')) && /<p>  x<\/p>/.test(md('  x')), '段内/行首空格保留在 HTML 源中');

console.log('\n[3] 安全与不丢字');
const danger = md('<script>alert(1)</script>');
ok(!/<script>/.test(danger) && /&lt;script&gt;/.test(danger), '原始 HTML 被转义');
ok(/<em>word<\/em>/.test(md('This <em>word</em> is italic.')) && !/<em>bad/.test(md('<em onclick="x()">bad</em>')), '安全内联 HTML 白名单');
ok(!/javascript:/i.test(md('[坏](javascript:alert(1))')), 'javascript: 链接被清空');
ok(md('未闭合的 **粗 和 [链接](').includes('未闭合的'), '不完整语法原样保留文字');
ok(md('普通文本').includes('普通文本'), '纯文本原样保留');
ok(md('') === '', '空字符串返回空');

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败\n');
process.exit(fail ? 1 : 0);
