// Markdown 渲染：用成熟库，不手搓。
// 浏览器里用 UMD 全局（marked / DOMPurify），Node 里可注入。

let _marked = null;
let _purify = null;

export function configureMarkdown({ marked, purify }) {
  if (marked) _marked = marked;
  if (purify) _purify = purify;
}

function resolve() {
  if (_marked && _purify) return { marked: _marked, purify: _purify };
  const g = globalThis;
  const m = g.marked;
  const p = g.DOMPurify;
  if (m && p) { _marked = m; _purify = p; return { marked: m, purify: p }; }
  return null;
}

/** 渲染 Markdown → 安全 HTML。库没加载时降级为纯文本，绝不抛错。 */
export function renderMarkdown(src) {
  const text = String(src == null ? '' : src);
  if (!text) return '';
  const lib = resolve();
  if (!lib) return '<p class="plain">' + text.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])) + '</p>';
  const html = lib.marked.parse(text, { breaks: true, gfm: true });
  return lib.purify.sanitize(html, { USE_PROFILES: { html: true } });
}

/** 渲染后纯文本（去掉 Markdown 记号），用于内容完整性核验 */
export function plainTextOf(src) {
  const text = String(src == null ? '' : src);
  return text
    .split(/\r?\n/)
    .filter(l => !/^\s*```/.test(l))
    .map(l => l.replace(/^\s*(#{1,6}|[-*+]|\d+\.)\s+/, '').replace(/^>\s?/, ''))
    .join(' ')
    .replace(/\*\*|__|\*|`|~~/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, '')
    .trim();
}
