import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const meta = JSON.parse(fs.readFileSync(path.join(HERE, "preview-meta.json"), "utf8"));
const png = fs.readFileSync(path.join(HERE, "preview-demo.png")).toString("base64");
const { k, tx, ty, w, h } = meta;
const X = v => (v * k + tx).toFixed(1);
const Y = v => (v * k + ty).toFixed(1);
const S = v => (v * k).toFixed(1);
const lay = [];
for (const g of meta.groups) {
  lay.push('<rect x="' + X(g.x) + '" y="' + Y(g.y) + '" width="' + S(g.w) + '" height="' + S(g.h) + '" rx="' + S(16) + '" fill="none" stroke="#5f6f96" stroke-width="2" stroke-dasharray="8 6" opacity=".85"/>');
  const lx = X(g.x) + 10, ly = Y(g.y) - 10;
  lay.push('<rect x="' + lx + '" y="' + (ly - 9) + '" width="' + (8 * g.text.length + 18) + '" height="20" rx="10" fill="#1a1f2b" stroke="#5f6f96"/>');
  lay.push('<text x="' + (lx + 9) + '" y="' + (ly + 5) + '" font-family="Microsoft YaHei" font-size="11" fill="#9aa8c6">' + g.text + '</text>');
}
const svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' +
  '<image x="0" y="0" width="' + w + '" height="' + h + '" xlink:href="data:image/png;base64,' + png + '"/>' + lay.join("") + '</svg>';
fs.writeFileSync(path.join(HERE, "preview-final.svg"), svg);
console.log("wrote preview-final.svg", svg.length);
