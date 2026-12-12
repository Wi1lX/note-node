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
const { stage, viewport, map, buttons } = DOM;
const ev = (x, y, extra = {}) => ({ clientX: x, clientY: y, button: 0, pointerId: 1, shiftKey: false, target: stage, stopPropagation(){}, preventDefault(){}, ...extra });

buttons.find(b => b.dataset.act === "delete").dispatch("click", { stopPropagation(){} });
map.zoomIn.dispatch("click", {});
console.log("cards after delete:", DOM.nodesEl.querySelectorAll(".card").length, "sel:", map.selLabel.textContent);
const t2 = viewport.style.transform;
stage.dispatch("pointerdown", ev(900, 600));
console.log("cls after down:", JSON.stringify([...(stage.__cls||[])]));
DOM.window.dispatch("pointermove", ev(860, 560));
DOM.window.dispatch("pointerup", ev(860, 560));
console.log("t2 =", t2);
console.log("t3 =", viewport.style.transform);
console.log("changed:", t2 !== viewport.style.transform);
