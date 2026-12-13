// 设置页：一个覆盖层页面，配置存在 localStorage（换画布、重启都保留）。
//
// 目前两项：
//   1. 组框显示（原来绑在 G 上，挪进设置）
//   2. 整理布局：对齐列 / 紧凑
//
// 这个模块不依赖任何别的模块，只碰 DOM 和 localStorage。

const KEY = 'node:settings';

const DEFAULTS = { showGroups: false, layout: 'columns' };

export const settings = Object.assign({}, DEFAULTS);

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      if (saved && typeof saved === 'object') {
        if (typeof saved.showGroups === 'boolean') settings.showGroups = saved.showGroups;
        if (saved.layout === 'compact' || saved.layout === 'columns') settings.layout = saved.layout;
      }
    }
  } catch (e) { /* 坏数据就用默认值 */ }
}

function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (e) {}
}

export function applySettings() {
  document.body.classList.toggle('show-groups', !!settings.showGroups);
}

let layer = null;

export function isSettingsOpen() { return !!layer; }

export function closeSettings() {
  if (!layer) return;
  layer.remove();
  layer = null;
  document.body.classList.remove('settings-open');
}

export function openSettings() {
  if (layer) return;

  layer = document.createElement('div');
  layer.className = 'settings-layer';
  layer.innerHTML =
    '<div class="settings-panel">' +
      '<div class="settings-title">设置</div>' +

      '<label class="settings-row">' +
        '<input type="checkbox" id="set-groups"' + (settings.showGroups ? ' checked' : '') + '/>' +
        '<span>显示组框</span>' +
      '</label>' +

      '<div class="settings-block">' +
        '<div class="settings-label">整理布局</div>' +
        '<label class="settings-row">' +
          '<input type="radio" name="set-layout" value="columns"' +
            (settings.layout === 'columns' ? ' checked' : '') + '/>' +
          '<span>对齐列：同层同一个 x，整齐但宽节点会推远整层</span>' +
        '</label>' +
        '<label class="settings-row">' +
          '<input type="radio" name="set-layout" value="compact"' +
            (settings.layout === 'compact' ? ' checked' : '') + '/>' +
          '<span>紧凑：子节点紧跟父节点右侧，省横向空间</span>' +
        '</label>' +
      '</div>' +

      '<div class="settings-hint">Esc 关闭 · 下次按 R 整理时生效</div>' +
    '</div>';

  layer.addEventListener('pointerdown', function (e) {
    if (e.target === layer) closeSettings();
  });

  const groupsBox = layer.querySelector('#set-groups');
  groupsBox.addEventListener('change', function () {
    settings.showGroups = groupsBox.checked;
    applySettings(); persist();
  });

  layer.querySelectorAll('input[name="set-layout"]').forEach(function (radio) {
    radio.addEventListener('change', function () {
      if (radio.checked) { settings.layout = radio.value; persist(); }
    });
  });

  document.body.appendChild(layer);
  document.body.classList.add('settings-open');

  // 只在这个层打开时接管 Esc；和画布键盘互不干扰
  window.addEventListener('keydown', function onEsc(e) {
    if (!layer) {
      window.removeEventListener('keydown', onEsc, true);
      return;
    }
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      closeSettings();
    }
  }, true);
}

export function loadSettings() {
  load();
  applySettings();
}
