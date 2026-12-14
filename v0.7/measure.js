// 卡片尺寸的唯一来源。
export const ONE_CHAR_WIDTH = 44;        // 新文字节点的初始宽度 = 一个字（15px 字 + 28px 内边距 + 1）
export const CHAR_WIDTH = 15;
export const AUTO_WIDTH_MAX = 30 * CHAR_WIDTH + 28;   // 自动拓宽的上限：30 个字（478px）

export function cardHeight(c) {
  if (!c || !c.el) return 100;
  let h = c.el.offsetHeight;
  if (!(h > 2)) {
    h = c.type === 'image'
      ? c.w / (c.ratio || 1) + (c.title && c.titleShow ? 28 : 0)
      : 44;
  }
  return Math.round(h);
}
