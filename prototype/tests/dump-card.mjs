import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { createDOM } from "./dom-shim.mjs";
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const DOM = createDOM();
const ctx = { document: DOM.document, window: DOM.window, localStorage: DOM.localStorage, console,
  setTimeout: (fn) => setTimeout(fn, 0), clearTimeout: () => {},
  URL: { createObjectURL: () => "blob:x" }, Blob: class {}, requestAnimationFrame: (fn) => { fn(0); return 1; } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(HERE, "..", "app.js"), "utf8"), ctx);
const btn = DOM.buttons.find(b => b.dataset.act === "addContent");
btn.dispatch("click", {});
const html = DOM.nodesEl._innerHTML || "";
fs.writeFileSync(path.join(HERE, "..", "debug-card.html"), html);
console.log("LEN", html.length);
console.log("contains md-code:", html.includes("md-code"));
console.log("contains pnpm:", html.includes("pnpm install"));
console.log("TAIL:", html.slice(-500));
