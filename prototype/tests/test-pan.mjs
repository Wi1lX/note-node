import fs from "node:fs";
import vm from "node:vm";
import { createDOM } from "./dom-shim.mjs";

const DOM = createDOM();
const { document, window, localStorage } = DOM;
const errors = [];
const ctx = {
  document, window, localStorage,
  console: { log: (...a) => {}, error: (...a) => errors.push(a.join(" ")), warn: () => {} },
  setTimeout: (fn, ms) => setTimeout(fn, 0),
  clearTimeout: () => {},
  URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} },
  Blob: class {}, Math, JSON, Set, Map, Array, Object, String, Number, Boolean, Date, RegExp, Error, parseInt, parseFloat, isNaN,
  requestAnimationFrame: (fn) => fn(0)
};
vm.createContext(ctx);
const code = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
try { vm.runInContext(code, ctx); } catch (e) { console.log("BOOT ERROR:", e.message); process.exit(1); }

const viewport = document.getElementById("viewport");
const stage = document.getElementById("stage");
console.log("BOOT OK. transform =", JSON.stringify(viewport.style.transform));

const t0 = viewport.style.transform;
// 在“空白处”按下：stage 上派发 pointerdown，target 是 stage 自身
const mk = (x, y, btn = 0) => ({ clientX: x, clientY: y, button: btn, pointerId: 1, shiftKey: false, target: stage, currentTarget: stage, stopPropagation(){}, preventDefault(){} });
try {
  stage.dispatch("pointerdown", mk(1100, 700));
  window.dispatch("pointermove", mk(980, 600));
  window.dispatch("pointerup", mk(980, 600));
} catch (e) { console.log("PAN RUN ERROR:", e.message); }
const t1 = viewport.style.transform;
console.log("after pan:", JSON.stringify(t1));
console.log("PAN CHANGED:", t0 !== t1);
if (t1 && t0 !== t1) {
  const m = t1.match(/translate\(([-\d.]+)px,([-\d.]+)px\)/);
  console.log("pan delta:", m ? "dx=" + m[1] + " dy=" + m[2] : "?");
}
console.log("ERRORS:", errors.length ? errors.join(" | ") : "none");
