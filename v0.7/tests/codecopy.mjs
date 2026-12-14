// 代码块复制按钮测试：最小 DOM 验证 Markdown 增强层包装 <pre> 并执行复制。
let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  →  ' + JSON.stringify(extra) : '')); }
}

function makeEl(tag) {
  const el = {
    tagName: String(tag).toUpperCase(), children: [], parentElement: null, style: {}, _attrs: {}, _cls: new Set(),
    listeners: new Map(), textContent: '', draggable: true,
    setAttribute(k, v) { el._attrs[k] = v; },
    getAttribute(k) { return k in el._attrs ? el._attrs[k] : null; },
    addEventListener(type, fn) {
      const arr = el.listeners.get(type) || [];
      arr.push(fn);
      el.listeners.set(type, arr);
    },
    appendChild(c) {
      if (c.parentElement) c.parentElement.children = c.parentElement.children.filter(x => x !== c);
      c.parentElement = el;
      el.children.push(c);
      return c;
    },
    insertBefore(node, ref) {
      node.parentElement = el;
      const i = el.children.indexOf(ref);
      if (i < 0) el.children.push(node);
      else el.children.splice(i, 0, node);
      return node;
    },
    querySelector(sel) {
      if (sel === 'code') return el.children.find(c => c.tagName === 'CODE') || null;
      if (sel === 'code.language-mermaid') {
        const c = el.querySelector('code');
        return c && c._cls.has('language-mermaid') ? c : null;
      }
      return null;
    },
  };
  el.classList = {
    add: c => el._cls.add(c), remove: c => el._cls.delete(c), contains: c => el._cls.has(c),
    toggle: (c, force) => { const on = force === undefined ? !el._cls.has(c) : !!force; if (on) el._cls.add(c); else el._cls.delete(c); return on; },
  };
  Object.defineProperty(el, 'className', {
    get() { return [...el._cls].join(' '); },
    set(v) { el._cls = new Set(String(v).split(/\s+/).filter(Boolean)); },
  });
  return el;
}

const pre = makeEl('pre');
const code = makeEl('code');
code.textContent = 'const a = 1 < 2;';
pre.appendChild(code);
const body = makeEl('body');
body.appendChild(pre);
body.querySelectorAll = sel => {
  if (sel === 'pre') return [pre];
  return [];
};

let copied = null;
globalThis.window = {};
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
Object.defineProperty(globalThis, 'navigator', {
  value: { clipboard: { writeText: async t => { copied = t; } } },
  configurable: true,
});
globalThis.document = { body, createElement: tag => makeEl(tag), execCommand: () => false };

const { enhanceMarkdown } = await import('../md-enhance.js');

console.log('\n[1] 包装代码块与复制');
enhanceMarkdown(body);
const wrap = pre.parentElement;
ok(wrap && wrap !== body && wrap.classList.contains('code-block'), '普通代码块被包进 .code-block');
const btn = wrap && wrap.children.find(c => c.classList.contains('code-copy'));
ok(!!btn && btn.textContent === '复制', '代码块生成复制按钮');
const before = body.children.length;
enhanceMarkdown(body);
ok(body.children.length === before && pre.parentElement === wrap, '重复增强不会重复包装/重复加按钮');
await btn.listeners.get('click')[0]({ preventDefault() {}, stopPropagation() {} });
ok(copied === 'const a = 1 < 2;', '点击按钮复制代码原文', copied);
ok(btn.textContent === '已复制', '复制成功后按钮显示已复制');

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败\n');
process.exit(fail ? 1 : 0);
