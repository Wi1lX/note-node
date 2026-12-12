/* Node 原型 · 自由画布 — 零依赖 */
(() => {
'use strict';

// ---------------- state ----------------
const state = {
  nodes: [],        // {id,type,x,y,w,h,text,img,color,group,z}
  edges: [],        // {id,from,to}
  sel: new Set(),
  view: {x:0,y:0,k:1},
  z: 1,
  mode: 'idle',     // idle | pan | drag | resize | marquee | connect
  connectFrom: null,
  undo: [], redo: [],
  seq: 1
};

const $ = s => document.querySelector(s);
const stage = $('#stage'), viewport = $('#viewport'), nodesEl = $('#nodes'), edgesEl = $('#edges');
const marquee = document.createElement('div'); marquee.id = 'marquee'; stage.appendChild(marquee);

// ---------------- helpers ----------------
const clamp = (v,a,b) => Math.min(b, Math.max(a,v));
const uid = () => 'n' + (state.seq++) + '_' + Math.random().toString(36).slice(2,7);
const deep = () => JSON.parse(JSON.stringify({nodes:state.nodes, edges:state.edges, z:state.z, seq:state.seq}));
function pushUndo(){ state.undo.push(deep()); if(state.undo.length>40) state.undo.shift(); state.redo.length=0; }
function applySnapshot(s){
  state.nodes = s.nodes; state.edges = s.edges; state.z = s.z; state.seq = s.seq;
  state.sel = new Set(Array.from(state.sel).filter(id => state.nodes.some(n=>n.id===id)));
  render(); syncUI();
}
function undo(){ if(!state.undo.length) return; state.redo.push(deep()); applySnapshot(state.undo.pop()); }
function redo(){ if(!state.redo.length) return; state.undo.push(deep()); applySnapshot(state.redo.pop()); }

const COLORS = { paper:null, blue:'#243a5e', green:'#1f4a3d', amber:'#5a4420', rose:'#54303a', violet:'#3a3158' };
const NODE_GAP = 48;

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
// ---------------- placeholder image ----------------
function svgPic(title, a, b, sub){
  const s = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="'+a+'"/><stop offset="1" stop-color="'+b+'"/></linearGradient></defs>' +
    '<rect width="640" height="420" fill="url(#g)"/>' +
    '<circle cx="520" cy="86" r="120" fill="#ffffff" opacity=".08"/>' +
    '<circle cx="96" cy="360" r="160" fill="#000000" opacity=".12"/>' +
    '<text x="40" y="70" font-family="Segoe UI,sans-serif" font-size="30" font-weight="700" fill="#ffffff" opacity=".95">'+title+'</text>' +
    '<text x="40" y="112" font-family="Segoe UI,sans-serif" font-size="16" fill="#ffffff" opacity=".7">'+sub+'</text>' +
    '<rect x="40" y="150" width="240" height="10" rx="5" fill="#ffffff" opacity=".35"/>' +
    '<rect x="40" y="172" width="180" height="10" rx="5" fill="#ffffff" opacity=".22"/>' +
    '</svg>';
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
}

// ---------------- node factory ----------------
function addNode(partial){
  const n = Object.assign({ id:uid(), type:'text', x:0, y:0, w:240, h:120, text:'', img:null, color:null, group:null, z:state.z++ }, partial);
  state.nodes.push(n); return n;
}
function centerPoint(){ return { x: (-state.view.x + stage.clientWidth/2)/state.view.k, y: (-state.view.y + stage.clientHeight/2)/state.view.k }; }
function addContentCard(extra){
  return addNode(Object.assign({ type:'content', w:360, h:300, md:'', img:null, imgH:null, imgFit:'contain', imgCap:null }, extra || {}));
}
function spawn(kind){
  if(kind==='content'){
    pushUndo(); const c = centerPoint();
    const mdDemo = '# 露营计划\n\n- 帐篷 ×1\n- **气罐** ×2\n\n正文可以混排行内代码。\n\n```bash\npnpm install\n```';
    const n = addContentCard({ x:c.x-190, y:c.y-160, md:mdDemo });
    state.sel = new Set([n.id]); render(); syncUI(); return;
  }
  pushUndo();
  const c = centerPoint();
  const jitter = () => (Math.random()-0.5)*120;
  let n;
  if(kind==='image') n = addNode({type:'image', w:320, h:210, x:c.x-160+jitter(), y:c.y-105+jitter(),
    img: svgPic('图片节点','#2b4d7a','#7c9cff','可自由调宽 · 拖角改大小')});
  else if(kind==='note') n = addNode({type:'text', w:220, h:150, x:c.x-110+jitter(), y:c.y-75+jitter(), text:'便签', color:'amber'});
  else n = addNode({type:'text', w:260, h:110, x:c.x-130+jitter(), y:c.y-55+jitter(), text:'双击编辑文字'});
  state.sel = new Set([n.id]); render(); syncUI();
}

// ---------------- render ----------------
let viewPending = false;
function scheduleView(){
  if(viewPending) return;
  viewPending = true;
  requestAnimationFrame(()=>{ viewPending = false; applyView(); syncUI(); });
}
function applyView(){
  viewport.style.transform = 'translate('+state.view.x+'px,'+state.view.y+'px) scale('+state.view.k+')';
  $('#zoomLabel').textContent = Math.round(state.view.k*100)+'%';
}
function render(){
  applyView();
  // edges
  const map = Object.fromEntries(state.nodes.map(n=>[n.id,n]));
  edgesEl.innerHTML = state.edges.map(e=>{
    const a = map[e.from], b = map[e.to]; if(!a||!b) return '';
    const ax = a.x+a.w/2, ay = a.y+a.h/2, bx = b.x+b.w/2, by = b.y+b.h/2;
    const mx = (ax+bx)/2;
    const d = 'M '+ax+' '+ay+' C '+mx+' '+ay+', '+mx+' '+by+', '+bx+' '+by;
    const on = state.sel.has(e.from)||state.sel.has(e.to);
    return '<path d="'+d+'" fill="none" stroke="'+(on?'#7c9cff':'#414b63')+'" stroke-width="'+(on?2.2:1.6)+'" stroke-linecap="round"/>';
  }).join('');

  // nodes
  nodesEl.innerHTML = state.nodes.slice().sort((a,b)=>a.z-b.z).map(n => cardHTML(n)).join('');
  nodesEl.querySelectorAll('.card').forEach(el => {
    const n = state.nodes.find(x=>x.id===el.dataset.id);
    el.style.left = n.x+'px'; el.style.top = n.y+'px';
    el.style.width = n.w+'px'; el.style.height = n.h+'px'; el.style.zIndex = n.z;
    el.addEventListener('pointerdown', onCardDown, {passive:false});
    el.addEventListener('dblclick', () => enterEdit(n.id));
    const irz = el.querySelector('.imgresize');
    if(irz){ irz.addEventListener('pointerdown', onImgResizeDown, {passive:false}); }
    const rz = el.querySelector('.resize');
    if(rz){ rz.addEventListener('pointerdown', onResizeDown, {passive:false}); rz.addEventListener('dblclick', ev=>ev.stopPropagation()); }
  });
}

function cardHTML(n){
  const style = n.color ? 'background:'+(COLORS[n.color]||n.color)+';' : '';
  const sel = state.sel.has(n.id) ? ' sel' : '';
  if(n.type==='image'){
    return '<div class="card imgcard'+sel+'" data-id="'+n.id+'" style="'+style+'">'+
      '<div class="imgwrap">'+(n.img?'<img src="'+n.img+'" alt=""/>':'')+'</div>'+
      (n.text?'<div class="imgcap">'+esc(n.text)+'</div>':'')+
      '<span class="badge">'+Math.round(n.w)+' × '+Math.round(n.h)+'</span>'+
      '<div class="resize"></div></div>';
  }
  if(n.type==='content'){
    const mdSrc = n.md || '';
    const intact = contentIntact(mdSrc);
    const imgH = n.imgH == null ? null : n.imgH;
    const imgStyle = 'style="' + (imgH != null ? 'height:' + imgH + 'px;' : '') + 'object-fit:' + (n.imgFit || 'contain') + '"';
    const cap = n.imgCap ? '<div class="imgcap">' + esc(n.imgCap) + '</div>' : '';
    return '<div class="card contentcard' + sel + (n.align === 'center' ? ' centered' : '') + '" data-id="' + n.id + '" style="' + style + '">' +
      '<div class="cardhead"><span class="grip">⠿</span><span class="kindtag">图文</span>' +
        (n.img ? '<span class="imgtoggle">' + (imgH == null ? '图自适应' : '图 ' + imgH + 'px') + '</span>' : '') +
        '<span class="mdcount" title="内容完整性核验">' + (intact ? '✓ ' : '⚠ ') + stripMd(mdSrc).length + ' 字</span></div>' +
      (n.img ? '<div class="imgbox"><img ' + imgStyle + ' src="' + n.img + '" alt=""/>' + cap + '<div class="imgresize"></div></div>' : '') +
      '<div class="cardbody mdscroll"><div class="mdbody">' + (mdSrc ? md2html(mdSrc) : '<span class="mdempty">双击写内容（支持 Markdown）</span>') + '</div></div>' +
      '<div class="resize"></div></div>';
  }
  if(n.type==='group'){
    return '<div class="card group'+sel+'" data-id="'+n.id+'" style="'+style+'">'+
      '<div class="cardhead"><span class="grip">⠿</span>组 · 拖动整体移动</div>'+
      '<div class="cardbody">'+esc(n.text||'')+'</div><div class="resize"></div></div>';
  }
  return '<div class="card'+sel+(n.align==='center'?' centered':'')+'" data-id="'+n.id+'" style="'+style+'">'+
    '<div class="cardhead"><span class="grip">⠿</span>'+(n.text?'':'空节点')+'</div>'+
    '<div class="cardbody">'+esc(n.text||'')+'</div>'+
    '<div class="resize"></div></div>';
}
function esc(t){ return String(t||'').replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }

// ---------------- editing ----------------
function enterEdit(id){
  const node0 = state.nodes.find(x=>x.id===id);
  if(node0 && node0.type==='content'){
    const wrap = nodesEl.querySelector('.card[data-id="'+id+'"] .cardbody'); if(!wrap) return;
    const before = node0.md;
    wrap.innerHTML = '<textarea class="mdedit"></textarea>';
    const ta = wrap.querySelector('textarea');
    ta.value = node0.md; ta.focus();
    let closed = false;
    const done = () => { if(closed) return; closed = true; const v = ta.value; if(v !== before){ pushUndo(); node0.md = v; } render(); syncUI(); };
    ta.addEventListener('blur', done);
    ta.addEventListener('keydown', e => {
      e.stopPropagation();
      if(e.key==='Escape') ta.blur();
      if(e.key==='Enter' && (e.ctrlKey||e.metaKey)){ e.preventDefault(); ta.blur(); }
    });
    return;
  }
  const n = state.nodes.find(x=>x.id===id); if(!n) return;
  if(n.type==='image') return;
  const el = nodesEl.querySelector('.card[data-id="'+id+'"] .cardbody'); if(!el) return;
  el.innerHTML = '<textarea data-edit="'+id+'"></textarea>';
  const ta = el.querySelector('textarea');
  ta.value = n.text; ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  const grow = () => { ta.style.height='auto'; ta.style.height = ta.scrollHeight+'px'; };
  grow(); ta.addEventListener('input', grow);
  const done = () => {
    const v = ta.value; pushUndo();
    const node = state.nodes.find(x=>x.id===id); if(node) node.text = v;
    render(); syncUI();
  };
  ta.addEventListener('blur', done);
  ta.addEventListener('keydown', e => {
    e.stopPropagation();
    if(e.key==='Escape'){ ta.blur(); }
    if(e.key==='Enter' && (e.metaKey||e.ctrlKey)){ e.preventDefault(); ta.blur(); }
  });
}

// ---------------- pointer machinery ----------------
let drag = null;
let spaceDown = false;   // 按住空格 = 抓手模式，任何位置都能拖画布
function toScene(clientX, clientY){
  const r = stage.getBoundingClientRect();
  return { x: (clientX - r.left - state.view.x)/state.view.k, y: (clientY - r.top - state.view.y)/state.view.k };
}
function setSel(id, additive){
  if(additive){ if(state.sel.has(id)) state.sel.delete(id); else state.sel.add(id); }
  else { state.sel = new Set([id]); }
  render(); syncUI();
}
function onCardDown(ev){
  const el = ev.currentTarget; const id = el.dataset.id;
  if(ev.button===1 || spaceDown){ startPan(ev, true); return; }
  ev.stopPropagation();
  const additive = ev.shiftKey || ev.ctrlKey || ev.metaKey;
  if(!state.sel.has(id)) setSel(id, additive);
  else if(additive) setSel(id, true);
  if(state.mode==='connect'){
    finishConnect(id); return;
  }
  pushUndo();
  const start = toScene(ev.clientX, ev.clientY);
  const moving = state.nodes.filter(n=>state.sel.has(n.id)).map(n=>({n, sx:n.x, sy:n.y}));
  drag = { kind:'drag', start, moving, moved:false };
  ev.target.setPointerCapture?.(ev.pointerId);
  ev.preventDefault();
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp, {once:true});
}
function onImgResizeDown(ev){
  ev.stopPropagation(); ev.preventDefault();
  const card = ev.currentTarget.closest('.card'); const n = state.nodes.find(x=>x.id===card.dataset.id); if(!n) return;
  pushUndo();
  const box = card.querySelector('.imgbox');
  const startH = n.imgH != null ? n.imgH : (box ? box.clientHeight : 180);
  drag = { kind:'imgresize', n, y0: ev.clientY, h0: startH };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp, {once:true});
}
function onResizeDown(ev){
  ev.stopPropagation(); ev.preventDefault();
  const el = ev.currentTarget.closest('.card'); const id = el.dataset.id;
  const n = state.nodes.find(x=>x.id===id); if(!n) return;
  pushUndo();
  drag = { kind:'resize', n, sx:n.x, sy:n.y, sw:n.w, sh:n.h, mx:ev.clientX, my:ev.clientY };
  ev.target.setPointerCapture?.(ev.pointerId);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp, {once:true});
}
function onMove(ev){
  if(!drag) return;
  if(drag.kind==='drag'){
    const p = toScene(ev.clientX, ev.clientY);
    const dx = p.x - drag.start.x, dy = p.y - drag.start.y;
    if(Math.abs(dx)+Math.abs(dy) > 2) drag.moved = true;
    drag.moving.forEach(({n,sx,sy}) => { n.x = Math.round(sx+dx); n.y = Math.round(sy+dy); });
    paintPositions();
  } else if(drag.kind==='resize'){
    const k = state.view.k;
    const dw = (ev.clientX - drag.mx)/k, dh = (ev.clientY - drag.my)/k;
    drag.n.w = Math.round(clamp(drag.sw + dw, 120, 1400));
    drag.n.h = Math.round(clamp(drag.sh + dh, 80, 1200));
    const el = nodesEl.querySelector('.card[data-id="'+drag.n.id+'"]');
    if(el){ el.style.width = drag.n.w+'px'; el.style.height = drag.n.h+'px';
      const b = el.querySelector('.badge'); if(b) b.textContent = drag.n.w+' × '+drag.n.h; }
  } else if(drag.kind==='imgresize'){
    const k = state.view.k;
    drag.n.imgH = Math.round(clamp(drag.h0 + (ev.clientY - drag.y0)/k, 60, 900));
    const im = nodesEl.querySelector('.card[data-id="'+drag.n.id+'"] .imgbox img');
    if(im) im.style.height = drag.n.imgH + 'px';
  } else if(drag.kind==='pan'){
    state.view.x = drag.vx + (ev.clientX - drag.sx);
    state.view.y = drag.vy + (ev.clientY - drag.sy);
    scheduleView();
  } else if(drag.kind==='marquee'){
    paintMarquee(ev);
  }
}
function paintPositions(){
  drag.moving.forEach(({n}) => {
    const el = nodesEl.querySelector('.card[data-id="'+n.id+'"]');
    if(el){ el.style.left = n.x+'px'; el.style.top = n.y+'px'; }
  });
  // live edges
  const map = Object.fromEntries(state.nodes.map(n=>[n.id,n]));
  edgesEl.querySelectorAll('path').forEach((p,i)=>{ const e = state.edges[i]; });
  renderEdgesOnly();
}
function renderEdgesOnly(){
  const map = Object.fromEntries(state.nodes.map(n=>[n.id,n]));
  edgesEl.innerHTML = state.edges.map(e=>{
    const a = map[e.from], b = map[e.to]; if(!a||!b) return '';
    const ax=a.x+a.w/2, ay=a.y+a.h/2, bx=b.x+b.w/2, by=b.y+b.h/2, mx=(ax+bx)/2;
    return '<path d="M '+ax+' '+ay+' C '+mx+' '+ay+', '+mx+' '+by+', '+bx+' '+by+'" fill="none" stroke="#414b63" stroke-width="1.6"/>';
  }).join('');
}
function onUp(){
  window.removeEventListener('pointermove', onMove);
  const d = drag; drag = null;
  if(!d) return;
  if(d.kind==='marquee'){ marquee.style.display='none'; stage.classList.remove('marqueeing'); }
  if(d.kind==='drag' && !d.moved){ /* click only */ }
  render(); syncUI();
}

// ---------------- pan / zoom / marquee ----------------
function startPan(ev, fromCard){
  state.mode = 'pan'; stage.classList.add('panning');
  drag = { kind:'pan', sx:ev.clientX, sy:ev.clientY, vx:state.view.x, vy:state.view.y };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', ()=>{ state.mode='idle'; stage.classList.remove('panning'); drag=null; }, {once:true});
}
stage.addEventListener('pointerdown', ev => {
  if(spaceDown || ev.button===1){ startPan(ev); return; }
  if(ev.target.closest('.card') || ev.target.closest('.resize')) return;
  if(ev.button!==0) return;
  if(state.mode==='connect'){ cancelConnect(); return; }
  if(!ev.shiftKey && state.sel.size){
    state.sel.clear();
    nodesEl.querySelectorAll('.card').forEach(el => el.classList.remove('sel'));
    syncUI();
  }
  if(ev.shiftKey){
    // marquee
    drag = { kind:'marquee', x0:ev.clientX, y0:ev.clientY };
    marquee.style.display='block'; marquee.style.left=ev.clientX+'px'; marquee.style.top=ev.clientY+'px';
    marquee.style.width='0px'; marquee.style.height='0px';
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, {once:true});
    return;
  }
  startPan(ev);
});
function paintMarquee(ev){
  const r = stage.getBoundingClientRect();
  const x1 = Math.min(drag.x0, ev.clientX), y1 = Math.min(drag.y0, ev.clientY);
  const x2 = Math.max(drag.x0, ev.clientX), y2 = Math.max(drag.y0, ev.clientY);
  marquee.style.left = (x1-r.left)+'px'; marquee.style.top = (y1-r.top)+'px';
  marquee.style.width = (x2-x1)+'px'; marquee.style.height = (y2-y1)+'px';
  // hit test
  const a = toScene(x1,y1), b = toScene(x2,y2);
  state.sel = new Set(state.nodes.filter(n => n.x+n.w>a.x && n.x<b.x && n.y+n.h>a.y && n.y<b.y).map(n=>n.id));
  nodesEl.querySelectorAll('.card').forEach(el=>{
    el.classList.toggle('sel', state.sel.has(el.dataset.id));
  });
  syncUI();
}
stage.addEventListener('wheel', ev => {
  ev.preventDefault();
  const r = stage.getBoundingClientRect();
  const mx = ev.clientX - r.left, my = ev.clientY - r.top;
  const before = { x:(mx-state.view.x)/state.view.k, y:(my-state.view.y)/state.view.k };
  const k = clamp(state.view.k * (ev.deltaY<0?1.1:0.9), 0.2, 2.6);
  state.view.k = k;
  state.view.x = mx - before.x*k;
  state.view.y = my - before.y*k;
  applyView();
}, {passive:false});

// ---------------- connect ----------------
function startConnect(){
  if(state.sel.size!==1){ toast('先选中一个节点作为起点'); return; }
  state.mode = 'connect'; state.connectFrom = [...state.sel][0];
  stage.classList.add('connecting'); toast('连线模式：点击目标节点');
}
function finishConnect(toId){
  if(toId === state.connectFrom){ cancelConnect(); return; }
  pushUndo();
  state.edges.push({ id:uid(), from:state.connectFrom, to:toId });
  cancelConnect(); render(); syncUI();
}
function cancelConnect(){
  state.mode='idle'; state.connectFrom=null; stage.classList.remove('connecting');
}
stage.addEventListener('click', ev => {
  if(state.mode!=='connect') return;
  const card = ev.target.closest('.card');
  if(card) finishConnect(card.dataset.id); else cancelConnect();
});

// ---------------- toolbar actions ----------------
function withSel(fn){ if(state.sel.size<1){ toast('先选中节点'); return; } pushUndo(); fn(state.nodes.filter(n=>state.sel.has(n.id))); render(); syncUI(); }
const acts = {
  addText: ()=>spawn('text'),
  addContent: ()=>spawn('content'),
  addNote: ()=>spawn('note'),
  addImage: ()=>spawn('image'),
  connect: startConnect,
  undo, redo,
  alignLeft: ()=>withSel(ns=>{ const x=Math.min(...ns.map(n=>n.x)); ns.forEach(n=>n.x=x); }),
  alignRight: ()=>withSel(ns=>{ const x=Math.max(...ns.map(n=>n.x+n.w)); ns.forEach(n=>n.x=x-n.w); }),
  alignTop: ()=>withSel(ns=>{ const y=Math.min(...ns.map(n=>n.y)); ns.forEach(n=>n.y=y); }),
  alignBottom: ()=>withSel(ns=>{ const y=Math.max(...ns.map(n=>n.y+n.h)); ns.forEach(n=>n.y=y-n.h); }),
  centerH: ()=>withSel(ns=>{ if(ns.length<3) return; ns.sort((a,b)=>a.x-b.x); const l=ns[0], r=ns[ns.length-1]; const inner=ns.slice(1,-1); const a=l.x+l.w, b=r.x; const step=(b-a)/(inner.length+1); inner.forEach((n,i)=>n.x=a+step*(i+1)); }),
  centerV: ()=>withSel(ns=>{ if(ns.length<3) return; ns.sort((a,b)=>a.y-b.y); const t=ns[0], bt=ns[ns.length-1]; const inner=ns.slice(1,-1); const a=t.y+t.h, b=bt.y; const step=(b-a)/(inner.length+1); inner.forEach((n,i)=>n.y=a+step*(i+1)); }),
  sameSize: ()=>withSel(ns=>{ if(ns.length<2) return; const w=ns[0].w,h=ns[0].h; ns.forEach(n=>{n.w=w;n.h=h;}); }),
  group: makeGroup,
  delete: deleteSel
};
function makeGroup(){
  if(state.sel.size<2){ toast('至少选中两个节点'); return; }
  pushUndo();
  const ns = state.nodes.filter(n=>state.sel.has(n.id));
  const pad = 18;
  const x = Math.min(...ns.map(n=>n.x))-pad, y = Math.min(...ns.map(n=>n.y))-pad;
  const w = Math.max(...ns.map(n=>n.x+n.w))+pad-x, h = Math.max(...ns.map(n=>n.y+n.h))+pad-y;
  const g = addNode({ type:'group', x,y,w,h, text:'组（拖动整体移动）', z: Math.min(...ns.map(n=>n.z))-1 });
  ns.forEach(n=>{ n.group = g.id; n.z = Math.max(n.z, g.z+1); });
  state.sel = new Set([g.id]); render(); syncUI();
}
function deleteSel(){
  if(!state.sel.size) return;
  pushUndo();
  const dead = new Set(state.sel);
  state.nodes = state.nodes.filter(n=>!dead.has(n.id));
  state.edges = state.edges.filter(e=>!dead.has(e.from) && !dead.has(e.to));
  state.sel.clear(); render(); syncUI();
}

// toolbar buttons
document.querySelectorAll('[data-act]').forEach(b=>b.addEventListener('click', e=>{ e.stopPropagation(); acts[b.dataset.act]?.(); }));
$('#zoomIn').onclick = ()=>zoomBy(1.15);
$('#zoomOut').onclick = ()=>zoomBy(0.87);
$('#zoomFit').onclick = fitView;
$('#demo').onclick = loadDemo;
$('#clear').onclick = ()=>{ if(confirm('清空当前画布？')){ pushUndo(); state.nodes=[]; state.edges=[]; state.sel.clear(); render(); syncUI(); } };
$('#exportBtn').onclick = ()=>exportJSON();
$('#hintClose').onclick = ()=>$('#hint').classList.add('hidden');

function zoomBy(f){
  const r = stage.getBoundingClientRect();
  const mx = r.width/2, my = r.height/2;
  const before = { x:(mx-state.view.x)/state.view.k, y:(my-state.view.y)/state.view.k };
  state.view.k = clamp(state.view.k*f, 0.2, 2.6);
  state.view.x = mx - before.x*state.view.k;
  state.view.y = my - before.y*state.view.k;
  applyView();
}
function fitView(){
  if(!state.nodes.length){ state.view={x:0,y:0,k:1}; applyView(); return; }
  const minX=Math.min(...state.nodes.map(n=>n.x)), minY=Math.min(...state.nodes.map(n=>n.y));
  const maxX=Math.max(...state.nodes.map(n=>n.x+n.w)), maxY=Math.max(...state.nodes.map(n=>n.y+n.h));
  const pad=90, w=maxX-minX, h=maxY-minY;
  const k = clamp(Math.min((stage.clientWidth-pad*2)/w, (stage.clientHeight-pad*2)/h), 0.2, 1.6);
  state.view.k = k;
  state.view.x = (stage.clientWidth - w*k)/2 - minX*k;
  state.view.y = (stage.clientHeight - h*k)/2 - minY*k;
  applyView();
}

// ---------------- demo scene ----------------
function loadDemo(){
  pushUndo();
  state.nodes = []; state.edges = []; state.sel.clear(); state.z = 1;
  // 双图并排 —— 正是幕布做不到的场景
  const i1 = addNode({type:'image', x:80, y:120, w:300, h:210, img:svgPic('参考图 A','#224a6b','#58c7f0','并排摆放 · 自由调宽'), text:'露营清单 · 参考图'});
  const i2 = addNode({type:'image', x:420, y:120, w:300, h:210, img:svgPic('参考图 B','#3b2a5e','#b48cf2','同列对齐 · 不缩略'), text:'装备对照 · 参考图'});
  const t1 = addNode({type:'text', x:80, y:20, w:300, h:64, text:'周末露营 · 计划', color:'violet'});
  const t2 = addNode({type:'text', x:760, y:96, w:240, h:110, text:'帐篷 ×1\n气罐 ×2\n折叠椅 ×2', color:'blue'});
  const t3 = addNode({type:'text', x:760, y:230, w:240, h:100, text:'周五晚出发\n周六早上去山脊', color:'green'});
  const note = addNode({type:'text', x:420, y:380, w:600, h:100, text:'这个区域可以当作「拼图板」：图上并排、说明在右、便签在下，全部自己摆。', color:'amber'});
  const g = addNode({type:'group', x:760-18, y:96-18, w:240+36, h:(230+100)-96+36, text:'行程组'});
  state.edges = [
    {id:uid(), from:t1.id, to:i1.id},
    {id:uid(), from:t1.id, to:i2.id},
    {id:uid(), from:t1.id, to:t2.id},
    {id:uid(), from:t2.id, to:note.id}
  ];
  [t2,t3].forEach(n=>{ n.group = g.id; n.z = g.z+1; });
  state.sel = new Set([i1.id,i2.id]);
  fitView(); render(); syncUI();
}

// ---------------- export ----------------
function exportJSON(){
  const data = { version:1, view:state.view, nodes:state.nodes, edges:state.edges };
  const blob = new Blob([JSON.stringify(data,null,2)], {type:'application/json'});
  const a = document.createElement('a'); a.href=URL.createObjectURL(blob); a.download='node-scene.json'; a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href), 1500);
}

// ---------------- ui sync ----------------
function syncUI(){
  const n = state.sel.size;
  $('#selLabel').textContent = n ? ('已选 '+n+' 个') : '未选中';
  const fb = $('#toolbar');
  fb.classList.toggle('show', n>=1);
}
function toast(msg){
  let t = document.getElementById('toast');
  if(!t){ t=document.createElement('div'); t.id='toast'; Object.assign(t.style,{position:'fixed',left:'50%',bottom:'100px',transform:'translateX(-50%)',background:'#232a3acc',border:'1px solid #3a4360',color:'#dbe4ff',padding:'8px 14px',borderRadius:'9px',fontSize:'12px',zIndex:99,pointerEvents:'none',transition:'opacity .2s'}); document.body.appendChild(t); }
  t.textContent = msg; t.style.opacity='1';
  clearTimeout(t._h); t._h = setTimeout(()=>{ t.style.opacity='0'; }, 1600);
}

// ---------------- keys ----------------
window.addEventListener('keydown', e=>{
  if(e.target.tagName==='TEXTAREA'||e.target.tagName==='INPUT') return;
  const mod = e.ctrlKey||e.metaKey;
  if(mod && e.key.toLowerCase()==='z'){ e.preventDefault(); e.shiftKey?redo():undo(); return; }
  if(mod && e.key.toLowerCase()==='d'){ e.preventDefault(); duplicateSel(); return; }
  if(e.key==='Delete'||e.key==='Backspace'){ e.preventDefault(); deleteSel(); return; }
  if(e.key==='Escape'){ state.sel.clear(); cancelConnect(); render(); syncUI(); return; }
  if(e.key.toLowerCase()==='t'){ acts.addText(); }
  if(e.key.toLowerCase()==='c'){ acts.addContent(); }
  if(e.key.toLowerCase()==='n'){ acts.addNote(); }
  if(e.key.toLowerCase()==='i'){ acts.addImage(); }
  if(e.key.toLowerCase()==='g'){ makeGroup(); }
  if(e.key.toLowerCase()==='l'){ startConnect(); }
  if(e.key.toLowerCase()==='f'){ fitView(); }
});
window.addEventListener('keydown', e => {
  if(e.code==='Space' && !e.repeat && e.target.tagName!=='TEXTAREA' && e.target.tagName!=='INPUT'){
    spaceDown = true; stage.classList.add('grabbing'); e.preventDefault();
  }
});
window.addEventListener('keyup', e => {
  if(e.code==='Space'){ spaceDown = false; stage.classList.remove('grabbing'); }
});
function duplicateSel(){
  if(!state.sel.size) return; pushUndo();
  const copies = state.nodes.filter(n=>state.sel.has(n.id)).map(n=>{
    const c = JSON.parse(JSON.stringify(n)); c.id = uid(); c.x+=30; c.y+=30; c.z=state.z++; return c;
  });
  state.nodes.push(...copies); state.sel = new Set(copies.map(c=>c.id)); render(); syncUI();
}

// ---------------- boot ----------------
loadDemo();
setTimeout(()=>{ if(!localStorage.getItem('node-hint')){ localStorage.setItem('node-hint','1'); } }, 10);
})();