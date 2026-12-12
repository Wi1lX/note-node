// 最小 DOM 模拟器 + innerHTML 虚拟解析，让 app.js 在 Node 里真实运行
export function createDOM() {
  const nodesById = new Map();

  function classSet(el) {
    if (!el.__cls) el.__cls = new Set();
    return el.__cls;
  }
  function parseClasses(str) {
    return (str || "").trim().split(/\s+/).filter(Boolean);
  }

  function makeClassList(el) {
    return {
      add: (...c) => c.forEach(x => classSet(el).add(x)),
      remove: (...c) => c.forEach(x => classSet(el).delete(x)),
      toggle: (c, force) => {
        const on = force === undefined ? !classSet(el).has(c) : !!force;
        if (on) classSet(el).add(c); else classSet(el).delete(c);
        return on;
      },
      contains: (c) => classSet(el).has(c),
    };
  }

  function matchSimple(el, sel) {
    sel = sel.trim();
    if (!sel) return false;
    let m;
    // .class
    if (!/^[a-zA-Z#:\[]/.test(sel) || sel.startsWith(".")) {
      const cls = sel.split(".").filter(Boolean);
      if (cls.length && !cls.every(c => classSet(el).has(c))) return false;
      if (sel.startsWith(".")) return true;
    }
    if (sel.startsWith("#")) return el.id === sel.slice(1);
    // [data-id="x"]
    if ((m = sel.match(/^\[data-id="([^"]+)"\]$/))) return el.dataset.id === m[1];
    // tag.class
    if ((m = sel.match(/^([a-zA-Z0-9]+)((?:\.-?[_a-zA-Z0-9-]+)*)$/))) {
      if (el.tagName.toLowerCase() !== m[1].toLowerCase()) return false;
      const cls = parseClasses(m[2].replace(/\./g, " "));
      return cls.every(c => classSet(el).has(c));
    }
    return false;
  }

  function matches(el, selector) {
    return selector.split(",").map(s => s.trim()).filter(Boolean).some(part => {
      const bits = part.split(/\s+/).filter(Boolean);
      if (bits.length === 1) return matchSimple(el, bits[0]);
      // 后代选择器：只支持 a b
      if (!matchSimple(el, bits[bits.length - 1])) return false;
      let p = el.parent;
      for (let i = bits.length - 2; i >= 0; i--) {
        let found = false;
        while (p) { if (matchSimple(p, bits[i])) { found = true; p = p.parent; break; } p = p.parent; }
        if (!found) return false;
      }
      return true;
    });
  }

  function allDescendants(root, out = []) {
    for (const c of root.children) { out.push(c); allDescendants(c, out); }
    return out;
  }

  function makeEl(tag, opts = {}) {
    const el = {
      tagName: String(tag).toUpperCase(),
      id: opts.id || "",
      children: [],
      parent: null,
      style: {},
      dataset: opts.dataset || {},
      textContent: "",
      _innerHTML: "",
      value: "",
      clientWidth: 1200,
      clientHeight: 820,
      offsetWidth: 0,
      offsetHeight: 0,
      __listeners: new Map(),
      __cls: new Set(parseClasses(opts.className)),
      appendChild(c) { c.parent = this; this.children.push(c); return c; },
      removeChild(c) { this.children = this.children.filter(x => x !== c); c.parent = null; },
      insertBefore(c) { c.parent = this; this.children.unshift(c); return c; },
      getBoundingClientRect() { return { left: 0, top: 0, right: 1200, bottom: 820, width: 1200, height: 820 }; },
      setPointerCapture() {}, releasePointerCapture() {},
      focus() {}, blur() {}, click() {},
      addEventListener(type, fn, opt) {
        const arr = this.__listeners.get(type) || [];
        arr.push({ fn, once: !!(opt && opt.once) });
        this.__listeners.set(type, arr);
      },
      removeEventListener(type, fn) {
        this.__listeners.set(type, (this.__listeners.get(type) || []).filter(x => x.fn !== fn));
      },
      dispatch(type, ev) {
        ev = ev || {};
        ev.currentTarget = this;
        ev.target = ev.target || this;
        ev.stopPropagation = ev.stopPropagation || (() => {});
        ev.preventDefault = ev.preventDefault || (() => {});
        const arr = (this.__listeners.get(type) || []).slice();
        for (const l of arr) {
          l.fn.call(this, ev);
          if (l.once) this.__listeners.set(type, (this.__listeners.get(type) || []).filter(x => x !== l));
        }
      },
      querySelectorAll(sel) { return allDescendants(this).filter(e => matches(e, sel)); },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      closest(sel) { let p = this; while (p) { if (matches(p, sel)) return p; p = p.parent; } return null; },
      setAttribute(k, v) { this.dataset[k] = v; },
      getAttribute(k) { return this.dataset[k]; },
    };
    Object.defineProperty(el, "classList", { get() { return makeClassList(this); }, configurable: true });
    Object.defineProperty(el, "innerHTML", {
      get() { return this._innerHTML; },
      set(html) {
        this._innerHTML = String(html);
        this.children = [];
        // 解析卡片：<div class="card ..." data-id="x" style="..."> ... </div>
        const re = /<div class="card([^"]*)" data-id="([^"]*)" style="([^"]*)">/g;
        let m;
        while ((m = re.exec(this._innerHTML))) {
          const card = makeEl("div", { className: ("card" + m[1]).trim(), dataset: { id: m[2] } });
          // 从 HTML 片段的极简结构里补出常用子节点
          const rest = this._innerHTML.slice(m.index);
          const slice = rest.slice(0, rest.indexOf("</div></div>") > 0 ? rest.indexOf("</div></div>") + 12 : rest.length);
          const cardbody = makeEl("div", { className: "cardbody" });
          const resize = makeEl("div", { className: "resize" });
          const badge = makeEl("span", { className: "badge" });
          if (/cardbody/.test(slice)) card.appendChild(cardbody);
          if (/resize/.test(slice)) card.appendChild(resize);
          if (/badge/.test(slice)) card.appendChild(badge);
          if (m[3]) {
            for (const decl of m[3].split(";")) {
              const [k, v] = decl.split(":").map(s => s && s.trim());
              if (k && v) card.style[k] = v;
            }
          }
          this.appendChild(card);
          nodesById.set(m[2], card);
        }
        // 非卡片场景（marquee/toast 等）不解析
      },
      configurable: true,
    });
    if (opts.id) nodesById.set(opts.id, el);
    return el;
  }

  const win = {
    __listeners: new Map(),
    addEventListener(type, fn, opt) {
      const arr = this.__listeners.get(type) || [];
      arr.push({ fn, once: !!(opt && opt.once) });
      this.__listeners.set(type, arr);
    },
    removeEventListener(type, fn) {
      this.__listeners.set(type, (this.__listeners.get(type) || []).filter(x => x.fn !== fn));
    },
    dispatch(type, ev) {
      ev = ev || {};
      ev.stopPropagation = ev.stopPropagation || (() => {});
      ev.preventDefault = ev.preventDefault || (() => {});
      const arr = (this.__listeners.get(type) || []).slice();
      for (const l of arr) {
        l.fn(ev);
        if (l.once) this.__listeners.set(type, (this.__listeners.get(type) || []).filter(x => x !== l));
      }
    },
  };

  const stage = makeEl("main", { id: "stage" });
  const viewport = makeEl("div", { id: "viewport" });
  const nodesEl = makeEl("div", { id: "nodes" });
  const edgesEl = makeEl("svg", { id: "edges" });
  const toolbar = makeEl("div", { id: "toolbar" });
  const statusbar = makeEl("div", { id: "statusbar" });
  stage.appendChild(viewport); viewport.appendChild(edgesEl); viewport.appendChild(nodesEl);

  const map = { app: makeEl("div", { id: "app" }), rail: makeEl("div", { id: "rail" }), stage, viewport, edges: edgesEl, nodes: nodesEl,
    hint: makeEl("div", { id: "hint" }), hintClose: makeEl("button", { id: "hintClose" }), toolbar, statusbar,
    zoomLabel: makeEl("span", { id: "zoomLabel" }), zoomOut: makeEl("button", { id: "zoomOut" }), zoomIn: makeEl("button", { id: "zoomIn" }),
    zoomFit: makeEl("button", { id: "zoomFit" }), selLabel: makeEl("span", { id: "selLabel" }), demo: makeEl("button", { id: "demo" }),
    clear: makeEl("button", { id: "clear" }), exportBtn: makeEl("button", { id: "exportBtn" }), marquee: makeEl("div", { id: "marquee" }),
    toast: makeEl("div", { id: "toast" }) };
  map.nodes = nodesEl; map.edges = edgesEl;

  // 工具栏按钮
  const buttons = ["addText","addContent","addNote","addImage","addGroup","connect","undo","redo","alignLeft","alignRight","alignTop","centerH","centerV","sameSize","group","delete"]
    .map(a => { const b = makeEl("button", { className: "toolbtn" }); b.dataset.act = a; return b; });

  const document = {
    body: makeEl("body"),
    createElement: (t) => makeEl(t),
    getElementById: (id) => map[id] || null,
    querySelector(sel) {
      if (sel.startsWith("#")) return map[sel.slice(1)] || null;
      if (sel === "[data-act]") return buttons[0] || null;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === "[data-act]") return buttons;
      return allDescendants(document.body).filter(e => matches(e, sel));
    },
  };

  return { document, window: win, stage, viewport, nodesEl, edgesEl, map, buttons,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } };
}