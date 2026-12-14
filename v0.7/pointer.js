// 指针捕获小工具：拖动期间捕获指针，鼠标移出窗口/在窗口外松开也能收到 pointerup，
// 避免节点或画布内容一直“粘”在鼠标上。环境不支持时静默退化为 window 监听。
export function capturePointer(el, pointerId) {
  if (pointerId == null || !el || typeof el.setPointerCapture !== 'function') return;
  try { el.setPointerCapture(pointerId); } catch (e) { /* 某些节点/环境不支持 */ }
}

export function releasePointer(el, pointerId) {
  if (pointerId == null || !el || typeof el.releasePointerCapture !== 'function') return;
  try {
    if (typeof el.hasPointerCapture === 'function' && !el.hasPointerCapture(pointerId)) return;
    el.releasePointerCapture(pointerId);
  } catch (e) { /* ignore */ }
}
