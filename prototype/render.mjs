// 把 demo 场景按真实坐标渲染成 SVG，用于无浏览器环境预览
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const W = 1600, H = 1000;

const COLORS = { paper: "#20242f", blue: "#243a5e", green: "#1f4a3d", amber: "#5a4420", rose: "#54303a", violet: "#3a3158" };

function pic(title, a, b, sub) {
  const s = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + a + '"/><stop offset="1" stop-color="' + b + '"/></linearGradient></defs>' +
    '<rect width="640" height="420" fill="url(#g)"/>' +
    '<circle cx="520" cy="86" r="120" fill="#ffffff" opacity=".08"/>' +
    '<circle cx="96" cy="360" r="160" fill="#000000" opacity=".12"/>' +
    '<text x="40" y="70" font-family="Microsoft YaHei,sans-serif" font-size="30" font-weight="700" fill="#ffffff" opacity=".95">' + title + '</text>' +
    '<text x="40" y="112" font-family="Microsoft YaHei,sans-serif" font-size="16" fill="#ffffff" opacity=".7">' + sub + '</text>' +
    '<rect x="40" y="150" width="240" height="10" rx="5" fill="#ffffff" opacity=".35"/>' +
    '<rect x="40" y="172" width="180" height="10" rx="5" fill="#ffffff" opacity=".22"/>' +
    '</svg>';
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(s);
}

let seq = 1;
const nodes = [];
const edges = [];
function add(p) { const n = Object.assign({ id: "n" + (seq++), type: "text", x: 0, y: 0, w: 240, h: 120, text: "", img: null, color: null, z: seq }, p); nodes.push(n); return n; }

const i1 = add({ type: "image", x: 80, y: 120, w: 300, h: 210, img: pic("参考图 A", "#224a6b", "#58c7f0", "并排摆放 · 自由调宽"), text: "露营清单 · 参考图" });
const i2 = add({ type: "image", x: 420, y: 120, w: 300, h: 210, img: pic("参考图 B", "#3b2a5e", "#b48cf2", "同列对齐 · 不缩略"), text: "装备对照 · 参考图" });
const t1 = add({ type: "text", x: 80, y: 20, w: 300, h: 64, text: "周末露营 · 计划", color: "violet" });
const t2 = add({ type: "text", x: 760, y: 96, w: 240, h: 110, text: "帐篷 ×1\n气罐 ×2\n折叠椅 ×2", color: "blue" });
const t3 = add({ type: "text", x: 760, y: 230, w: 240, h: 100, text: "周五晚出发\n周六早上去山脊", color: "green" });
const note = add({ type: "text", x: 420, y: 380, w: 600, h: 96, text: "这个区域可以当作「拼图板」：图上并排、说明在右、便签在下，全部自己摆。", color: "amber" });
const g = add({ type: "group", x: 742, y: 78, w: 276, h: 288, text: "行程组", z: 0 });

edges.push({ from: t1.id, to: i1.id }, { from: t1.id, to: i2.id }, { from: t1.id, to: t2.id }, { from: t2.id, to: note.id });
[t2, t3].forEach(n => { n.z = 2; });

// view: 90% 缩放 + 居中
const pad = 60;
const minX = Math.min(...nodes.map(n => n.x)) - pad, minY = Math.min(...nodes.map(n => n.y)) - pad;
const maxX = Math.max(...nodes.map(n => n.x + n.w)) + pad, maxY = Math.max(...nodes.map(n => n.y + n.h)) + pad;
const k = Math.min((W - pad * 2) / (maxX - minX), (H - pad * 2) / (maxY - minY), 1.25);
const tx = (W - (maxX - minX) * k) / 2 - minX * k;
const ty = (H - (maxY - minY) * k) / 2 - minY * k;

const X = v => (v * k + tx).toFixed(1);
const Y = v => (v * k + ty).toFixed(1);
const S = v => (v * k).toFixed(1);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function wrap(text, maxW, fs) {
  const out = [];
  for (const para of String(text).split("\n")) {
    if (!para) { out.push(""); continue; }
    let cur = "";
    for (const ch of para) {
      if ((cur + ch).length * fs * 0.92 > maxW && cur) { out.push(cur); cur = ch; } else cur += ch;
    }
    if (cur) out.push(cur);
  }
  return out;
}

const parts = [];
// 背景网格
parts.push('<defs><pattern id="dots" width="26" height="26" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#2a3040"/></pattern></defs>');
parts.push('<rect width="' + W + '" height="' + H + '" fill="#12141a"/>');
parts.push('<rect width="' + W + '" height="' + H + '" fill="url(#dots)" opacity=".6"/>');

// 连线
for (const e of edges) {
  const a = nodes.find(n => n.id === e.from), b = nodes.find(n => n.id === e.to);
  if (!a || !b) continue;
  const ax = a.x + a.w / 2, ay = a.y + a.h / 2, bx = b.x + b.w / 2, by = b.y + b.h / 2, mx = (ax + bx) / 2;
  parts.push('<path d="M ' + X(ax) + ' ' + Y(ay) + ' C ' + X(mx) + ' ' + Y(ay) + ', ' + X(mx) + ' ' + Y(by) + ', ' + X(bx) + ' ' + Y(by) + '" fill="none" stroke="#4a5570" stroke-width="1.8"/>');
}

// 卡片
const sorted = nodes.slice().sort((a, b) => a.z - b.z);
for (const n of sorted) {
  const bg = n.color ? COLORS[n.color] : COLORS.paper;
  const x = X(n.x), y = Y(n.y), w = S(n.w), h = S(n.h);
  if (n.type === "group") {
    parts.push('<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="16" fill="#1a1f2b" stroke="#4a5672" stroke-width="1.6" stroke-dasharray="7 5"/>');
    parts.push('<text x="' + (n.x * k + tx + 12) + '" y="' + (n.y * k + ty + 20) + '" font-family="Microsoft YaHei" font-size="12" fill="#8f9ab3">⠿ ' + esc(n.text) + '</text>');
    continue;
  }
  parts.push('<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="14" fill="' + bg + '" stroke="#39415a" stroke-width="1"/>');
  if (n.type === "image") {
    parts.push('<clipPath id="c' + n.id + '"><rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="14"/></clipPath>');
    parts.push('<image x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" preserveAspectRatio="xMidYMid slice" clip-path="url(#c' + n.id + ')" href="' + n.img + '"/>');
    const gy = n.y + n.h - 46;
    parts.push('<rect x="' + x + '" y="' + Y(gy) + '" width="' + w + '" height="' + S(46) + '" fill="#080a0e" opacity=".7"/>');
    parts.push('<text x="' + (n.x * k + tx + 14) + '" y="' + (gy * k + ty + 28) + '" font-family="Microsoft YaHei" font-size="13" fill="#ffffff">' + esc(n.text) + '</text>');
    parts.push('<rect x="' + ((n.x + n.w - 82) * k + tx) + '" y="' + ((n.y + 8) * k + ty) + '" width="' + S(74) + '" height="' + S(20) + '" rx="10" fill="#0f1219" opacity=".75" stroke="#3a4356"/>');
    parts.push('<text x="' + ((n.x + n.w - 45) * k + tx) + '" y="' + ((n.y + 22) * k + ty) + '" text-anchor="middle" font-family="Consolas,monospace" font-size="10" fill="#b9c3d8">' + n.w + " × " + n.h + '</text>');
  } else {
    parts.push('<text x="' + (n.x * k + tx + 14) + '" y="' + (n.y * k + ty + 22) + '" font-family="Microsoft YaHei" font-size="10" fill="#68708a" letter-spacing="1">⠿ 空节点</text>');
    const lines = wrap(n.text, n.w - 28, 15);
    lines.forEach((ln, i) => {
      parts.push('<text x="' + (n.x * k + tx + 14) + '" y="' + ((n.y + 46 + i * 24) * k + ty) + '" font-family="Microsoft YaHei" font-size="' + S(15) + '" fill="#e8ecf4">' + esc(ln) + '</text>');
    });
  }
}

// 顶部提示条 / 底部状态栏
parts.push('<rect x="' + ((W - 560) / 2) + '" y="16" width="560" height="58" rx="12" fill="#1b2030" opacity=".96" stroke="#333b50"/>');
parts.push('<text x="' + ((W - 560) / 2 + 16) + '" y="40" font-family="Microsoft YaHei" font-size="12" font-weight="700" fill="#dbe4ff">操作提示</text>');
parts.push('<text x="' + ((W - 560) / 2 + 16) + '" y="60" font-family="Microsoft YaHei" font-size="11" fill="#aab4cc">拖空白平移 · 滚轮缩放 · 点选 / Shift 框选 · 拖卡片移动 · 右下角拖拽改大小</text>');

parts.push('<rect x="16" y="' + (H - 46) + '" width="360" height="32" rx="10" fill="#1a1e29" opacity=".95" stroke="#2c3344"/>');
parts.push('<text x="34" y="' + (H - 25) + '" font-family="Microsoft YaHei" font-size="12" fill="#9fb0d8">' + Math.round(k * 100) + '%   已选 2 个   载入示例 · 清空 · 导出 JSON</text>');

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' + parts.join("") + '</svg>';
fs.writeFileSync(path.join(HERE, "preview-demo.svg"), svg);
console.log("wrote preview-demo.svg", svg.length, "bytes, scale", k.toFixed(2));
