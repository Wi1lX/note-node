import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { createDOM } from "./dom-shim.mjs";
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const DOM = createDOM();
const ctx = { document: DOM.document, window: DOM.window, localStorage: DOM.localStorage, console,
  setTimeout: (fn) => setTimeout(fn, 0), clearTimeout: () => {}, URL: { createObjectURL: () => "blob:x" }, Blob: class {},
  requestAnimationFrame: (fn) => { fn(0); return 1; } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(HERE, "..", "app.js"), "utf8"), ctx);
const { stage, viewport, map, buttons, nodesEl } = DOM;
const ev = (x, y, extra = {}) => ({ clientX: x, clientY: y, button: 0, pointerId: 1, shiftKey: false, target: stage, stopPropagation(){}, preventDefault(){}, ...extra });
function pan(tag) {
  const t0 = viewport.style.transform;
  stage.dispatch("pointerdown", ev(900, 600));
  const cls = JSON.stringify([...(stage.__cls||[])]);
  DOM.window.dispatch("pointermove", ev(860, 560));
  DOM.window.dispatch("pointerup", ev(860, 560));
  const t1 = viewport.style.transform;
  console.log(tag, "cls=" + cls, "changed=" + (t0 !== t1), "|", t1);
}
pan("pan #1:");
const ids = nodesEl.querySelectorAll(".card").map(c => c.dataset.id);
const a = nodesEl.querySelectorAll(".card").find(c => c.dataset.id === ids[1]);
const b = nodesEl.querySelectorAll(".card").find(c => c.dataset.id === ids[2]);
a.dispatch("pointerdown", ev(100, 100, { target: a, currentTarget: a }));
DOM.window.dispatch("pointerup", ev(100, 100));
b.dispatch("pointerdown", ev(100, 100, { target: b, currentTarget: b, shiftKey: true }));
DOM.window.dispatch("pointerup", ev(100, 100));
console.log("sel:", map.selLabel.textContent, "| toolbar show:", map.toolbar ? map.toolbar.innerHTML : "?");
pan("pan #2 after select:");
buttons.find(x => x.dataset.act === "alignLeft").dispatch("click", { stopPropagation: () => {} });
pan("pan #3 after align:");
buttons.find(x => x.dataset.act === "group").dispatch("click", { stopPropagation: () => {} });
pan("pan #4 after group:");
DOM.window.dispatch("keydown", { key: "Delete", target: { tagName: "DIV" }, preventDefault(){}, stopPropagation(){} });
pan("pan #5 after delete:");
