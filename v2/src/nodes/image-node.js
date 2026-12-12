import { clampImageWidth, displayHeight } from './types.js';

/**
 * 图片节点视图。只有两件事：移动（外层负责）和缩放。
 * 高度 = 宽度 × 原图高 / 原图宽 —— 比例天然锁定，没有任何额外校验。
 */
export function imageNodeElement(node, { onResizeWidth } = {}) {
  const el = document.createElement('div');
  el.className = 'node node-image';
  el.dataset.id = node.id;

  const width = clampImageWidth(node.style.width);
  el.style.width = width + 'px';
  el.style.height = displayHeight(node, width) + 'px';

  const img = document.createElement('img');
  img.src = node.path;
  img.alt = '';
  img.draggable = false;
  el.appendChild(img);

  const grip = document.createElement('div');
  grip.className = 'grip-corner';
  el.appendChild(grip);
  grip.addEventListener('pointerdown', (ev) => {
    ev.stopPropagation();
    const x0 = ev.clientX;
    const w0 = width;
    const move = (e) => {
      const nw = clampImageWidth(w0 + (e.clientX - x0));
      el.style.width = nw + 'px';
      el.style.height = displayHeight(node, nw) + 'px';
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      onResizeWidth && onResizeWidth(node, clampImageWidth(parseFloat(el.style.width)));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });

  return el;
}
