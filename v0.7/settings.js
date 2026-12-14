// 设置页：覆盖层 + localStorage。只碰 DOM 和存储，不依赖其它模块。
const KEY = 'node:settings';
export const settings = { showGroups: false, showGroupReps: false, layout: 'columns', mode: 'auto' };

const LAYOUTS = [
  ['columns', '对齐列：同层同一个 x，整齐但宽节点会推远整层'],
  ['compact', '紧凑：子节点紧跟父节点右侧，省横向空间'],
];
const MODES = [
  ['auto', '自动：拖动换父级；动作后自动整理；关闭 Ctrl+方向 / HJKL 微调'],
  ['manual', '手动：拖动只移动不换父级；不自动整理；R 只整理选中子树'],
];

function persist() { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (e) {} }

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!s) return;
    if (typeof s.showGroups === 'boolean') settings.showGroups = s.showGroups;
    if (typeof s.showGroupReps === 'boolean') settings.showGroupReps = s.showGroupReps;
    if (LAYOUTS.some(o => o[0] === s.layout)) settings.layout = s.layout;
    if (MODES.some(o => o[0] === s.mode)) settings.mode = s.mode;
  } catch (e) {}
}

export function applySettings() {
  document.body.classList.toggle('show-groups', !!settings.showGroups);
  document.body.classList.toggle('show-group-reps', !!settings.showGroupReps);
}

let layer = null;
export const isSettingsOpen = () => !!layer;

export function closeSettings() {
  if (!layer) return;
  layer.remove();
  layer = null;
  document.body.classList.remove('settings-open');
}

const radios = (name, opts, cur) => opts.map(([v, text]) =>
  `<label class="settings-row"><input type="radio" name="${name}" value="${v}"${cur === v ? ' checked' : ''}/><span>${text}</span></label>`).join('');

export function openSettings() {
  if (layer) return;
  layer = document.createElement('div');
  layer.className = 'settings-layer';
  layer.innerHTML = `<div class="settings-panel">
    <div class="settings-title">设置</div>
    <label class="settings-row"><input type="checkbox" id="set-groups"${settings.showGroups ? ' checked' : ''}/><span>显示组框</span></label>
    <label class="settings-row"><input type="checkbox" id="set-group-reps"${settings.showGroupReps ? ' checked' : ''}/><span>显示组代表标记</span></label>
    <div class="settings-block"><div class="settings-label">整理布局</div>${radios('set-layout', LAYOUTS, settings.layout)}</div>
    <div class="settings-block"><div class="settings-label">整理模式</div>${radios('set-mode', MODES, settings.mode)}</div>
    <div class="settings-hint">Esc 关闭 · 排版模式下次整理时生效</div>
  </div>`;

  layer.addEventListener('pointerdown', e => { if (e.target === layer) closeSettings(); });
  layer.querySelector('#set-groups').addEventListener('change', e => {
    settings.showGroups = !!e.target.checked; applySettings(); persist();
  });
  layer.querySelector('#set-group-reps').addEventListener('change', e => {
    settings.showGroupReps = !!e.target.checked; applySettings(); persist();
  });
  for (const [name, key] of [['set-layout', 'layout'], ['set-mode', 'mode']]) {
    layer.querySelectorAll(`input[name="${name}"]`).forEach(r => r.addEventListener('change', () => {
      if (r.checked) { settings[key] = r.value; persist(); }
    }));
  }
  document.body.appendChild(layer);
  document.body.classList.add('settings-open');

  // 只在层打开时接管 Esc，并和画布键盘隔离
  window.addEventListener('keydown', function onEsc(e) {
    if (!layer) { window.removeEventListener('keydown', onEsc, true); return; }
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); closeSettings(); }
  }, true);
}

export function loadSettings() { load(); applySettings(); }
