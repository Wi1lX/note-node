// 存储 + 提示。Tauri 走 NodeNotesData/canvases/<画布目录>/，浏览器退到 localStorage。
// Tauri 布局（v0.7+）：
//   canvas.json      结构：位置/连线/分组/视图/元数据；单行文字节点内联 text，长文档只存 file 引用
//   outline.md       自动生成的大纲（整棵树；长文档/图片用链接，标题=正文第一行）
//   md/<标题>.md     只有多行（长）文字节点才单独存文件
//   png/<标题>.ext   图片（标题即文件名）
import { cards, links, groups, view, state } from './state.js';

export const IS_TAURI = !!window.__TAURI__;
const CANVAS = 'node:canvas:';
const INDEX = 'node:canvas:index';
let saveTimer = null;
let toastTimer = null;
let saving = Promise.resolve();

export function tauriCmd(cmd, args) {
  return IS_TAURI ? window.__TAURI__.core.invoke(cmd, args || {}) : Promise.resolve(null);
}

export function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.style.cssText = 'position:fixed;left:50%;bottom:64px;transform:translateX(-50%);background:#242c3df0;border:1px solid #3a4560;color:#dfe6f5;padding:8px 14px;border-radius:9px;font-size:13px;z-index:99;pointer-events:none;transition:opacity .2s';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.opacity = '1';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.opacity = '0'; }, 1600);
}

export const newCanvasId = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export function serialize() {
  return JSON.stringify({
    version: 1, id: state.currentCanvas, name: state.currentName, rootId: state.ROOT_ID,
    view: { x: view.x, y: view.y, k: view.k },
    cards: cards.map(c => {
      const base = { id: c.id, type: c.type, x: c.x, y: c.y, w: c.w > 4 ? Math.round(c.w) : 220,
        wManual: !!c.wManual, collapsed: !!c.collapsed };
      if (c.type === 'text') {
        if (IS_TAURI && isLongText(c.text)) base.file = c.file || '';
        else base.text = c.text || '';
        return base;
      }
      base.src = c.src || null; base.ratio = c.ratio || 1;
      base.title = c.title || ''; base.titleShow = !!c.titleShow;
      return base;
    }),
    links: links.map(l => ({ parent: l.parent, child: l.child })),
    groups: groups.map(g => ({ id: g.id, rep: g.rep, members: g.members.slice() })),
  });
}

// ---------- 浏览器存储 ----------
function readIndex() {
  try {
    const arr = JSON.parse(localStorage.getItem(INDEX) || 'null');
    if (Array.isArray(arr)) return arr;
    const legacy = JSON.parse(localStorage.getItem('node:index') || '[]');   // 旧格式迁移
    if (Array.isArray(legacy) && legacy.length) { localStorage.setItem(INDEX, JSON.stringify(legacy)); return legacy; }
  } catch (e) {}
  return [];
}
const writeIndex = ids => localStorage.setItem(INDEX, JSON.stringify(ids));

export function scheduleSave() {
  if (!state.currentCanvas) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(doSave, 600);
}
export function cancelScheduledSave() { clearTimeout(saveTimer); }
/** 等待所有已排队的保存完成（切换/删除画布前调用，避免旧队列把目录写回来）。 */
export function flushSaves() { return saving; }

/** 清掉当前画布的节点文件缓存（新建/切换画布时调用，避免把别的画布当成已保存）。 */
export function resetNodeFileCache() {
  savedTexts.clear(); savedFiles.clear();
  lastOutline = null; lastOutlineId = null;
}

export function doSave() {
  const id = state.currentCanvas;
  if (!id) return Promise.resolve();
  if (!IS_TAURI) {
    try {
      localStorage.setItem(CANVAS + id, serialize());
      const ids = readIndex();
      if (ids.indexOf(id) < 0) { ids.push(id); writeIndex(ids); }
    } catch (e) { toast('浏览器存储已满'); }
    return Promise.resolve();
  }
  // 同步算好要写的 md 文件、更新 card.file，再快照 JSON；之后排队写盘（切画布也不会串数据）
  const prepared = prepareNodeFiles();
  const payload = serialize();
  const run = async () => {
    let mdOk = true;
    for (const w of prepared.writes) {
      try {
        await writeNodeFile(id, w.name, w.text);
        savedTexts.set(w.cardId, w.text);
        savedFiles.add(w.file);
      } catch (e) {
        mdOk = false;
        toast('节点文件保存失败: ' + e);
      }
    }
    // 节点正文没写成功时，不继续写 outline / canvas.json，避免结构文件引用缺失的 md。
    if (!mdOk) return;
    for (const d of prepared.deletes) {
      try { await deleteNodeFile(id, d.name); savedFiles.delete(d.file); } catch (e) {}
    }
    if (lastOutlineId !== id || lastOutline !== prepared.outline) {
      try {
        await tauriCmd('write_canvas_file', { id, name: 'outline.md', content: prepared.outline });
        lastOutline = prepared.outline;
        lastOutlineId = id;
      } catch (e) { toast('大纲写入失败: ' + e); }
    }
    try { await tauriCmd('save_canvas', { id, json: payload }); }
    catch (e) { toast('保存失败: ' + e); }
  };
  saving = saving.then(run, run);
  return saving;
}

export async function listCanvases() {
  if (IS_TAURI) return (await tauriCmd('list_canvases')) || [];
  return readIndex().map(id => {
    let name = id;
    try { name = JSON.parse(localStorage.getItem(CANVAS + id) || '{}').name || id; } catch (e) {}
    return { id, name, updated: 0 };
  });
}

/** 真实目录树：文件夹 = 无 canvas.json 的目录；画布 = 含 canvas.json 的目录。 */
export async function listTree() {
  if (IS_TAURI) return (await tauriCmd('list_tree')) || [];
  return (await listCanvases()).map(c => ({
    kind: 'canvas', id: c.id, name: c.name, path: c.id, updated: c.updated || 0,
  }));
}

/** 全库搜索：桌面端由 Rust 扫描所有画布（含 md/ 长文档）；浏览器模式扫描 localStorage 里的画布。 */
export async function searchCanvases(query) {
  if (IS_TAURI) return (await tauriCmd('search_canvases', { query })) || [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const out = [];
  for (const id of readIndex()) {
    let data;
    try { data = JSON.parse(localStorage.getItem(CANVAS + id) || 'null'); } catch (e) { continue; }
    if (!data || !Array.isArray(data.cards)) continue;
    const canvasName = data.name || id;
    for (const c of data.cards) {
      const isImage = c.type === 'image';
      let title, body;
      if (isImage) {
        const raw = String(c.title || '').trim();
        body = raw;
        title = raw || '图片';
      } else {
        body = String(c.text || '');
        const line = (body.split(/\r?\n/).find(l => l.trim()) || '').trim().replace(/^#{1,6}\s+/, '');
        title = line || '未命名';
      }
      if (!title.toLowerCase().includes(q) && !body.toLowerCase().includes(q)) continue;
      out.push({
        canvasId: id, canvasName, canvasPath: id, cardId: c.id,
        kind: c.type || 'text', title, text: body,
      });
    }
  }
  return out;
}

// ---------- 目录树操作（桌面端真实文件系统；浏览器仅支持扁平画布） ----------
export async function createFolder(parent, name) {
  if (!IS_TAURI) throw new Error('文件夹仅桌面版支持');
  return tauriCmd('create_folder', { parent, name });
}

export async function createCanvasDir(id, name, parent) {
  if (!IS_TAURI) return { kind: 'canvas', id, name, path: id };
  return tauriCmd('create_canvas_dir', { id, name, parent });
}

export async function renameEntry(path, name) {
  if (!IS_TAURI) {
    const raw = localStorage.getItem(CANVAS + path);
    if (raw) {
      try {
        const d = JSON.parse(raw); d.name = name;
        localStorage.setItem(CANVAS + path, JSON.stringify(d));
      } catch (e) {}
    }
    return { kind: 'canvas', id: path, name, path };
  }
  return tauriCmd('rename_entry', { path, name });
}

export async function moveEntry(path, dest) {
  if (!IS_TAURI) throw new Error('移动仅桌面版支持');
  return tauriCmd('move_entry', { path, dest });
}

export async function deleteEntries(paths) {
  if (!IS_TAURI) {
    const out = [];
    for (const p of paths) {
      localStorage.removeItem(CANVAS + p);
      writeIndex(readIndex().filter(x => x !== p));
      out.push({ path: p, ok: true });
    }
    return out;
  }
  return tauriCmd('delete_entries', { paths });
}

// ---------- 文字节点文件 ----------
// 标题 = 正文第一行（去掉行首 #）；文件名 = 标题.md；重名加 " 2"。
const BAD_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function nodeTitle(text) {
  let line = String(text || '').split(/\r?\n/).find(l => l.trim()) || '';
  line = line.trim().replace(/^#{1,6}\s+/, '');
  line = line.replace(BAD_CHARS, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/g, '');
  if (line.length > 60) line = line.slice(0, 60);
  if (!line) line = '未命名';
  if (RESERVED.test(line)) line = '_' + line;
  return line;
}

const savedTexts = new Map();   // cardId -> 上次写盘的正文
const savedFiles = new Set();   // 'md/xxx.md'（实际大小写）
let lastOutline = null;         // 上次写盘的 outline.md 内容
let lastOutlineId = null;       // 上面内容属于哪个画布

/**
 * 长文档判定：去掉空行后，正文有 2 行及以上 → 长文档（正文存 md/ 文件，大纲里只放标题链接）；
 * 只有 1 行 → 直接写进 outline.md。按"行"而不是字数，是因为大纲一个节点占一行，
 * 出现换行就必须外置；单行再长也放得下。
 */
export function isLongText(text) {
  return String(text || '').replace(/\r\n?/g, '\n').split('\n').filter(l => l.trim() !== '').length > 1;
}

function outlineTitle(text) {
  const line = String(text || '').split(/\r?\n/).find(l => l.trim()) || '';
  return line.trim().replace(/^#{1,6}\s*/, '') || '未命名';
}

function escapeLinkText(s) {
  return String(s || '').replace(/[\[\]]/g, '\\$&');
}

/** 生成整张画布的大纲 md：森林（父子=缩进），每个节点一行；长文档/图片用 Markdown 链接。 */
export function buildOutline() {
  const byId = new Map(cards.map(c => [c.id, c]));
  const parentOf = new Map();
  const children = new Map();
  for (const l of links) {
    if (!byId.has(l.parent) || !byId.has(l.child) || parentOf.has(l.child)) continue;
    parentOf.set(l.child, l.parent);
    if (!children.has(l.parent)) children.set(l.parent, []);
    children.get(l.parent).push(l.child);
  }
  const order = (a, b) => {
    const ca = byId.get(a), cb = byId.get(b);
    return (ca.y - cb.y) || (ca.x - cb.x) || (a - b);
  };
  const roots = cards.filter(c => !parentOf.has(c.id)).map(c => c.id).sort(order);
  const out = [];
  const seen = new Set();
  const lineFor = c => {
    if (c.type === 'image') {
      const src = String(c.src || '');
      const name = src.replace(/^(png|assets)\//, '');
      const title = escapeLinkText(c.title || name.replace(/\.[^.]+$/, '') || '图片');
      if (/^png\//.test(src)) return '- [' + title + '](<png/' + name + '>)';
      if (/^https?:\/\//.test(src)) return '- [' + title + '](' + src + ')';
      return '- ' + title;
    }
    if (isLongText(c.text)) {
      const title = escapeLinkText(outlineTitle(c.text));
      const name = String(c.file || '').replace(/^md\//, '');
      if (name) return '- [' + title + '](<md/' + name + '>)';
      return '- ' + title;
    }
    const line = String(c.text || '').replace(/\r\n?/g, '\n').split('\n').find(l => l.trim());
    return '- ' + (line ? line.trim() : '未命名');
  };
  const emit = (id, depth) => {
    if (seen.has(id)) return;
    seen.add(id);
    const c = byId.get(id);
    if (!c) return;
    out.push('  '.repeat(depth) + lineFor(c));
    for (const k of (children.get(id) || []).slice().sort(order)) emit(k, depth + 1);
  };
  for (const r of roots) emit(r, 0);
  for (const c of cards) if (!seen.has(c.id)) emit(c.id, 0);   // 异常（环）时兜底，保证每个节点都在
  return '<!-- 自动生成：画布内容变化时自动重写，请不要直接编辑这个文件 -->\n\n' + out.join('\n') + '\n';
}

async function readNodeFile(id, name) {
  return tauriCmd('read_node_file', { id, name });
}
async function writeNodeFile(id, name, content) {
  return tauriCmd('write_node_file', { id, name, content });
}
async function deleteNodeFile(id, name) {
  return tauriCmd('delete_node_file', { id, name });
}

/** 同步计算要写/要删的 md 文件（只有长文档才有文件）并更新 card.file；同时生成 outline。 */
function prepareNodeFiles() {
  const used = new Set();
  const current = new Set();
  const writes = [];
  for (const c of cards) {
    if (c.type !== 'text') continue;
    if (!isLongText(c.text)) { c.file = ''; continue; }   // 单行：内联进 canvas.json / outline
    const base = nodeTitle(c.text);
    let name = base + '.md', n = 2;
    while (used.has(name.toLowerCase())) { name = base + ' ' + n + '.md'; n++; }
    used.add(name.toLowerCase());
    const file = 'md/' + name;
    const text = c.text || '';
    if (c.file !== file || savedTexts.get(c.id) !== text || !savedFiles.has(file)) {
      writes.push({ name, file, cardId: c.id, text });
    }
    c.file = file;
    current.add(file);
  }
  const currentLower = new Set([...current].map(f => f.toLowerCase()));
  const deletes = [];
  for (const f of [...savedFiles]) {
    if (!currentLower.has(f.toLowerCase())) {
      if (/^md\//.test(f)) deletes.push({ name: f.slice(3), file: f });   // 旧 nodes/ 前缀的历史文件保留，不删新文件
    }
  }
  return { writes, deletes, outline: buildOutline() };
}

/** 清理 md/ 下没有被任何长文档节点引用的 md 文件（启动/换画布时用）。 */
export async function cleanupNodeFiles() {
  if (!IS_TAURI) return;
  try {
    const files = (await tauriCmd('list_node_files', { id: state.currentCanvas })) || [];
    // 只要节点还记着这个文件就先保留；读失败/暂时不在内存里也不能删磁盘上的文件。
    const keep = new Set(cards.filter(c => c.type === 'text' && c.file).map(c => c.file.replace(/^md\//, '')));
    for (const f of files) if (!keep.has(f)) await deleteNodeFile(state.currentCanvas, f);
  } catch (e) {}
}

export async function loadCanvas(id) {
  const raw = IS_TAURI ? await tauriCmd('load_canvas', { id }) : localStorage.getItem(CANVAS + id);
  if (!raw) return null;
  let data;
  try { data = JSON.parse(raw); } catch (e) { return null; }
  if (IS_TAURI) {
    resetNodeFileCache();
    // 并行读 md（之前逐个 await 串行，节点多时很慢）
    await Promise.all((data.cards || []).filter(c => c.type === 'text').map(async c => {
      if (c.file) {
        try {
          c.text = await readNodeFile(id, c.file.replace(/^md\//, ''));
        } catch (e) {
          // 读失败不能当作空文本，否则下一次保存会把空内容写回磁盘。
          throw new Error('节点文件读取失败: ' + c.file + '（' + e + '）');
        }
        savedFiles.add(c.file);
      } else {
        c.text = c.text || '';   // 旧格式：正文还在 canvas.json 里
      }
      savedTexts.set(c.id, c.text || '');
    }));
  }
  return data;
}

export async function deleteCanvas(id) {
  if (!id) return;
  if (IS_TAURI) return tauriCmd('delete_canvas', { id });
  localStorage.removeItem(CANVAS + id);
  writeIndex(readIndex().filter(x => x !== id));
}

/** 改名：JSON 的 name/id 和画布目录一起改，保持「根节点 / 侧边栏 / 文件夹名」一致。 */
export async function renameCanvasFile(id, name) {
  if (!id) return { id, name };
  if (IS_TAURI) {
    try {
      const r = await tauriCmd('rename_canvas', { id, name });
      return { id: (r && r.id) || id, name: (r && r.name) || name, path: (r && r.path) || '' };
    } catch (e) {
      toast('改名失败: ' + e);
      throw e;
    }
  }
  try {
    const raw = localStorage.getItem(CANVAS + id);
    if (raw) { const d = JSON.parse(raw); d.name = name; localStorage.setItem(CANVAS + id, JSON.stringify(d)); }
  } catch (e) {}
  return { id, name };
}

/** 启动时把「id 目录」统一改成「画布名目录」，返回改名记录。 */
export async function syncCanvasNames() {
  if (!IS_TAURI) return [];
  try { return (await tauriCmd('sync_canvas_names')) || []; } catch (e) { return []; }
}

// ---------- 图片资源 ----------
const EXT = { jpeg: 'jpg', pjpeg: 'jpg', 'svg+xml': 'svg', 'x-icon': 'ico', 'vnd.microsoft.icon': 'ico' };

function assetExt(dataUrl) {
  const m = /^data:image\/([a-z0-9+.-]+)[;,]/i.exec(String(dataUrl));
  const raw = ((m && m[1]) || 'png').toLowerCase();
  return EXT[raw] || raw || 'png';
}

export const newAssetName = dataUrl =>
  'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + '.' + assetExt(dataUrl);

/** 把任意图片 dataURL 统一转成 PNG（png/ 只存 PNG）。失败时原样返回。 */
export function toPngDataUrl(dataUrl) {
  return new Promise(resolve => {
    if (/^data:image\/png[;,]/.test(String(dataUrl))) return resolve(dataUrl);
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth || img.width || 1;
        c.height = img.naturalHeight || img.height || 1;
        c.getContext('2d').drawImage(img, 0, 0);
        resolve(c.toDataURL('image/png'));
      } catch (e) { resolve(dataUrl); }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export async function saveAsset(dataUrl, name) {
  if (!IS_TAURI || !/^data:/i.test(String(dataUrl))) return dataUrl;
  try {
    return await tauriCmd('save_asset', { id: state.currentCanvas, name: name || newAssetName(dataUrl), data: dataUrl });
  } catch (e) { return dataUrl; }   // 存盘失败就保留内嵌，不让用户丢图
}

export async function loadAsset(src) {
  if (!IS_TAURI || !/^(png|assets)\//.test(String(src))) return src;
  try {
    return await tauriCmd('load_asset', { id: state.currentCanvas, name: String(src).replace(/^(png|assets)\//, '') });
  } catch (e) { return src; }
}

/** 当前画布 png/ 下的文件名列表（浏览器模式返回空）。 */
export async function listAssets() {
  if (!IS_TAURI) return [];
  try { return (await tauriCmd('list_assets', { id: state.currentCanvas })) || []; } catch (e) { return []; }
}

/** 删除当前画布 png/ 下的某个文件（传 png/xxx）。 */
export async function deleteAsset(src) {
  if (!IS_TAURI || !/^png\//.test(String(src))) return;
  try { await tauriCmd('delete_asset', { id: state.currentCanvas, name: String(src).slice(4) }); } catch (e) {}
}

/** 图片改名：标题即文件名。返回新的 src（浏览器模式不变）。 */
export async function renameAsset(src, title) {
  if (!IS_TAURI || !/^png\//.test(String(src))) return src;
  try {
    const r = await tauriCmd('rename_asset', { id: state.currentCanvas, from: String(src).slice(4), title: String(title || '') });
    return r || src;
  } catch (e) { return src; }
}

/** 复制另一张画布（或当前画布）的图片到当前画布 png/，返回新的 src。 */
export async function copyAsset(fromId, src) {
  if (!IS_TAURI || !/^(png|assets)\//.test(String(src))) return src;
  const name = String(src).replace(/^(png|assets)\//, '');
  try {
    const r = await tauriCmd('copy_asset', { fromId, name, toId: state.currentCanvas });
    return r || src;
  } catch (e) {
    toast('图片复制失败: ' + e);
    throw e;
  }
}
