// ---------------- Markdown 渲染（保内容） ----------------
const MD_BT = String.fromCharCode(96);
const MD_FENCE = new RegExp("^" + MD_BT + "{3}\\w*\\s*$");
function escH(s){ return String(s).replace(/[&<>"]/g, function(c){ return ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;"})[c]; }); }
function stripMd(src){
  const t = String(src == null ? "" : src);
  return t.split(/\r?\n/).map(function(l){
    return l.replace(/^\s*(#{1,4}|[-*+]|\d+\.)\s+/, "").replace(/^>\s?/, "").replace(MD_FENCE, "");
  }).join(" ").replace(/\*\*|__/g, "").replace(MD_BT, "").replace(/[\[\]]/g, "").replace(/\s+/g, " ").trim();
}
function mdInline(s){
  let t = escH(s);
  t = t.split(MD_BT).map(function(part, i){ return i % 2 === 1 ? "<code>" + part + "</code>" : part; }).join("");
  t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  return t;
}
function md2html(src){
  const lines = String(src == null ? "" : src).split(/\r?\n/);
  const out = [];
  let inCode = false, inList = false, inQuote = false;
  function closeList(){ if(inList){ out.push("</ul>"); inList = false; } }
  function closeQuote(){ if(inQuote){ out.push("</blockquote>"); inQuote = false; } }
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.replace(/\s+$/, "");
    const isFence = MD_FENCE.test(line);
    if (isFence) {
      if (inCode) { out.push("</code></pre>"); inCode = false; }
      else { closeList(); closeQuote(); out.push('<pre class="md-code"><code>'); inCode = true; }
      continue;
    }
    if (inCode) { out.push(escH(raw)); continue; }
    if (!line.trim()) { closeList(); closeQuote(); out.push('<div class="md-gap"></div>'); continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) { closeList(); closeQuote(); const lv = h[1].length; out.push("<h" + lv + ' class="md-h' + lv + '">' + mdInline(h[2]) + "</h" + lv + ">"); continue; }
    const q = /^>\s?(.*)$/.exec(line);
    if (q) { closeList(); if (!inQuote) { out.push("<blockquote>"); inQuote = true; } out.push(mdInline(q[1])); continue; }
    closeQuote();
    const li = /^\s*[-*+]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+\.\s+(.*)$/.exec(line);
    if (li || ol) { if (!inList) { out.push("<ul>"); inList = true; } out.push("<li>" + mdInline((li || ol)[1]) + "</li>"); continue; }
    closeList();
    out.push("<p>" + mdInline(line) + "</p>");
  }
  if (inCode) out.push("</code></pre>");
  closeList(); closeQuote();
  return out.join("");
}
function contentIntact(md){
  const fenceRe = new RegExp("^" + MD_BT + "{3}\\w*\\s*$");
  const html = md2html(md);
  const text = html.replace(/<[^>]+>/g, "").replace(/\s+/g, "");
  const srcText = String(md == null ? "" : md)
    .split(/\r?\n/)
    .filter(function(l){ return !fenceRe.test(l.trim()); })
    .map(function(l){ return l.replace(/^\s*(#{1,4}|[-*+]|\d+\.)\s+/, "").replace(/^>\s?/, ""); })
    .join(" ")
    .replace(/\*\*|__|\*|`|>/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    .replace(/\s+/g, "");
  return text === srcText;
}