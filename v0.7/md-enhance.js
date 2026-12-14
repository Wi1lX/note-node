// Markdown 渲染后的增强层：本地图片读取、数学公式（KaTeX）、Mermaid 图表。
// KaTeX / Mermaid 体积较大，只在正文真的用到时才按需加载 vendor 目录里的文件。
import { loadAsset, tauriCmd } from './io.js';

const scriptCache = new Map();
const styleCache = new Set();
let katexPromise = null;
let mermaidPromise = null;
let mermaidSeq = 0;

async function copyTextToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) { /* 回退到 execCommand */ }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  document.body.appendChild(ta);
  ta.focus();
  if (ta.select) ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) {}
  ta.remove();
  return ok;
}

function decorateCodeBlock(pre) {
  if (!pre || !pre.parentElement) return;
  if (pre.parentElement.classList && pre.parentElement.classList.contains('code-block')) return;
  const wrap = document.createElement('div');
  wrap.className = 'code-block';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'code-copy';
  btn.textContent = '复制';
  btn.title = '复制代码';
  btn.setAttribute('aria-label', '复制代码');
  btn.draggable = false;
  let resetTimer = null;
  btn.addEventListener('pointerdown', ev => ev.stopPropagation());
  btn.addEventListener('mousedown', ev => ev.stopPropagation());
  btn.addEventListener('click', async ev => {
    ev.preventDefault();
    ev.stopPropagation();
    const code = pre.querySelector('code') || pre;
    const ok = await copyTextToClipboard(code.textContent || '');
    clearTimeout(resetTimer);
    btn.textContent = ok ? '已复制' : '复制失败';
    btn.classList.toggle('copied', ok);
    resetTimer = setTimeout(() => {
      btn.textContent = '复制';
      btn.classList.remove('copied');
    }, 1200);
  });
  pre.parentElement.insertBefore(wrap, pre);
  wrap.appendChild(pre);
  wrap.appendChild(btn);
}

function enhanceCodeBlocks(body) {
  for (const pre of [...body.querySelectorAll('pre')]) {
    if (pre.querySelector('code.language-mermaid')) continue;
    decorateCodeBlock(pre);
  }
}

function loadScript(src) {
  if (scriptCache.has(src)) return scriptCache.get(src);
  const p = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('脚本加载失败：' + src));
    document.head.appendChild(s);
  });
  scriptCache.set(src, p);
  p.catch(() => scriptCache.delete(src));
  return p;
}

function loadStyle(href) {
  if (styleCache.has(href)) return;
  if ([...document.querySelectorAll('link[rel="stylesheet"]')].some(l => l.getAttribute('href') === href)) return;
  styleCache.add(href);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.appendChild(link);
}

function ensureKatex() {
  if (window.katex) return Promise.resolve(window.katex);
  if (!katexPromise) {
    loadStyle('./vendor/katex/katex.min.css');
    katexPromise = loadScript('./vendor/katex/katex.min.js')
      .then(() => {
        if (!window.katex) throw new Error('KaTeX 未初始化');
        return window.katex;
      })
      .catch(err => { katexPromise = null; throw err; });
  }
  return katexPromise;
}

function ensureMermaid() {
  if (window.mermaid) return Promise.resolve(window.mermaid);
  if (!mermaidPromise) {
    mermaidPromise = loadScript('./vendor/mermaid/mermaid.min.js')
      .then(() => {
        if (!window.mermaid) throw new Error('Mermaid 未初始化');
        window.mermaid.initialize({
          startOnLoad: false,
          theme: 'dark',
          securityLevel: 'strict',
          fontFamily: 'inherit',
        });
        return window.mermaid;
      })
      .catch(err => { mermaidPromise = null; throw err; });
  }
  return mermaidPromise;
}

function enhanceImages(body) {
  for (const img of body.querySelectorAll('img.md-img[data-asset]')) {
    const raw = img.getAttribute('data-asset') || '';
    const isAbs = /^(?:[a-zA-Z]:[\\/]|\\\\|\/)/.test(raw);
    const load = isAbs
      ? tauriCmd('load_image_path', { path: raw })
      : (() => {
          let path = raw.replace(/^\.\//, '');
          if (!/^(png|assets)\//.test(path)) path = 'png/' + path;
          return loadAsset(path).then(url => {
            if (!url || url === path) throw new Error('图片不存在：' + raw);
            return url;
          });
        })();
    load.then(url => {
      if (!img.isConnected) return;
      img.src = url;
    }).catch(() => {
      if (!img.isConnected) return;
      img.removeAttribute('data-asset');
      img.classList.add('md-img-error');
      img.alt = (img.alt || '图片') + '（未找到）';
    });
  }
}

function enhanceMath(body) {
  const els = [...body.querySelectorAll('[data-math]')];
  if (!els.length) return;
  ensureKatex().then(katex => {
    for (const el of els) {
      if (!el.isConnected) continue;
      const tex = el.getAttribute('data-math') || '';
      const display = el.classList.contains('math-block') || el.classList.contains('math-display');
      try {
        katex.render(tex, el, {
          displayMode: display,
          throwOnError: false,
          strict: 'ignore',
          output: 'html',
        });
        el.classList.add('math-done');
      } catch (err) {
        el.classList.add('math-error');
        el.textContent = tex;
        el.title = String(err && err.message || err);
      }
    }
  }).catch(() => {
    for (const el of els) {
      if (!el.isConnected) continue;
      el.classList.add('math-error');
      el.textContent = el.getAttribute('data-math') || '';
    }
  });
}

function enhanceMermaid(body) {
  const coders = [...body.querySelectorAll('pre > code.language-mermaid')];
  if (!coders.length) return;
  ensureMermaid().then(async mermaid => {
    for (const code of coders) {
      const pre = code.parentElement;
      if (!pre || !pre.isConnected) continue;
      const src = code.textContent || '';
      const host = document.createElement('div');
      host.className = 'mermaid-diagram';
      pre.replaceWith(host);
      try {
        const { svg } = await mermaid.render('md-mermaid-' + (++mermaidSeq), src);
        if (!host.isConnected) continue;
        host.innerHTML = svg;
        host.classList.add('mermaid-done');
      } catch (err) {
        if (!host.isConnected) continue;
        // 渲染失败时回退成源码代码块，不丢内容
        const preBack = document.createElement('pre');
        const codeBack = document.createElement('code');
        codeBack.textContent = src;
        preBack.appendChild(codeBack);
        preBack.classList.add('mermaid-error');
        preBack.title = String(err && err.message || err);
        host.replaceWith(preBack);
        decorateCodeBlock(preBack);
      }
    }
  }).catch(() => {
    // 脚本加载失败：保留原来的代码块
  });
}

/** 在 Markdown HTML 插入 DOM 后调用：异步补齐图片、公式、图表。 */
export function enhanceMarkdown(body) {
  if (!body) return;
  enhanceCodeBlocks(body);
  enhanceImages(body);
  enhanceMath(body);
  enhanceMermaid(body);
}
