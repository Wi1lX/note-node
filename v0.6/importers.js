// 导入器：把大纲类文件解析成统一的树，交给画布去生成节点。
//
// 目前只有 OPML（幕布 / 大多数大纲工具都能导出）。
// 这一层是纯函数：不碰 DOM、不碰 state，方便直接用 Node 测试。

/** 解 XML 实体的常见几个。 */
export function decodeEntities(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, function (_, h) { return String.fromCodePoint(parseInt(h, 16)); })
    .replace(/&#(\d+);/g, function (_, d) { return String.fromCodePoint(parseInt(d, 10)); })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** 幕布把富文本存成 URL 编码的 HTML，这里只取纯文本，保留换行。 */
export function htmlToText(encoded) {
  let html;
  try { html = decodeURIComponent(encoded); } catch (e) { html = String(encoded); }
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  ).replace(/\n{3,}/g, '\n\n').trim();
}

function parseAttrs(raw) {
  const out = {};
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(raw))) out[m[1]] = m[2];
  return out;
}

/** 一个 outline 标签 → 节点。text 优先用原始 text，空了再从 _mubu_text 提取。 */
function makeNode(attrs) {
  let text = decodeEntities(attrs.text || '');
  if (!text.trim() && attrs._mubu_text) text = htmlToText(attrs._mubu_text);

  let note = decodeEntities(attrs._note || '');
  if (!note.trim() && attrs._mubu_note) note = htmlToText(attrs._mubu_note);

  let images = [];
  if (attrs._mubu_images) {
    try {
      const arr = JSON.parse(decodeURIComponent(attrs._mubu_images));
      if (Array.isArray(arr)) images = arr.filter(function (it) { return it && it.uri; });
    } catch (e) { /* 坏数据就忽略图片 */ }
  }

  return { text: text, note: note, images: images, children: [] };
}

/**
 * 解析 OPML。
 * @returns {{title: string, roots: Array}}  roots 是顶层 outline 列表
 */
export function parseOpml(xml) {
  const src = String(xml || '');
  const titleMatch = /<title>([\s\S]*?)<\/title>/i.exec(src);
  const title = titleMatch ? decodeEntities(titleMatch[1]).trim() : '';

  const roots = [];
  const stack = [];
  let i = 0;

  while (i < src.length) {
    const open = src.indexOf('<outline', i);
    const close = src.indexOf('</outline>', i);
    if (open < 0 && close < 0) break;

    if (open >= 0 && (close < 0 || open < close)) {
      // 找到标签结尾的 '>'，注意属性值里的 '>' 不能当结尾
      let j = open + '<outline'.length;
      let inQuote = false;
      for (; j < src.length; j++) {
        const ch = src[j];
        if (ch === '"') inQuote = !inQuote;
        else if (ch === '>' && !inQuote) break;
      }
      const raw = src.slice(open + '<outline'.length, j);
      const selfClosing = /\/\s*$/.test(raw);
      const node = makeNode(parseAttrs(raw.replace(/\/\s*$/, '')));

      if (stack.length) stack[stack.length - 1].children.push(node);
      else roots.push(node);

      if (!selfClosing) stack.push(node);
      i = j + 1;
    } else {
      if (stack.length) stack.pop();
      i = close + '</outline>'.length;
    }
  }

  return { title: title, roots: roots };
}

/** 树里一共有多少节点（含图片占位）。 */
export function countNodes(roots) {
  let n = 0;
  (function walk(list) {
    for (const node of list) {
      n += 1 + (node.images ? node.images.length : 0);
      walk(node.children);
    }
  })(roots);
  return n;
}
