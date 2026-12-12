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
const stage = DOM.stage, viewport = DOM.viewport;
const ev = (x, y) => ({ clientX: x, clientY: y, button: 0, pointerId: 1, shiftKey: false, target: stage, stopPropagation(){}, preventDefault(){} });

console.log("START transform:", viewport.style.transform);
// 先清空（选全部删除）
DOM.window.dispatch("keydown", { key: "a", ctrlKey: true, target: { tagName: "DIV" }, preventDefault(){}, stopPropagation(){} });
DOM.window.dispatch("keydown", { key: "Delete", target: { tagName: "DIV" }, preventDefault(){}, stopPropagation(){} });
console.log("after delete: stage cls=", JSON.stringify([...(stage.__cls||[])]), "cards=", DOM.nodesEl.querySelectorAll(".card").length);

stage.dispatch("pointerdown", ev(900, 600));
console.log("after pointerdown: stage cls=", JSON.stringify([...(stage.__cls||[])]), "transform=", viewport.style.transform);
DOM.window.dispatch("pointermove", ev(860, 560));
console.log("after move: transform=", viewport.style.transform);
DOM.window.dispatch("pointerup", ev(860, 560));
console.log("after up: transform=", viewport.style.transform);
