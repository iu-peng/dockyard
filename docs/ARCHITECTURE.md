# Dockyard 架构说明

> 本文描述当前代码的真实结构。产品范围与验收口径见 `docs/PRD.md`，编码细则见 `docs/DEVELOPMENT.md`，AI 工具必读规则见根目录 `AGENTS.md`。

## 1. 总体形态

Dockyard 是 Tauri 2 桌面应用，前端与 Rust 后端通过 IPC 通信，数据落在本机 SQLite。

```
┌─────────────────────────────────────────────────────────────┐
│ macOS                                                       │
│  ┌──────────────────────┐   IPC    ┌──────────────────────┐ │
│  │ WebView (React 19)   │ ───────► │ Rust / Tauri 2       │ │
│  │ main + quick 窗口     │ ◄─────── │ commands + events    │ │
│  └──────────────────────┘          └──────────┬───────────┘ │
│         │                                     │             │
│         │ 浏览器模式仅 pnpm dev                │ SQLite WAL  │
│         ▼                                     ▼             │
│  src/data/seed.ts                  App Support/dockyard.db   │
│                                               │             │
│                                     macOS APIs / 系统进程     │
│                                     NSPasteboard / 通知中心   │
└─────────────────────────────────────────────────────────────┘
```

两个 WebView：

- **main**：主窗口，按需显示；关闭只隐藏，不退出。
- **quick**：菜单栏悬浮面板，`index.html?panel=1`，无边框、置顶、失焦隐藏。窗口随内容调整高度，上限 540 pt，超出时在内容区内滚动。AppKit 调整窗口底边，保持顶部对齐菜单栏图标。

启动时只创建菜单栏图标，不主动打开主窗口。通过托盘左键、托盘右键菜单、Dock 图标或通知跳转打开。

## 2. 运行时矩阵

| 能力 | 浏览器 `pnpm dev` | Tauri 桌面端 |
| --- | --- | --- |
| 项目列表 | `seed.ts` 模拟数据 | SQLite + 目录扫描 |
| 项目启停/日志/端口 | 模拟状态与日志 | 真实托管进程、日志事件、端口检测 |
| 本地服务 | 明确提示仅桌面端可用 | 真实系统进程扫描 |
| 剪切板 | 模拟条目 | `NSPasteboard` 轮询 + SQLite |
| 备忘录 | 内存原型，可导出 Markdown | 仍是内存原型；导出写应用数据目录 |
| 通知提醒 | 模拟后端 | 排程器 + macOS 通知/置顶弹窗 |
| 工具集（图片合并） | 按需加载，逐张生成缩略图，网格计算独立于 Canvas；普通预览按布局坐标显示缩略图，整图预览和导出复用当前布局生成的 PNG，手势更新按帧合并 | Finder 拖放经 `read_tool_image` 按文件限量读取二进制，系统保存弹窗确认路径后由 `save_merged_image` 写入同目录临时文件并原子替换，浏览器端 Blob 下载 |
| 工具集（PDF 合并） | `pdf-lib` + `pdfjs-dist` + OFD 本地解析与实时预览 + Blob 下载 / 浏览器打印 | 本地合并、实时预览、Finder 拖放导入、Apple Vision 离线 OCR、系统保存弹窗写盘与 macOS CUPS 打印（`list_printers` / `print_pdf_file`） |
| 设置 | 部分占位 | 扫描目录、忽略项目、DeepSeek Key、主题 |
| 菜单栏面板 | 原型浮层 | 独立原生窗口 |

浏览器模式只用于 UI 回归，不代表功能已完成。新增能力必须同时定义其桌面端行为与浏览器降级。

## 3. 前端分层

```
main.tsx
├── App.tsx                 全局状态、bootstrap、事件订阅、退出流程
│   ├── TitleBar / Sidebar
│   ├── Workspace           按 ViewId 渲染页面
│   │   ├── ProjectsPage
│   │   ├── ServicesPage
│   │   ├── ClipboardPage
│   │   ├── MemosPage
│   │   ├── RemindersPage
│   │   ├── ToolsPage
│   │   └── SettingsPage
│   └── QuickPanelOverlay / ToastStack / 退出确认
└── QuickPanelApp.tsx       ?panel=1 时的独立菜单栏应用
```

### 3.1 状态归属

- `App.tsx`：跨页面共享的项目、剪切板、备忘录、主题、扫描目录、忽略列表、Toast、退出状态。
- 页面/Hook：页面内选择、搜索、筛选、对话框、加载与错误状态。
- `lib/backend`：所有真实后端调用的薄封装；不保存 UI 状态。
- `data/seed.ts`：仅浏览器原型的初始数据，不进入原生数据流。

### 3.2 典型数据流

**启动**

1. `App` 在 Tauri 下并行调用 `bootstrapNative()`、`getClipboardItems()`、`getClipboardPaused()`、`getIgnoredProjects()`。
2. 注册项目、进程、剪切板、导航、退出等事件监听。
3. 后端启动线程扫描项目；完成后发 `projects-updated`，前端重新读取 bootstrap。

**启动项目**

1. 页面调用 `backend.start(id)`。
2. 前端先把状态改为 `starting`。
3. Rust 启动 `zsh -lic` 托管进程，发 `process-state` / `process-log` 事件。
4. 前端根据事件更新项目状态、端口与日志；失败时回退状态并 Toast。

**服务扫描**

1. `useServiceMonitor` 在桌面端进入页面即扫描。
2. 串行 IPC，前台 3 秒、后台 10 秒；`visibilitychange`、窗口焦点、`process-state`、`services-changed` 会触发刷新。
3. 扫描失败保留旧快照并标记未知；卸载时清理定时器与监听。

**提醒**

1. Rust 排程器读取已启用提醒的最短周期，最长 1 小时检查一次。
2. 到期后经 macOS 通知中心或应用内置顶弹窗投递。
3. 保存、暂停、恢复、删除与 Mac 唤醒立即重算；完全退出期间暂停。

## 4. 后端模块

| 模块 | 职责 |
| --- | --- |
| `lib.rs` | `AppState`、命令注册、窗口/托盘/退出生命周期、主题初始化脚本 |
| `db.rs` | SQLite schema、幂等迁移、项目/命令/设置/剪切板查询 |
| `models.rs` | Rust DTO，serde camelCase 输出 |
| `scanner.rs` | 扫描根目录自身与直接子目录，识别 `package.json` + `scripts.dev` |
| `process.rs` | 托管进程、zsh/nvm/Yarn、日志、PID、端口、停止/重启 |
| `project_commands.rs` | 读取项目 scripts、快捷命令 CRUD |
| `clipboard.rs` | `NSPasteboard` 轮询、文本/图片/文件链接、去重、容量、暂停 |
| `preview.rs` | 图片预览格式与大小边界 |
| `ai.rs` | DeepSeek 请求、manifest 摘要、响应校验 |
| `panel.rs` | 菜单栏面板定位、显示/隐藏、外部点击收起 |
| `services/` | `ps`/`lsof`/`libproc` 扫描、分类、身份校验、安全停止 |
| `reminders/` | 排程、持久化、系统通知、弹窗队列 |

### 4.1 AppState

```rust
struct AppState {
    db: Mutex<Connection>,
    runtime: Arc<RuntimeState>,
    services: Arc<Mutex<ServiceManager>>,
    clipboard_paused: Arc<AtomicBool>,
    data_dir: PathBuf,
}
```

规则：

- DB 锁内只做同步查询/写入；不要持锁扫描目录、等待进程或 `.await`。
- 需要返回项目 DTO 时，先释放锁，再调用 `project_dtos`。
- 服务扫描/停止使用单独的 manager 锁串行化，并通过 `spawn_blocking` 离开事件循环。
- 运行状态通过 `Arc<RuntimeState>` 在命令、事件与托盘之间共享。

### 4.2 命令契约

前端 `src/lib/backend/client.ts` 与 Rust `invoke_handler` 一一对应：

- 命令名：`snake_case`，如 `start_project`、`ai_suggest_commands`。
- 前端方法：`camelCase`，如 `start`、`aiSuggestCommands`。
- DTO：Rust `#[serde(rename_all = "camelCase")]`，前端字段同名。
- 返回：列表变更类命令通常返回最新 `Project[]`；动作类命令返回 `void`。
- 错误：`Result<T, String>`，错误文案直接可展示。

新增命令时同时检查四件事：`invoke_handler` 注册、`AppBackend` 声明、`client.ts` 绑定、测试/文档。

### 4.3 事件

| 事件 | 载荷 | 用途 |
| --- | --- | --- |
| `projects-updated` | 无 | 扫描/项目变更后重新读取 |
| `projects-scan-failed` | `string` | 扫描失败提示 |
| `process-log` | `{ projectId, time, text, tone }` | 追加日志 |
| `process-state` | `{ projectId, status, port?, exitCode? }` | 更新运行状态 |
| `clipboard-updated` | `ClipboardItemWire[]` | 刷新剪切板 |
| `clipboard-pause-changed` | `boolean` | 同步暂停状态 |
| `clipboard-skipped` | `string` | 跳过大内容提示 |
| `clipboard-save-failed` | `string` | 保存失败提示 |
| `services-changed` | 无 | 停止服务后触发重扫 |
| `navigate-to` | `ViewId` | 通知/托盘打开指定页面 |
| `quit-requested` | 无 | 有托管服务时请求退出确认 |
| `quick-opened` | 无 | 面板打开后刷新数据 |

前端监听器必须在组件/Hook 卸载时注销；异步注册要在卸载后立即 `unlisten()`。

### 系统遥测与发布体积

- 概览与菜单栏硬件采样通过后台阻塞线程执行。两个窗口在短时间内的请求复用同一份快照，硬件采集与目录遍历在数据库锁之外。前端只在窗口可见时串行轮询，窗口恢复可见后立即刷新。
- Rust 构建生成压缩的 Yarn Classic 入口。项目需要离线备用 Yarn 时由选定的 Node 在内存中解压并执行原始 CLI。手工与 CI 发布统一使用 LZMA 压缩的 DMG，验证镜像后替换产物。

## 5. 数据与存储

数据目录：`~/Library/Application Support/com.dockyard.dev/`

```
dockyard.db                     SQLite 主库（WAL）
clipboard/                     剪切板图片文件
memos/                         备忘录 Markdown 导出
```

主要表：

| 表 | 内容 |
| --- | --- |
| `projects` | 项目、路径、命令、配置状态、忽略、置顶、自定义名 |
| `project_commands` | 项目快捷命令，外键指向 `projects` |
| `scan_roots` | 扫描根目录 |
| `settings` | 键值设置（主题、剪切板暂停、AI Key 等） |
| `clipboard_items` | 剪切板条目、去重键、固定状态、图片路径 |
| `reminders` | 提醒配置 JSON 与下次触发时间 |

迁移要求：

- schema 只增量演进，先 `CREATE TABLE IF NOT EXISTS`。
- 加列前用 `PRAGMA table_info` 检查，再 `ALTER TABLE ADD COLUMN`。
- 不删除用户表、不清空用户数据；如必须重建，先备份并说明。
- 连接统一启用 WAL、`busy_timeout = 5000`、`foreign_keys = ON`。

## 6. 安全与权限边界

### 6.1 项目与文件

- 扫描只读目录与 manifest；不执行脚本。
- 移除项目 = 数据库标记忽略；删除记录 = 删除 Dockyard 记录，不删除磁盘文件。
- 备忘录导出只写应用数据目录。

### 6.2 本地服务

- 使用固定路径 `/bin/ps`、`/usr/sbin/lsof` + 参数数组，不拼 shell。
- 用 macOS `libproc` 校验真实可执行文件、UID、PPID、微秒级启动时间。
- 停止前复核身份；SIGTERM 超时后必须用户再次确认才 SIGKILL。
- JS 启动器树只沿已识别的 npm/pnpm/yarn/Backpack 边界；其他类型仅停止选中的监听进程。
- 不终止编辑器、交互终端、PM2 守护进程或无法确认边界的父进程。
- 不要求 sudo，不启用 App Sandbox；权限不足时明确报错。

### 6.3 AI

- Key 只存 SQLite，前端只读 `configured` 布尔值。
- 只发送文件名清单与 `package.json` scripts/依赖摘要，不发送文件内容、路径环境变量或日志。
- 生成结果不自动执行；用户点击“采用”后才写入启动命令。

### 6.4 浏览器链接

- 只对经本地 HTTP 响应验证的回环地址提供浏览器入口。
- 纯 TCP、未验证 HTTPS、仅局域网监听仍展示，但不生成猜测链接。

## 7. 样式架构

```
tokens.css      设计变量 + 深/浅/系统主题
base.css        重置、字体、滚动条、焦点
layout.css      应用外壳、侧栏、标题栏、通用 view
components.css  按钮、输入、对话框、Toast 等共享控件
pages/*.css     各页面专属样式
panel.css       菜单栏面板
motion.css      全局主题过渡（必须最后）
```

所有视觉值优先来自 token；新颜色必须覆盖深色、浅色和跟随系统三种情况。组件样式优先复用 `components.css`，页面差异用页面前缀限定，避免全局污染。

## 8. 已知边界

以下限制是当前设计的一部分，不要在没有实现和验证时写成“已支持”：

- 备忘录仍是内存原型，重启前需手动导出。
- “保留服务并退出”受 stdout/stderr 管道限制，子进程可能因 EPIPE/SIGPIPE 退出。
- AI 为单轮生成，无流式/多轮；采用后只覆盖启动命令。
- 备份导出、开机自启、运行状态系统通知、默认编辑器切换未实现。
- 扫描根目录只增不能移除；扫描失败不会单独标记根目录。
- 剪切板文件链接只记录单个文件；固定排序回收规则与 PRD 有偏差。
- 服务分类中仅 Node 与 Python 做了真实端到端；其他类型主要靠解析/排除单测。
- 未启用 App Sandbox；系统权限与进程可见性仍受 macOS 限制。

