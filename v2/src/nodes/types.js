// 节点类型：只有内容，没有位置。
// 位置由 layout 层计算，节点自己永远不知道自己在哪。

export const TEXT_MIN_WIDTH = 180;
export const TEXT_MAX_WIDTH = 1400;
export const IMAGE_MIN_WIDTH = 80;
export const IMAGE_MAX_WIDTH = 1600;
export const DEFAULT_MD_STYLE = Object.freeze({ width: 360, fontSize: 15 });

/**
 * Markdown 节点。名字就叫 md，因为它在磁盘上就是一个 .md 文件的内容。
 */
export function createMdNode({ id, content = '', style = {}, parentId = null } = {}) {
  return {
    id,
    kind: 'md',
    parentId,
    content: String(content),
    style: { ...DEFAULT_MD_STYLE, ...style },
  };
}

/**
 * 图片节点。只保存路径 + 导入时的原始像素尺寸。
 * 显示高度 = 显示宽度 × h / w，所以比例天然不变。
 */
export function createImageNode({ id, path, w, h, parentId = null, style = {} } = {}) {
  return {
    id,
    kind: 'image',
    parentId,
    path,
    w,
    h,
    style: { width: 360, ...style },
  };
}

export function clampMdWidth(w) {
  return Math.min(TEXT_MAX_WIDTH, Math.max(TEXT_MIN_WIDTH, Math.round(Number(w) || 360)));
}
export function clampImageWidth(w) {
  return Math.min(IMAGE_MAX_WIDTH, Math.max(IMAGE_MIN_WIDTH, Math.round(Number(w) || 360)));
}

/** 显示高度完全由宽度和原图比例推出，保证不变形 */
export function displayHeight(node, displayWidth) {
  const width = Number(displayWidth);
  return Math.round((width * node.h) / node.w);
}

/** 原图长宽比（只读工具） */
export function imageRatio(node) {
  return node.w / node.h;
}
