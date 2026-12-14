// 轻量 Markdown 渲染器：纯函数，输出安全 HTML。
// 支持：标题、段落、换行、加粗/斜体/删除线、行内代码、代码块、引用、列表、分割线、表格、链接、图片。
// 不认识的语法原样输出，绝不吞字。

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const safeUrl = u => {
  const s = String(u || '').trim();
  if (/^(https?:|mailto:|data:image\/)/i.test(s)) return esc(s);
  if (/^[a-z0-9._\-\/]+\.(png|jpe?g|gif|webp|svg|avif)$/i.test(s)) return esc(s);
  return '#';
};

function inline(s) {
  s = esc(s);
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return '\u0000' + (codes.length - 1) + '\u0000'; });
  // 节点链接：[[标题]] 与 [文字](node:123)（应用内跳转，不带 target）
  s = s.replace(/\[\[([^\]]+)\]\]/g, (_, t) => `<a href="#" class="node-link" data-node-title="${t}">${t}</a>`);
  s = s.replace(/\[([^\]]+)\]\(node:(\d+)\)/g, (_, t, id) => `<a href="#" class="node-link" data-node="${id}">${t}</a>`);
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => `<img alt="${alt}" src="${safeUrl(src)}">`);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => `<a href="${safeUrl(u)}" target="_blank" rel="noopener">${t}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => '<code>' + codes[+i] + '</code>');
}

export function renderMarkdown(src) {
  const lines = String(src == null ? '' : src).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;

  const isBlockStart = line =>
    /^\s*```/.test(line) || /^#{1,6}\s/.test(line) || /^\s*>\s?/.test(line) ||
    /^\s*([-*+]|\d+\.)\s+/.test(line) || /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line) ||
    /^\s*\|.*\|\s*$/.test(line);

  while (i < lines.length) {
    const line = lines[i];

    // 代码块
    const fence = /^\s*```(.*)$/.exec(line);
    if (fence) {
      const buf = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++]);
      if (i < lines.length) i++;
      out.push('<pre><code>' + esc(buf.join('\n')) + '</code></pre>');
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
