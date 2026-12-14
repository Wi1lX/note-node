// 本地预览服务器：只听 127.0.0.1，负责 ES module 的 http 加载 + 保存自动刷新。
// 用法：node serve.mjs [--open]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8790);
const URL_BASE = 'http://127.0.0.1:' + PORT;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json; charset=utf-8',
};
// 只在这个本地服务器里注入，index.html 本身保持干净
const LIVE_TAG = '<script>new EventSource("/__live").onmessage = function () { location.reload(); };</script>';
const clients = new Set();
const injectLive = html => html.includes('</body>') ? html.replace('</body>', LIVE_TAG + '\n</body>') : html + LIVE_TAG;

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/__live') {                     // SSE 通道
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write('retry: 1000\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  const file = path.join(ROOT, url === '/' ? 'index.html' : url);
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end('403'); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('404'); }
    const ext = path.extname(file);
    const body = ext === '.html' ? Buffer.from(injectLive(buf.toString('utf8')), 'utf8') : buf;
    res.writeHead(200, { 'content-type': TYPES[ext] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(body);
  });
});

const broadcast = () => {
  for (const c of clients) { try { c.write('data: ' + Date.now() + '\n\n'); } catch (e) {} }
};

let debounce = null;
const scheduleReload = () => { clearTimeout(debounce); debounce = setTimeout(broadcast, 120); };

function watchFiles() {
  try {
    fs.watch(ROOT, { recursive: true }, (event, filename) => {
      if (!filename) return;
      const f = String(filename);
      if (f.startsWith('.') || f.includes('_backup') || f.includes('node_modules')) return;
      scheduleReload();
    });
    console.log('自动刷新：已开启（保存文件后页面会自己刷新）');
  } catch (e) {
    console.warn('自动刷新：不可用（' + e.message + '），改完请手动按 F5');
  }
}

function openBrowser() {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', URL_BASE], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } else {
    spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [URL_BASE], { detached: true, stdio: 'ignore' }).unref();
  }
}

server.on('error', e => {
  if (e.code === 'EADDRINUSE') {
    console.error('端口 ' + PORT + ' 已被占用：可能已经有一个预览窗口在跑。');
    console.error('直接打开 ' + URL_BASE + ' 即可，不用再起一个。');
  } else console.error(e);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('预览：' + URL_BASE);
  console.log('退出：Ctrl+C');
  watchFiles();
  if (process.argv.includes('--open')) openBrowser();
});
