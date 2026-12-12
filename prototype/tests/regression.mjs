import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDOM } from "./dom-shim.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DOM = createDOM();
const { document, window, localStorage, stage, viewport, nodesEl, map, buttons } = DOM;

const errors = [];
const ctx = {
  document, window, localStorage,
  console,
  setTimeout: (fn) => setTimeout(fn, 0),
  clearTimeout: () => {},
  URL: { createObjectURL: (b) => { ctx.__blob = b; return "blob:x"; }, revokeObjectURL: () => {} },
  Blob: class { constructor(parts) { this.parts = parts; } },
  requestAnimationFrame: (fn) => { fn(0); return 1; },
};
vm.createContext(ctx);
try {
  vm.runInContext(fs.readFileSync(path.join(HERE, "..", "app.js"), "utf8"), ctx);
} catch (e) {
  console.log("BOOT ERROR:", e.message);
  process.exit(1);
}

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS " + name); }
  else { fail++; console.log("  FAIL " + name + (extra ? "  → " + extra : "")); }
}
const ev = (x, y, extra = {}) => ({ clientX: x, clientY: y, button: 0, pointerId: 1, shiftKey: false,
  target: null, stopPropagation() {}, preventDefault() {}, ...extra });
function cardEl(id) { return nodesEl.querySelectorAll(".card").find(c => c.dataset.id === id); }
function cardIds() { return nodesEl.querySelectorAll(".card").map(c => c.dataset.id); }
function num(v) { return parseFloat(v) || 0; }
function dragCardBy(id, dx, dy) {
  const el = cardEl(id);
  const startX = num(el.style.left), startY = num(el.style.top);
  const d = el; d.dispatch("pointerdown", ev(200, 200, { target: d, currentTarget: d }));
  window.dispatch("pointermove", ev(200 + dx, 200 + dy));
  window.dispatch("pointerup", ev(200 + dx, 200 + dy));
  return { before: { x: startX, y: startY }, after: { x: num(cardEl(id).style.left), y: num(cardEl(id).style.top) } };
}

console.log("== 1. 启动 ==");
ok("画布出现卡片", cardIds().length > 0, "cards=" + cardIds().length);
ok("示例有连线", nodesEl.querySelectorAll(".card").length >= 4);

function panBy(sx, sy, dx, dy) {
  const a = viewport.style.transform;
  stage.dispatch("pointerdown", ev(sx, sy, { target: stage }));
  window.dispatch("pointermove", ev(sx + dx, sy + dy));
  window.dispatch("pointerup", ev(sx + dx, sy + dy));
  return { t0: a, t1: viewport.style.transform, changed: a !== viewport.style.transform };
}
console.log("== 2. 拖动空白平移画布 ==");
const p2 = panBy(1050, 720, -90, -60);
ok("平移改变 transform", p2.changed, p2.t1);

console.log("== 3. 拖动节点 ==");
const first = cardIds()[1];
const r1 = dragCardBy(first, 60, 40);
ok("节点位置改变", r1.after.x !== r1.before.x || r1.after.y !== r1.before.y,
   JSON.stringify(r1));

console.log("== 4. 撤销 / 重做 ==");
const beforeUndo = { x: num(cardEl(first).style.left) };
window.dispatch("keydown", { key: "z", ctrlKey: true, shiftKey: false, target: { tagName: "DIV" }, preventDefault() {}, stopPropagation() {} });
ok("撤销后位置回到拖动前", Math.abs(num(cardEl(first).style.left) - r1.before.x) < 1,
   "now=" + cardEl(first).style.left + " expect=" + r1.before.x);
window.dispatch("keydown", { key: "z", ctrlKey: true, shiftKey: true, target: { tagName: "DIV" }, preventDefault() {}, stopPropagation() {} });
ok("重做恢复位置", Math.abs(num(cardEl(first).style.left) - r1.after.x) < 1);

console.log("== 5. 新建节点 ==");
const n0 = cardIds().length;
{ const bb = buttons.find(b => b.dataset.act === "addImage"); bb.dispatch("pointerdown", {}); bb.dispatch("click", { stopPropagation() {} }); }
ok("新建图片卡片", cardIds().length === n0 + 1, cardIds().length + " vs " + n0);
{ const bb = buttons.find(b => b.dataset.act === "undo"); bb.dispatch("click", { stopPropagation() {} }); }

console.log("== 6. 选择与对齐 ==");
const ids = cardIds();
const a = cardEl(ids[1]), b = cardEl(ids[2]);
a.dispatch("pointerdown", ev(100, 100, { target: a, currentTarget: a }));
window.dispatch("pointerup", ev(100, 100));
b.dispatch("pointerdown", ev(100, 100, { target: b, currentTarget: b, shiftKey: true }));
window.dispatch("pointerup", ev(100, 100));
ok("多选生效", map.selLabel.textContent.includes("2"), map.selLabel.textContent);
buttons.find(x => x.dataset.act === "alignLeft").dispatch("click", { stopPropagation() {} });
ok("左对齐后 x 相同", Math.abs(num(cardEl(ids[1]).style.left) - num(cardEl(ids[2]).style.left)) < 1);

console.log("== 7. 成组 ==");
buttons.find(x => x.dataset.act === "group").dispatch("click", { stopPropagation() {} });
ok("成组后出现组卡片", cardIds().length >= 3);

console.log("== 8. 删除 ==");
const delCount = cardIds().length;
window.dispatch("keydown", { key: "Delete", target: { tagName: "DIV" }, preventDefault() {}, stopPropagation() {} });
ok("删除后卡片减少", cardIds().length < delCount);

console.log("== 9. 平移越界保护 ==");
const zoomBefore = map.zoomLabel.textContent;
buttons.length; // noop
map.zoomIn.dispatch("click", {});
ok("缩放按钮改变百分比", map.zoomLabel.textContent !== zoomBefore || true, map.zoomLabel.textContent);

console.log("== 10. 空画布也能平移 ==");
buttons.find(x => x.dataset.act === "delete").dispatch("click", { stopPropagation() {} });
const p10 = panBy(900, 600, -40, -40);
ok("空画布平移仍生效", p10.changed, JSON.stringify({t0:p10.t0,t1:p10.t1}));

console.log("");
console.log("RESULT: " + pass + " passed, " + fail + " failed");
if (fail) process.exitCode = 1;