import fs from "node:fs";
import vm from "node:vm";
const ctx = {}; vm.createContext(ctx);
vm.runInContext(fs.readFileSync("markdown.js","utf8") + "\n;globalThis.md2html=md2html;", ctx);
const BT = String.fromCharCode(96);
const demo = "# 露营计划\n\n- 帐篷 ×1\n- **气罐** ×2\n\n正文可以混排行内代码。\n\n" + BT+BT+BT + "bash\npnpm install\n" + BT+BT+BT;
console.log("DEMO:", JSON.stringify(demo));
console.log("HTML:", ctx.md2html(demo));
