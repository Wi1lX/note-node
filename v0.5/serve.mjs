// 本地预览服务器：只监听 127.0.0.1，不对外网开放。
//
// 两个作用：
//   1. 让浏览器用 http:// 而不是 file:// 打开页面 —— ES module 的 import 才能加载。
//   2. 盯着 ui/ 目录，你保存任何文件，浏览器自动刷新（不用按 F5）。
//
// 用法：
//   双击 dev.cmd              → 起服务并自动打开浏览器
//   node serve.mjs            → 只起服务
//   node serve.mjs --open     → 起服务并打开浏览器
//   Ctrl+C                    → 退出

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8790);
const URL_BASE = "http://127.0.0.1:" + PORT;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".json": "application/json; charset=utf-8"
};

// 自动刷新：页面里注入这段，收到服务端通知就整页重载。
// 注意它是“只在这个本地服务器里注入”的，index.html 本身保持干净，
// 打进 exe 的版本不会带它。
const LIVE_TAG = '<script>new EventSource("/__live").onmessage = function () { location.reload(); };</script>';

const clients = new Set();

function injectLiveReload(html) {
  return html.includes("</body>")
    ? html.replace("</body>", LIVE_TAG + "\n</body>")
    : html + LIVE_TAG;
}

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split("?")[0]);

  // SSE 通道：浏览器挂着这条长连接等刷新通知
  if (url === "/__live") {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      "connection": "keep-alive"
    });
    res.write("retry: 1000\n\n");
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }

  const file = path.join(ROOT, url === "/" ? "index.html" : url);
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end("403"); }

  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end("404"); }
    const ext = path.extname(file);
    const body = ext === ".html"
      ? Buffer.from(injectLiveReload(buf.toString("utf8")), "utf8")
      : buf;
    res.writeHead(200, {
      "content-type": TYPES[ext] || "application/octet-stream",
      "cache-control": "no-cache"
    });
    res.end(body);
  });
});

function broadcast() {
  for (const client of clients) {
    try { client.write("data: " + Date.now() + "\n\n"); } catch (e) { /* 连接已断 */ }
  }
}

// 保存文件时常常连发好几个事件，压一下再通知
let debounce = null;
function scheduleReload() {
  clearTimeout(debounce);
  debounce = setTimeout(broadcast, 120);
}

function watchFiles() {
  try {
    fs.watch(ROOT, { recursive: true }, (event, filename) => {
      if (!filename) return;
      const f = String(filename);
      if (f.startsWith(".") || f.includes("_backup") || f.includes("node_modules")) return;
      scheduleReload();
    });
    console.log("自动刷新：已开启（保存文件后页面会自己刷新）");
  } catch (e) {
    console.warn("自动刷新：不可用（" + e.message + "），改完请手动按 F5");
  }
}

function openBrowser() {
  if (process.platform === "win32") {
    spawn("cmd", ["/c", "start", "", URL_BASE], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } else {
    const cmd = process.platform === "darwin" ? "open" : "xdg-open";
    spawn(cmd, [URL_BASE], { detached: true, stdio: "ignore" }).unref();
  }
}

server.on("error", (e) => {
  if (e.code === "EADDRINUSE") {
    console.error("端口 " + PORT + " 已被占用：可能已经有一个预览窗口在跑。");
    console.error("直接打开 " + URL_BASE + " 即可，不用再起一个。");
  } else {
    console.error(e);
  }
  process.exit(1);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log("预览：" + URL_BASE);
  console.log("退出：Ctrl+C");
  watchFiles();
  if (process.argv.includes("--open")) openBrowser();
});
