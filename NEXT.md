# NEXT · 节点笔记 Node（交接状态）

> 更新：2026-12-14 19:52 · 版本 0.7.0（数据格式 1）

## 一句话现状

Windows 桌面版可用：无限画布 + 文本/图片节点 + 绑定 + 父子 + 收起 + 一键整理 + 撤销 + 自动保存；已能用 git 推送源码到 GitHub。

## 文件结构

| 路径 | 作用 |
|---|---|
| `v0.7/index.html` | 页面骨架 + 侧边栏 + 工具栏（只引入 `main.js`） |
| `v0.7/style.css` | 全部样式 |
| `v0.7/state.js` | 数据源：节点 / 连线 / 组 / 选中 / 视图 / 撤销栈 |
| `v0.7/graph.js` | 树与组的结构算法（只读 state，不碰 DOM） |
| `v0.7/measure.js` | 卡片高度的唯一来源 |
| `v0.7/layout.js` | 一键整理，纯计算（不 import DOM / state） |
| `v0.7/render.js` | 视图层：坐标换算、命中检测、卡片/组/连线渲染 |
| `v0.7/io.js` | 存储（Tauri / localStorage）+ 系统提示 |
| `v0.7/history.js` | 撤销/重做：差量事务，300 步 / 8MB 上限 |
| `v0.7/actions.js` | 动作层：一次操作 = 改数据 + 重渲染 + 存盘 |
| `v0.7/input.js` | 指针与键盘 |
| `v0.7/settings.js` | 设置页：组框显示、整理布局（对齐列 / 紧凑） |
| `v0.7/main.js` | 装配、侧边栏/工具栏动作、启动 |
| `v0.7/dev.cmd` | **双击开发预览**：起服务 + 开浏览器，改完自动刷新 |
| `v0.7/serve.mjs` | 本地静态服务（127.0.0.1:8790）+ 文件监听 + SSE 自动刷新 |
| `v0.7/tests/smoke.mjs` | 冒烟测试，141 项，`node tests/smoke.mjs` |
| `v0.7/tests/markdown.mjs` | Markdown 渲染专项，20 项，`node tests/markdown.mjs` |
| `v0.7/tests/importers.mjs` | OPML 导入专项，10 项，`node tests/importers.mjs` |
| `v0.7/tests/layout.mjs` | 布局专项，22 项，`node tests/layout.mjs` |
| `v0.7/tests/server.mjs` | 预览服务器自检，9 项，`node tests/server.mjs` |
| `desktop/src-tauri/src/main.rs` | Rust：文件读写、开窗口 |
| `desktop/src-tauri/tauri.conf.json` | 窗口配置；前端指向 `../../v0.7` |
| `desktop/src-tauri/icons/` | 图标 |
| `App/node-note.exe` | 打包好的程序（数据在 `App/NodeNotesData/`） |
| `build.ps1` | 一键编译 + 只替换 exe，不动数据 |
| `docs/改动规划.md` | 设计决策与批次进度 |
| `docs/基础知识.md` / `docs/读懂main.rs.md` | 入门讲解 |
| `docs/omp-theme.json` | 命令行主题（oh-my-posh） |

## 关键命令

```powershell
# 开发预览：双击这个文件，自动起服务 + 打开浏览器；改完自动刷新
D:\Code\Practice\DSH_project\note-node\v0.7\dev.cmd

# 也可以手动起（端口 8790）
cd D:\Code\Practice\DSH_project\note-node\v0.6
node serve.mjs --open

# 冒烟测试（Node 里跑，不需要浏览器）
cd D:\Code\Practice\DSH_project\note-node\v0.6
node tests/smoke.mjs

# 预览服务器自检（静态服务 + 自动刷新）
cd D:\Code\Practice\DSH_project\note-node\v0.6
node tests/server.mjs

# 编译并替换 App 里的 exe（不动数据）
D:\Code\Practice\DSH_project\note-node\build.ps1

# 运行
D:\Code\Practice\DSH_project\note-node\App\node-note.exe
```

> 为什么预览要起服务：源码是 ES module（`import`），浏览器在 `file://` 下会拒绝加载模块脚本。
> 所以 `v0.7/index.html` 双击打不开是**正常现象**，开发请用 `dev.cmd`。
> 打包成 exe 后不受影响（Tauri 用 http 协议喂文件）。

## 已实现（验收过）

- 画布：右键拖平移、普通滚轮上下移动、Ctrl+滚轮缩放、左键拖空白框选、左键点空白取消
- 文本节点：**Markdown 文档**（源码编辑 + 退出即渲染，渲染器在 `markdown.js`，不支持的语法原样保留）。宽度可拖（右边把手），高度随内容自动增长；新建节点初始宽度 = 一个字（44px）；旧节点保留已存宽度
- 图片节点：**双击打开图片编辑器**（框选拖动内容 / 截取裁剪 / 缩放 / 旋转 90° / 撤销重做 / 标题输入）；标题为空时不渲染标题栏，非空时显示在图片上方。等比缩放；**Tauri 下图片落盘到 `assets/`，JSON 只存路径**（png / jpg / gif / webp / bmp / ico / avif / svg 按原格式存，不转码）；打开旧画布时自动把内嵌 base64 迁移成文件（浏览器模式没文件系统，保持 dataURL）
- 渲染：`applyPositions` 只写真正移动的卡片；连线按 `parent>child` 复用 SVG path、每帧最多重画一次
- 粘贴：Ctrl+V 变成选中节点的子节点。图片 → 图片节点（原图、比例来自图片本身）；文字 → 整段进一个文字节点（多行不拆）；编辑文字时不拦截，交给浏览器
- 导入：工具栏「导入」选 `.opml`（幕布导出）→ 解析成树 → 新建画布（先建文档标题根节点）→ 自动整理；备注并进正文，图片按幕布 CDN 链接建成图片节点（需联网）
- 关系：绑定（建组时删组内父子、外部父级收拢到代表节点）、解绑、连父子、断开父子
- 拖动：普通拖 = 换父级（含防环）；Ctrl+拖 = 自由移动；Ctrl+方向键 = 10px 微调
- 折叠：`za` 展开/收起**整棵子树**（全部展开 ↔ 收起；里层有收起的分支时先整棵展开）；`z` 单独按只切一层；**右键双击节点**只切这一个；右上角 `+N` 角标；状态持久化
- 视野：`gg` 根节点居中（以画布区中心为准，不再偏右下）；`G` 跳到最新节点并居中；选中节点不在视野里时自动最小位移挪进来，已在视野内不动
- 整理：`R` 或 `Ctrl+R`（后者原本被 WebView2 当刷新，现在拦下来当整理）。自动模式 = 全画布整理；手动模式 = 只整理选中节点的子树，没选中就什么都不做。整理时以选中节点为锚，画面不会跳走
- 父子：`c` 把下一个选中的节点挂到当前节点下面（任何节点都能用，不管自己有没有父级）；5 秒内没选就自动退出，Esc 或点空白也能退出；`d` 断开当前节点的所有子节点
- `f`（适应视图）已移除
- 排版模式（设置里选）：**对齐列**（同层同 x，整齐）/ **紧凑**（子节点紧跟父节点，省横向空间）
- 整理模式（设置里选）：
  - **自动**：拖动 = 换父级；新建/编辑/缩放后自动全画布整理；`Ctrl+方向`、`HJKL` 移动关闭
  - **手动**：拖动 = 只移动（不换父级）；不自动整理；`R` 只排选中节点的子树（没选中不动作）
- 自动整理只在自动模式下发生；和原动作合并成**一步撤销**
- 新建节点后视图**居中到新节点**（Tab/o/粘贴/工具栏插入图片都算）；方向键导航仍用"最小位移"不跳动
- 撤销/重做：`u` / `Ctrl+Z` / `Ctrl+Shift+Z`，**差量事务，300 步**（每步只存改动的节点和字段，不存整张画布；上限 8MB 自动挤掉最旧的）
- 多选：鼠标框选、Shift+点击、**Shift+方向键**（从光标出发，连按一路延伸）
- 父子约束：**一个节点只有一个父级**；连父子时自动替换旧父级，连成环会被拒绝
- 设置页：工具栏「设置」。组框显示、整理布局、整理模式；配置存 localStorage，重启仍在
- 存储：笔记库在 exe 同级 `NodeNotesData/`；**文件名用画布 id**（`c<时间><随机>`），显示名存在 JSON 的 `name` 里，改名不挪文件；自动保存 600ms
- 侧边栏：多画布、新建/重命名/删除、打开文件夹；列表用 data-id + 事件委托，画布名里有引号也不会坏
- 连线：贝塞尔曲线，从父节点右侧平着出、子节点左侧平着进

## 已知问题 / 待办

| 优先级 | 事项 |
|---|---|
| 高 | 幕布式快捷键补齐（Alt 系、多选操作） |
| 中 | 整理时组内位置保持，但组的包围盒过大仍会占空间（设置里打开组框可查看） |
| 中 | 图片以 base64 存在 JSON 里，大图会让文件变大 |
| 低 | 组框只能整体切换显示，不能只显示某一个 |
| 低 | 打包警告 `.rsrc merge failure: multiple non-default manifests`，暂未影响运行 |


## 下一步目标

1, 加入"crtl+f"搜索节点的功能
2, 大修原来的文本节点, 想办法创建一个能支持markdown文档的节点。
3，侧边栏可以建立文件夹，并和data文件夹的格式同步
4，手机端，平板鸿蒙端可读操作
5，同步的探索


## 操作备忘

- 启动：WebView2 用户数据目录单独放在 `%LOCALAPPDATA%\node-note\webview`（tauri.conf 的 `dataDirectory`），不再用 `%LOCALAPPDATA%\com.node.note`。原因：曾经用管理员运行会把旧目录标成高完整性级别，普通权限写不进去，表现是窗口一闪就退。启动日志写到 `%TEMP%\node-note-boot.log`，崩溃时先看它。
- 聚焦/进入节点：选中节点按 `zv`，它变成临时根，只显示它的子树；`zb` / `Esc` 退出并恢复原视图；顶部路径条（在工具栏下方）可点任意一级跳转。不重排布局、不改数据。- 命名同步：根节点文字 ↔ 侧边栏名字 ↔ 数据目录里的画布文件夹名。改根节点（编辑结束/撤销重做）或点「重命名当前」都会同步；新建和导入直接按名字建目录。重名自动加「 2」「 3」，非法字符替换成 `_`，目录名限 60 字。启动时会把旧的 id 命名目录统一改成名字目录。
- 键位：Esc 取消 · hjkl/方向键 导航 · Shift+方向 加选 · Enter/i 编辑 · Tab 建子 · o 建同级 · x 删 · H J K L 挪节点（仅手动模式）· u 撤销 · = - 缩放图片 · za 整棵展开/收起 · zv 进入节点 / zb 退出 · G 最新节点 · Ctrl+V 粘贴 · R / Ctrl+R 整理 · g r 整理选中 · gb 绑定/解绑切换 · c 连子 / d 断子 · gg 回根
- 鼠标：右键拖平移 · 普通滚轮上下移动 · Ctrl+滚轮缩放（以光标为中心） · 左键框选 · 右键双击节点 = 折叠该节点
- 数据位置（v0.7 起，一画布一目录）：
  ```
  App/NodeNotesData/
    canvases/<画布 id>/
      canvas.json      ← 纯文本，可手改；显示名在 name 字段
      assets/*.png     ← 这个画布自己的图片
  ```
  不再有多个画布共用的全局 assets。旧结构（扁平 `canvases/*.json` + 全局 `assets/`）在启动时自动迁移：先备份到 `_backup_migrate_<时间戳>/`，再按引用把图片分发到各画布目录，原全局目录改名 `_old_assets_<时间戳>/`。有图片找不到时不会移走全局目录。
- 设置：`localStorage['node:settings']`（Tauri 的 WebView2 会自己持久化）
- 备份：仓库 `v0.7/_backup/`

## Git

- 远程：`git@github.com:Wi1lX/note-node.git`（注意是数字 1，不是字母 l）
- 流程：`git add -A` → `git commit -m "说明"` → `git push`

## 下一道门

用户验收当前 exe（重点：gg 居中、G 最新节点、za 整棵折叠、选中自动移入视野）；通过后做「分支配色」。


## v0.7 变更（2026-12-14）

- **图片标题栏**：图片卡片新增 `title` 字段；为空不渲染，非空显示在图片上方（单行省略）。在图片编辑器顶部的输入框里改，没有其他入口。序列化 / 还原 / 撤销都带 `title`。
- **图片编辑器**（`image-editor.js`，双击图片进入，四周留透明的自由画布，改动实时生效、没有保存按钮，整段编辑合并成一个撤销步）：
  - 框选：拖出矩形 → 拖动矩形移动内容，原位置留透明
  - 截取：拖出矩形即裁剪为最终图片
  - 缩放：宽/高输入框，可锁比例；旋转 90°（左/右）；编辑器内 Ctrl+Z / Ctrl+Shift+Z，最多 20 步
  - 每次改动（裁剪/旋转/缩放/移动/撤销重做）导出 PNG、经 `saveAsset` 落盘成新资源并实时写回卡片；标题单独实时写回，不依赖图片导出
  - 「裁掉透明边」按内容包围盒收紧画布；关闭即结束，无需保存
- **文字节点 Markdown**：`text` 直接存 Markdown 源码；`renderText` 用 `markdown.js` 渲染；双击/Enter 显示源码编辑，失焦后渲染。固定宽度（可拖），高度自动；新节点初始宽 44px。
- 测试：smoke 141、markdown 20、layout 22、importers 10、server 9。
- 已知：图片编辑产生的旧资源文件不会自动清理（孤儿文件）；撤销图片编辑只回退引用，不回退文件。
