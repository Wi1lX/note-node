// 尺寸的唯一来源。
//
// 卡片高度有两处可能的值：DOM 量出来的 offsetHeight，和按比率算出的图片高度。
// 任何地方要“卡片多高”，都必须走这里，不要在别处再算一遍。

export function cardHeight(c) {
  if (!c) return 100;
  if (!c.el) return 100;
  let h = c.el.offsetHeight;
  if (!(h > 2)) h = c.type === 'image' ? (c.w / (c.ratio || 1)) : 44;
  return Math.round(h);
}
