---
handoff_schema: tavernweave/next/v1
project_id: note-node
status: brainstorm-candidate
updated: 2026-12-08
---

# NEXT · 节点笔记 Node

## 当前权威

- 总设计案：`总设计案.md`
- 活动蓝图：`项目实现步骤蓝图.md`
- 执行期持久权威蓝图预算：`0`

## 当前阶段

**原型验证阶段**（设计门未过，尚未写正式产品代码）

- 原型：`prototype/index.html`（零依赖，Edge 直接打开）
- 预览服务：<http://127.0.0.1:8787>
- 自动回归：`cd prototype && node tests/regression.mjs` → 13/13

## 已确认事实

- 本地优先，无云、无账号、无服务端（D-01）
- Windows 主力全功能；Android 只读后置（D-04）
- 不做双端传输，用 LocalSend（D-05）
- 幕布全功能不要，只要思维导图：拖节点、拖画面、折叠（D-06）
- 核心新能力：节点自由拖拽 + 一键整理（D-07）
- 技术路线：Tauri 2（D-08）
- 画布平移是硬需求，原生态支持（D-09）
- 原型交互基线已通过（D-10）

## 最近证据

- 2026-12-08 环境探测：Node v24.9.0 / npm 11.6.0 / Git 2.55 / VS Code 1.149 / WebView2 158 / VS Build Tools 已装；缺 Rust、Android SDK、JDK17。
- 2026-12-08 原型 v1 完成并通过 13 项自动回归。
- 本机限制：沙箱禁止拉起浏览器子进程（Playwright/Edge headless 均不可用），故用 DOM 模拟器验证。

## 开放风险

- R1：真实浏览器中的 IME（中文输入法）与指针行为仍需你手动验证一次。
- R2：Rust 未安装，进 P0 前需 `winget install Rustlang.Rustup`。
- R3：画布 DOM 方案在 500+ 节点时的性能未实测。

## 下一道门

驾驶员对原型的反馈 → 决定是否进入正式实现。

## 一句续接

读取本文件与总设计案，先跑 `prototype/tests/regression.mjs` 确认基线，再继续。
