// 卡片高度的唯一来源：DOM 的 offsetHeight，图片按比率算，量不到时兜底。
export function cardHeight(c) {
  if (!c || !c.el) return 100;
  let h = c.el.offsetHeight;
  if (!(h > 2)) h = c.type === 'image' ? c.w / (c.ratio || 1) : 44;
  return Math.round(h);
}
