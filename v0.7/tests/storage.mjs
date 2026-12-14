// 存储测试：模拟 Tauri 命令，验证「单行内联 / 长文档单独 md / outline.md 大纲」。
let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  →  ' + JSON.stringify(extra) : '')); }
}

const store = { canvas: null, nodes: new Map(), assets: new Map(), files: new Map() };
const invoke = async (cmd, args) => {
  switch (cmd) {
    case 'save_canvas': store.canvas = args.json; return null;
    case 'load_canvas': return store.canvas;
    case 'read_node_file':
      if (!store.nodes.has(args.name)) throw new Error('not found');
      return store.nodes.get(args.name);
    case 'write_node_file': store.nodes.set(args.name, args.content); return null;
    case 'delete_node_file': store.nodes.delete(args.name); return null;
    case 'list_node_files': return [...store.nodes.keys()];
    case 'write_canvas_file': store.files.set(args.name, args.content); return null;
    default: throw new Error('unexpected cmd ' + cmd);
  }
};
globalThis.window = { __TAURI__: { core: { invoke } } };
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

const { cards, links, state } = await import('../state.js');
const io = await import('../io.js');

state.currentCanvas = 'c1'; state.currentName = '测试画布'; state.ROOT_ID = 1;
const textNode = (id, text, y = 0) => ({ id, type: 'text', x: 0, y, w: 200, text, file: '', wManual: false, collapsed: false });
const imgNode = (id, src, title, y = 0) => ({ id, type: 'image', x: 0, y, w: 200, src, ratio: 1, title, titleShow: false, collapsed: false });

cards.push(textNode(1, '单行节点', 0));
cards.push(textNode(2, '# 长文档\n第一行正文\n第二行正文', 100));
cards.push(textNode(3, '子节点', 200));
cards.push(imgNode(4, 'png/示例图.png', '示例图', 300));
links.push({ parent: 1, child: 2 }, { parent: 1, child: 3 }, { parent: 2, child: 4 });

console.log('\n[1] 单行内联 / 长文档单独 md');
await io.doSave();
const json = JSON.parse(store.canvas);
ok(!store.nodes.has('单行节点.md'), '单行节点不产生 md 文件', [...store.nodes.keys()]);
ok(store.nodes.get('长文档.md') === '# 长文档\n第一行正文\n第二行正文', '多行节点生成长文档 md');
ok(json.cards.find(c => c.id === 1).text === '单行节点' && !json.cards.find(c => c.id === 1).file, '单行正文内联在 canvas.json');
ok(json.cards.find(c => c.id === 2).file === 'md/长文档.md' && json.cards.find(c => c.id === 2).text === undefined, '长文档在 json 里只存 file 引用');

console.log('\n[2] outline.md 大纲');
const outline = store.files.get('outline.md') || '';
ok(outline.includes('- 单行节点'), '单行节点直接写全文', outline);
ok(outline.includes('  - [长文档](<md/长文档.md>)'), '长文档写成标题链接');
ok(outline.includes('    - [示例图](<png/示例图.png>)'), '图片写成标题链接（按层级缩进）');
ok(outline.includes('  - 子节点'), '子节点按层级缩进');

console.log('\n[3] 同一标题的长文档去重');
cards.push(textNode(5, '# 长文档\n另一个长文档\n第二行', 400));
await io.doSave();
ok(store.nodes.has('长文档 2.md'), '长文档重名加 “ 2”', [...store.nodes.keys()]);
ok(store.files.get('outline.md').includes('[长文档](<md/长文档 2.md>)'), '大纲里两个长文档都链接到各自文件');

console.log('\n[4] 长变短：删掉长文档文件、大纲变回单行');
cards.find(c => c.id === 2).text = '变短了';
await io.doSave();
ok(store.nodes.has('长文档.md') && !store.nodes.has('长文档 2.md'), '另一个长文档去掉序号、旧文件被删', [...store.nodes.keys()]);
ok(store.nodes.get('长文档.md') === '# 长文档\n另一个长文档\n第二行', '留下的长文档内容正确');
ok(store.files.get('outline.md').includes('- 变短了') && store.files.get('outline.md').includes('[长文档](<md/长文档.md>)'), '大纲里短节点变单行、长文档仍链接');

console.log('\n[5] 层级变化后大纲更新');
links.length = 0; links.push({ parent: 1, child: 3 }, { parent: 3, child: 2 }, { parent: 2, child: 4 });
await io.doSave();
const o2 = store.files.get('outline.md');
ok(o2.includes('  - 子节点') && o2.includes('    - 变短了') && o2.includes('      - [示例图](<png/示例图.png>)'), '改父子后大纲缩进跟着变', o2);

console.log('\n[6] 加载时读回长文档正文');
const data = await io.loadCanvas('c1');
const c1 = data.cards.find(c => c.id === 1), c2 = data.cards.find(c => c.id === 2), c5 = data.cards.find(c => c.id === 5);
ok(c1.text === '单行节点', '单行节点从 json 读回');
ok(c2.text === '变短了', '变短后的节点从 json 读回');
ok(c5.text === '# 长文档\n另一个长文档\n第二行', '长文档从 md 文件读回正文', c5.text);

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败\n');
process.exit(fail ? 1 : 0);
