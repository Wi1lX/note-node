# NEXT · 节点笔记 Node（交接状态）

> 更新：2026-12-13 06:15

## 一句话现状

Windows 桌面版可用：无限画布 + 文本/图片节点 + 绑定 + 父子 + 收起 + 一键整理 + 撤销 + 自动保存；已能用 git 推送源码到 GitHub。

## 文件结构

| 路径 | 作用 |
|---|---|
| `v3.1/index.html` | 页面骨架 + 侧边栏 + 工具栏 |
| `v3.1/style.css` | 全部样式 |
| `v3.1/app.js` | 全部前端逻辑（约 700 行） |
| `desktop/src-tauri/src/main.rs` | Rust：文件读写、开窗口 |
| `desktop/src-tauri/tauri.conf.json` | 窗口配置；前端指向 `../../v3.1` |
| `desktop/src-tauri/icons/` | 图标 |
| `App/node-note.exe` | 打包好的程序（数据在 `App/NodeNotesData/`） |
| `build.ps1` | 一键编译 + 只替换 exe，不动数据 |
| `docs/改动规划.md` | 设计决策与批次进度 |
| `docs/基础知道.md` / `docs/读懂main.rs.md` | 入门讲解 |
| `docs/omp-theme.json` | 命令行主题（oh-my-posh） |

## 关键命令

```powershell
# 编译并替换 App 里的 exe（不动数据）
D:\Code\Practice\DSH_project\note-node\build.ps1

# 浏览器里调界面（0 编译，端口 8790）
cd D:\Code\Practice\DSH_project\note-node\v3.1
node serve.mjs

# 运行
D:\Code\Practice\DSH_project\note-node\App\node-note.exe
```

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
- 备份：仓库 `v3.1/_backup/`

## Git

- 远程：`git@github.com:Wi1lX/note-node.git`（注意是数字 1，不是字母 l）
- 流程：`git add -A` → `git commit -m "说明"` → `git push`

## 下一道门

用户验收当前 exe；通过后做「Ctrl+V 粘贴图片」。
