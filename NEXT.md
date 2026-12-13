# NEXT · 节点笔记 Node（交接状态）

> 更新：2026-12-13 11:50 · 版本 0.4.0（数据格式 1）

## 一句话现状

Windows 桌面版可用：无限画布 + 文本/图片节点 + 绑定 + 父子 + 收起 + 一键整理 + 撤销 + 自动保存；已能用 git 推送源码到 GitHub。

## 文件结构

| 路径 | 作用 |
|---|---|
| `ui/index.html` | 页面骨架 + 侧边栏 + 工具栏（只引入 `main.js`） |
| `ui/style.css` | 全部样式 |
| `ui/state.js` | 数据源：节点 / 连线 / 组 / 选中 / 视图 / 撤销栈 |
| `ui/graph.js` | 树与组的结构算法（只读 state，不碰 DOM） |
| `ui/measure.js` | 卡片高度的唯一来源 |
| `ui/layout.js` | 一键整理，纯计算（不 import DOM / state） |
| `ui/render.js` | 视图层：坐标换算、命中检测、卡片/组/连线渲染 |
| `ui/io.js` | 存储（Tauri / localStorage）+ 系统提示 |
| `ui/actions.js` | 动作层：一次操作 = 改数据 + 重渲染 + 存盘 |
| `ui/input.js` | 指针与键盘 |
| `ui/main.js` | 装配、侧边栏/工具栏动作、启动 |
| `ui/dev.cmd` | **双击开发预览**：起服务 + 开浏览器，改完自动刷新 |
| `ui/serve.mjs` | 本地静态服务（127.0.0.1:8790）+ 文件监听 + SSE 自动刷新 |
| `ui/tests/smoke.mjs` | 冒烟测试，22 项，`node tests/smoke.mjs` |
| `ui/tests/server.mjs` | 预览服务器自检，9 项，`node tests/server.mjs` |
| `desktop/src-tauri/src/main.rs` | Rust：文件读写、开窗口 |
| `desktop/src-tauri/tauri.conf.json` | 窗口配置；前端指向 `../../ui` |
| `desktop/src-tauri/icons/` | 图标 |
| `App/node-note.exe` | 打包好的程序（数据在 `App/NodeNotesData/`） |
| `build.ps1` | 一键编译 + 只替换 exe，不动数据 |
| `docs/改动规划.md` | 设计决策与批次进度 |
| `docs/基础知识.md` / `docs/读懂main.rs.md` | 入门讲解 |
| `docs/omp-theme.json` | 命令行主题（oh-my-posh） |

## 关键命令

```powershell
# 开发预览：双击这个文件，自动起服务 + 打开浏览器；改完自动刷新
D:\Code\Practice\DSH_project\note-node\ui\dev.cmd

# 也可以手动起（端口 8790）
cd D:\Code\Practice\DSH_project\note-node\ui
node serve.mjs --open

# 冒烟测试（Node 里跑，不需要浏览器）
cd D:\Code\Practice\DSH_project\note-node\ui
node tests/smoke.mjs

# 预览服务器自检（静态服务 + 自动刷新）
cd D:\Code\Practice\DSH_project\note-node\ui
node tests/server.mjs

# 编译并替换 App 里的 exe（不动数据）
D:\Code\Practice\DSH_project\note-node\build.ps1

# 运行
D:\Code\Practice\DSH_project\note-node\App\node-note.exe
```

> 为什么预览要起服务：源码是 ES module（`import`），浏览器在 `file://` 下会拒绝加载模块脚本。
> 所以 `ui/index.html` 双击打不开是**正常现象**，开发请用 `dev.cmd`。
> 打包成 exe 后不受影响（Tauri 用 http 协议喂文件）。

## 已实现（验收过）

- 画布：右键拖平移、滚轮缩放、左键拖空白框选、左键点空白取消
- 文本节点：contenteditable，尺寸完全由内容决定，上限 520px
- 图片节点：等比缩放、Ctrl+V 暂未支持
- 关系：绑定（建组时删组内父子、外部父级收拢到代表节点）、解绑、连父子、断开父子
- 拖动：普通拖 = 换父级（含防环）；Ctrl+拖 = 自由移动；Ctrl+方向键 = 10px 微调
- 收起：`z`；右上角 `+N` 角标；收起状态持久化
- 整理：`R`/`r` 全部、`g r` 选中；叶序 tidy tree，组为整体单元，组内位置不变
- 撤销/重做：Ctrl+Z / Ctrl+Shift+Z，10 步
- 存储：笔记库在 exe 同级 `NodeNotesData/`；`canvases/*.json` + 自动保存 600ms
- 侧边栏：多画布、新建/重命名/删除、打开文件夹

## 已知问题 / 待办

| 优先级 | 事项 |
|---|---|
| 高 | Ctrl+V 粘贴图片（截图直接变子节点） |
| 高 | 幕布式快捷键补齐（Alt 系、多选操作） |
| 中 | 整理时组内位置保持，但组的包围盒过大仍会占空间（用 `G` 查看） |
| 中 | 图片以 base64 存在 JSON 里，大图会让文件变大 |
| 低 | 组框只能整体切换显示，不能只显示某一个 |
| 低 | 打包警告 `.rsrc merge failure: multiple non-default manifests`，暂未影响运行 |

## 操作备忘

- 键位：Esc 取消 · hjkl/方向键 空间导航 · Enter 编辑 · Tab 建子 · o 建同级 · x 删 · H J K L 挪节点 · = - 缩放图片 · z 收起 · G 组框 · R/r 整理 · g r 整理选中 · gg 回根
- 数据位置：`App/NodeNotesData/canvases/*.json`（纯文本，可手改）
- 备份：仓库 `ui/_backup/`

## Git

- 远程：`git@github.com:Wi1lX/note-node.git`（注意是数字 1，不是字母 l）
- 流程：`git add -A` → `git commit -m "说明"` → `git push`

## 下一道门

用户验收当前 exe；通过后做「Ctrl+V 粘贴图片」。
