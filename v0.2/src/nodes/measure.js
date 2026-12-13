// 文本节点：内容溢出计算。纯函数，不碰 DOM，方便测试。

export const LINE_HEIGHT = 1.62;
export const PAD_Y = 18;
export const AUTO_GROW_MAX_LINES = 60;
// 估算行数可能偏少（字体、字距、标点都会影响），补一点余量
export const LINE_SAFETY = 0.18;

function isCJK(ch) { const c = ch.codePointAt(0); return (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3000 && c <= 0x303f) || (c >= 0xff00 && c <= 0xffef); }

export function visualWidth(text) {
  let w = 0;
  for (const ch of String(text)) w += isCJK(ch) ? 1 : 0.55;
  return Math.round(w * 1000) / 1000;
}

export function estimateLines(content, width, fontSize) {
  const usable = Math.max(40, width - 28);
  const perLine = Math.max(1, usable / (fontSize * 1.02));
  const paras = String(content == null ? '' : content).split('\n');
  let lines = 0;
  for (const para of paras) lines += Math.max(1, Math.ceil(visualWidth(para) / perLine));
  return Math.ceil(lines * (1 + LINE_SAFETY));
}

export function contentHeight(content, width, fontSize) {
  return Math.ceil(estimateLines(content, width, fontSize) * fontSize * LINE_HEIGHT + PAD_Y);
}

export function textDisplayHeight(content, width, fontSize) {
  const needed = contentHeight(content, width, fontSize);
  const cap = Math.ceil(AUTO_GROW_MAX_LINES * fontSize * LINE_HEIGHT + PAD_Y);
  if (needed <= cap) return { height: needed, collapsed: false, hiddenLines: 0 };
  const hidden = Math.max(0, estimateLines(content, width, fontSize) - AUTO_GROW_MAX_LINES);
  return { height: cap, collapsed: true, hiddenLines: hidden };
}