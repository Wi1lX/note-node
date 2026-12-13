// 预览服务器自检：确认 dev 流程真的能用。
//
// 检查三件事：
//   1. 起得来，能返回 index.html，且页面里带 <script type="module">
//   2. 注入的自动刷新脚本存在（/__live）
//   3. 改文件后，SSE 通道真的会推一条刷新通知
//
// 跑法：node tests/server.mjs
// 用 8791 端口，不影响你正在开的 8790。

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 8791;
const BASE = "http://127.0.0.1:" + PORT;

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; console.log("  ✗ " + name + (extra !== undefined ? "  →  " + JSON.stringify(extra) : "")); }
}

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    }).on("error", reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// stdio 用 ignore：沙箱环境不允许用管道捕获子进程输出（会 EPERM）
const child = spawn(process.execPath, [path.join(ROOT, "serve.mjs")], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT) },
  stdio: "ignore",
  windowsHide: true,
});

async function waitReady(timeoutMs = 5000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const r = await get(BASE + "/");
      if (r.status === 200) return true;
    } catch (e) { /* 还没起来 */ }
    await sleep(100);
  }
  return false;
}

let sse = null;
try {
  console.log("\n[1] 静态服务");
  ok(await waitReady(), "服务器起来了");

  const home = await get(BASE + "/");
  ok(home.status === 200, "index.html 返回 200");
  ok(home.body.includes('type="module"'), "页面用 module 方式加载");
  ok(home.body.includes('/__live'), "页面里注入了自动刷新脚本");

  const js = await get(BASE + "/main.js");
  ok(js.status === 200 && /javascript/.test(js.headers["content-type"]), "main.js 的类型正确", js.headers["content-type"]);

  const css = await get(BASE + "/style.css");
  ok(css.status === 200 && /css/.test(css.headers["content-type"]), "style.css 的类型正确");

  const missing = await get(BASE + "/nope.js");
  ok(missing.status === 404, "不存在的文件返回 404");

  console.log("\n[2] 自动刷新推送");
  sse = await new Promise((resolve, reject) => {
    const req = http.get(BASE + "/__live", (res) => resolve({ req, res }));
    req.on("error", reject);
    setTimeout(() => reject(new Error("SSE 连接超时")), 3000);
  });
  ok(sse.res.statusCode === 200 && /event-stream/.test(sse.res.headers["content-type"]), "SSE 通道建立");

  const gotReload = new Promise((resolve) => {
    let buf = "";
    sse.res.on("data", (c) => {
      buf += c.toString("utf8");
      if (buf.includes("data:")) resolve(true);
    });
    setTimeout(() => resolve(false), 3000);
  });

  const probe = path.join(ROOT, "__watch_probe.tmp");
  fs.writeFileSync(probe, "probe");
  ok(await gotReload, "改文件后收到刷新通知");
  fs.unlinkSync(probe);
} catch (e) {
  fail++;
  console.log("  ✗ 异常：" + e.message);
} finally {
  if (sse) { try { sse.req.destroy(); } catch (e) {} }
  child.kill();
}

console.log("\n结果：" + pass + " 通过 / " + fail + " 失败\n");
process.exit(fail ? 1 : 0);
