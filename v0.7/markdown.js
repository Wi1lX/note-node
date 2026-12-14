// 轻量 Markdown 渲染器：纯函数，输出安全 HTML。
// 支持：标题、段落、换行、加粗/斜体/删除线、行内代码、代码块、引用、列表、分割线、表格、链接、图片、自动链接、数学公式占位、mermaid 代码块。
// 不认识的语法原样输出，绝不吞字。

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// 传入的 u 已经过 esc()，这里只做协议/路径校验，不再二次转义。
const safeUrl = u => {
  const s = String(u || '').trim();
  if (/^(https?:|mailto:|data:image\/)/i.test(s)) return s;
  if (/^[a-z][a-z0-9+.-]+:/i.test(s)) return '#';   // 拒绝 javascript: 等协议（单字母盘符如 C: 不算协议）
  if (/\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)(\?.*)?$/i.test(s)) return s;
  return '#';
};

const isLocalImage = s => !/^[a-z][a-z0-9+.-]+:/i.test(s) && /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)(\?.*)?$/i.test(s);

// 清理链接/图片目的地：允许 <有空格路径>、整段用引号包起来、以及常见的 "标题" 结尾。
// 这里的 d 已经过 esc()，所以双引号表现为 &quot;。
const cleanDest = d => {
  let x = String(d == null ? '' : d).trim();
  const q = /^(?:&quot;|["'])(.*?)(?:&quot;|["'])/.exec(x);
  if (q) return q[1].trim();
  x = x.replace(/\s+(?:&quot;|["'])[^\n]*?(?:&quot;|["'])\s*$/, '');
  return x.trim();
};

function inline(raw) {
  let s = String(raw == null ? '' : raw);
  const holes = [];
  const hole = html => '\u0000' + (holes.push(html) - 1) + '\u0000';

  // 行内代码先保护（内容转义后放进占位符）
  s = s.replace(/`([^`]+)`/g, (_, c) => hole('<code>' + esc(c) + '</code>'));
  // 少量安全内联 HTML 标签原样保留（与官方 Markdown 一致），其它 HTML 仍会被转义
  s = s.replace(/<\/?(?:em|strong|b|i|u|s|del|mark|sub|sup|kbd|br)\s*\/?>/gi, m => hole(m));
  s = esc(s);

  // 数学公式抬头占位符保护，后面的 Markdown 规则不会改坏它们（此时内容已转义）
  s = s.replace(/\$\$([^$\n]+?)\$\$/g, (_, m) => hole(`<span class="math-inline math-display" data-math="${m}"></span>`));
  s = s.replace(/\$([^\s$](?:[^$\n]*?[^\s$])?)\$/g, (_, m) => hole(`<span class="math-inline" data-math="${m}"></span>`));

  // 节点链接：[[标题]] 与 [文字](node:123)（应用内跳转，不带 target）
  s = s.replace(/\[\[([^\]]+)\]\]/g, (_, t) => `<a href="#" class="node-link" data-node-title="${t}">${t}</a>`);
  s = s.replace(/\[([^\]]+)\]\(node:(\d+)\)/g, (_, t, id) => `<a href="#" class="node-link" data-node="${id}">${t}</a>`);
  // 自动链接：<https://...> / <mailto:...> / <邮箱>
  s = s.replace(/&lt;((?:https?:\/\/|mailto:)[^\s]+?)&gt;/gi, (_, u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
  s = s.replace(/&lt;([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})&gt;/g, (_, u) => `<a href="mailto:${u}" target="_blank" rel="noopener">${u}</a>`);
  // 图片：远程/内嵌直接给 src；本地文件交给渲染后的增强层通过 loadAsset 读取
  s = s.replace(/!\[([^\]]*)\]\(\s*(?:&lt;([^\n]+?)&gt;|<([^>\n]+)>|([^\n]+?))\s*\)/g, (_, alt, escAngle, rawAngle, plain) => {
    const src = cleanDest(escAngle != null ? escAngle : rawAngle != null ? rawAngle : plain);
    if (/^(https?:|data:image\/)/i.test(src)) return `<img alt="${alt}" src="${src}">`;
    if (isLocalImage(src)) return `<img alt="${alt}" class="md-img" data-asset="${src}">`;
    return `<img alt="${alt}">`;
  });
  s = s.replace(/\[([^\]]+)\]\(\s*(?:&lt;([^\n]+?)&gt;|<([^>\n]+)>|([^\n]+?))\s*\)/g, (_, t, escAngle, rawAngle, plain) => {
    const u = cleanDest(escAngle != null ? escAngle : rawAngle != null ? rawAngle : plain);
    return `<a href="${safeUrl(u)}" target="_blank" rel="noopener">${t}</a>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => holes[+i]);
}

export function renderMarkdown(src) {
  const lines = String(src == null ? '' : src).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;

  const isBlockStart = line =>
    /^\s*```/.test(line) || /^#{1,6}\s/.test(line) || /^\s*>\s?/.test(line) ||
    /^\s*([-*+]|\d+\.)\s+/.test(line) || /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line) ||
    /^\s*\|.*\|\s*$/.test(line) || /^\s*\$\$/.test(line);

  while (i < lines.length) {
    const line = lines[i];

    // 块级数学公式 $$ ... $$
    if (/^\s*\$\$/.test(line)) {
      const rest = line.replace(/^\s*\$\$/, '');
      const buf = [];
      const same = /^(.*?)\$\$\s*$/.exec(rest);
      if (same) {
        out.push(`<div class="math-block" data-math="${esc(same[1].trim())}"></div>`);
        i++;
        continue;
      }
      if (rest.trim()) buf.push(rest);
      i++;
      while (i < lines.length) {
        const l = lines[i++];
        const end = /^(.*?)\$\$\s*$/.exec(l);
        if (end) { if (end[1].trim()) buf.push(end[1]); break; }
        buf.push(l);
      }
      out.push(`<div class="math-block" data-math="${esc(buf.join('\n').trim())}"></div>`);
      continue;
    }

    // 代码块
    const fence = /^\s*```(.*)$/.exec(line);
    if (fence) {
      const info = fence[1].trim();
      const buf = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++]);
      if (i < lines.length) i++;
      const cls = /^mermaid\b/i.test(info) ? ' class="language-mermaid"' : '';
      out.push('<pre><code' + cls + '>' + esc(buf.join('\n')) + '</code></pre>');
      continue;
    }
    if (!line.trim()) { i++; continue; }

    // 标题（严格 Markdown：`#` 后必须有空格）
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); i++; continue; }

    // 分割线
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push('<hr>'); i++; continue; }

    // 引用
    if (/^\s*>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push('<blockquote>' + buf.map(l => inline(l)).join('<br>') + '</blockquote>');
      continue;
    }

    // 表格
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const cells = l => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push('<table><thead><tr>' + head.map(c => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>' +
        rows.map(r => '<tr>' + r.map(c => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>');
      continue;
    }

    // 列表（支持一级缩进嵌套）
    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
      const items = [];
      const base = (/^(\s*)/.exec(line) || ['', ''])[1].length;
      let ordered = /^\s*\d+\.\s+/.test(line);
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
        const l = lines[i++];
        const indent = ((/^(\s*)/.exec(l) || ['', ''])[1].length - base) / 2;
        const text = l.replace(/^\s*([-*+]|\d+\.)\s+/, '');
        items.push({ indent: Math.max(0, Math.round(indent)), text });
      }
      const build = (from, depth) => {
        const tag = ordered ? 'ol' : 'ul';
        let html = `<${tag}>`, j = from;
        while (j < items.length) {
          const it = items[j];
          if (it.indent < depth) break;
          if (it.indent > depth) {
            const sub = build(j, it.indent);
            html = html.replace(/<\/li>$/, sub.html + '</li>');   // 嵌套列表挂在上一个 li 里
            j = sub.next;
            continue;
          }
          html += `<li>${inline(it.text)}</li>`;
          j++;
        }
        return { html: html + `</${tag}>`, next: j };
      };
      out.push(build(0, 0).html);
      continue;
    }

    // 段落（连续行 → <br>）
    const buf = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) buf.push(lines[i++]);
    if (!buf.length) { buf.push(lines[i++]); }
    out.push('<p>' + buf.map(l => inline(l)).join('<br>') + '</p>');
  }
  return out.join('');
}
