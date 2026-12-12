// 排布层：输入内容树，输出「每个节点放在哪、多大」。
// 当前只实现 simplest：自由画布（用户自己摆）。
// 关键：这里允许出现 x/y，节点本身永远不存 x/y。

import { childrenOf } from '../nodes/document.js';

/**
 * @typedef {{ id:string, x:number, y:number, w:number, h:number }} Box
 */

/** 估一个节点占的框大小（内容层不知道像素，排布层才知道） */
export function measureBox(node, ctx) {
  if (node.kind === 'image') {
    const w = ctx.imageWidthOf(node);
    return { w, h: Math.round((w * node.h) / node.w) };
  }
  return { w: ctx.textWidthOf(node), h: ctx.textHeightOf(node) };
}

/**
 * 自由画布排布：只负责“把第一次见到的节点摆在空白处”，之后位置由用户拖动决定。
 * 返回 { id -> {x,y,w,h} }，纯计算，不碰 DOM。
 */
export function freeCanvasLayout(doc, opts = {}) {
  const gapX = opts.gapX ?? 48;
  const gapY = opts.gapY ?? 40;
  const startX = opts.startX ?? 80;
  const startY = opts.startY ?? 80;
  const colWidth = opts.colWidth ?? 420;
  const ctx = opts.measure;

  const boxes = new Map();
  let col = 0;
  let y = startY;
  const walk = (node) => {
    const size = measureBox(node, ctx);
    boxes.set(node.id, { x: startX + col * colWidth, y, w: size.w, h: size.h });
    y += size.h + gapY;
    for (const c of childrenOf(doc, node.id)) walk(c);
  };
  walk(doc.nodes.get(doc.rootId));
  return boxes;
}

/** 预留：树形自动排布（tidy-tree），下一步实现 */
export function treeLayout() {
  throw new Error('treeLayout 尚未实现（排布阶段再做）');
}
