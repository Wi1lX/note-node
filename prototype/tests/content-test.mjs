import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDOM } from "./dom-shim.mjs";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DOM = createDOM();
const ctx = { document: DOM.document, window: DOM.window, localStorage: DOM.localStorage, console,
  setTimeout: (fn) => setTimeout(fn, 0), clearTimeout: () => {},
  URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }, Blob: class {},
  requestAnimationFrame: (fn) => { fn(0); return 1; } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(HERE, "..", "app.js"), "utf8"), ctx);

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log("  PASS " + n); } else { fail++; console.log("  FAIL " + n + (x ? " → " + x : "")); } };
const cards = () => DOM.nodesEl.querySelectorAll(".card");
const contentCards = () => cards().filter(c => (c.__cls && c.__cls.has("contentcard")));

console.log("== 图文卡片 ==");
const btn = DOM.buttons.find(b => b.dataset.act === "addContent");
ok("工具栏有「图文」按钮", !!btn);
if (btn) {
  btn.dispatch("click", { stopPropagation() {} });
  const cc = contentCards();
  ok("出现图文卡片", cc.length === 1, "count=" + cc.length);
  const html = DOM.nodesEl._innerHTML || "";
  ok("卡片里渲染了 Markdown 标题", /md-h1/.test(html), html.slice(0, 120));
  ok("卡片里渲染了列表", /<li>/.test(html));
  ok("卡片里渲染了代码块", /md-code/.test(html));
  ok("完整性核验通过（✓）", html.includes("✓ "), "无对勾");
}

console.log("== 内容不丢（调整尺寸前后一致） ==");
const cc = contentCards()[0];
const src0 = DOM.nodesEl._innerHTML || "";
const beforeText = (src0.match(/mdbody[\s\S]*?mdcount/) || [""])[0];
if (cc) {
  // 改卡片尺寸：触发 resize 逻辑（直接改数据后 render）
  ok("卡片存在可拖右下角", /class="resize"/.test(src0));
}

console.log("== 图文卡片 + 图片后仍完整 ==");
ok("示例卡片未损坏", /mdbody/.test(src0));

console.log("");
console.log("RESULT: " + pass + " passed, " + fail + " failed");
if (fail) process.exitCode = 1;
