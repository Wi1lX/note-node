import { textDisplayHeight, LINE_HEIGHT } from './measure.js';
import { clampMdWidth } from './types.js';
import { renderMarkdown } from '../render/markdown.js';

/**
 * Markdown 节点视图。
 * - 宽度由用户拖（受上下限）
 * - 高度由内容自动长出，绝不裁字
 * - 编辑时整张卡片放开高度到全部内容（不会只显示一屏）
 * - 内容过长（显示态）才收口滚动
 */
export function mdNodeElement(node, { onResizeWidth, onCommit, onEditStart } = {}) {
  const el = document.createElement('div');
  el.className = 'node node-md';
  el.dataset.id = node.id;

  const width = clampMdWidth(node.style.width);
  const size = node.style.fontSize || 15;
  const { height, collapsed, hiddenLines } = textDisplayHeight(node.content, width, size);

  el.style.width = width + 'px';
  el.style.height = height + 'px';
  el.style.fontSize = size + 'px';

  const body = document.createElement('div');
  body.className = 'node-body md';
  body.style.lineHeight = String(LINE_HEIGHT);
  body.style.overflowY = collapsed ? 'auto' : 'hidden';
  body.innerHTML = node.content
    ? renderMarkdown(node.content)
    : '<span class="hint">双击写内容（支持 Markdown）</span>';
  el.appendChild(body);

  if (collapsed) {
    const tip = document.createElement('div');
    tip.className = 'overflow-tip';
    tip.textContent = '内容较长 · 还有约 ' + hiddenLines + ' 行（双击编辑可看全部）';
    el.appendChild(tip);
  }

  // 宽度把手
  const grip = document.createElement('div');
  grip.className = 'grip-w';
  el.appendChild(grip);
  grip.addEventListener('pointerdown', (ev) => {
    ev.stopPropagation();
    const x0 = ev.clientX;
    const w0 = width;
    const move = (e) => {
      const nw = clampMdWidth(w0 + (e.clientX - x0));
      el.style.width = nw + 'px';
      const r = textDisplayHeight(node.content, nw, size);
      el.style.height = r.height + 'px';
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      onResizeWidth && onResizeWidth(node, parseFloat(el.style.width));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });

  // 双击进入编辑
  el.addEventListener('dblclick', () => {
    onEditStart && onEditStart();
    const ta = document.createElement('textarea');
    ta.className = 'node-edit';
    ta.value = node.content;
    body.innerHTML = '';
    body.appendChild(ta);
    body.style.overflowY = 'hidden';

    // ★ 编辑期间：卡片高度放开到「整段内容」，绝不裁字
    el.style.height = 'auto';
    ta.style.height = 'auto';
    ta.style.height = ta.scrollHeight + 'px';
    el.style.height = ta.scrollHeight + 28 + 'px';

    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);

    const grow = () => {
      ta.style.height = 'auto';
      ta.style.height = ta.scrollHeight + 'px';
      el.style.height = ta.scrollHeight + 28 + 'px';
    };
    ta.addEventListener('input', grow);

    let closed = false;
    const finish = () => {
      if (closed) return;
      closed = true;
      // ★ 先取 value，再提交；提交方负责重渲染
      const value = ta.value;
      onCommit && onCommit(node, value);
    };
    ta.addEventListener('blur', finish);
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') ta.blur();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ta.blur(); }
    });
  });

  return el;
}
