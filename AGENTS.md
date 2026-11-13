# AGENTS.md

本文件适用于 Dockyard 仓库的全部目录。任何 AI 工具或开发者在本仓库新增、修改功能前，都应先读本文件，再按需阅读：

- `README.md`：当前已实现能力、已知限制与运行/测试/打包命令。
- `docs/PRD.md`：产品范围、非目标与验收口径。
- `docs/ARCHITECTURE.md`：运行时架构、数据流、存储与事件契约。
- `docs/DEVELOPMENT.md`：逐项编码规范、模板与功能开发清单。
- `docs/ServiceMonitoringValidation.md`：本地服务监控的安全边界与验收记录。

如果代码、README 与本文档冲突，以代码的实际行为为准，并在同一次改动中修正文档。

## 项目是什么

Dockyard 是一个 **macOS 本地开发者工作台**：集中管理本地项目、托管 Dev 进程、查看日志与端口、扫描本机监听服务，并提供剪切板历史、备忘录、通知提醒和菜单栏快捷面板。

技术形态：

- 前端：React 19 + TypeScript（strict）+ Vite 7 + Radix UI + lucide-react。
- 后端：Tauri 2 + Rust + SQLite（`rusqlite`，WAL）。
- 目标平台：macOS。窗口最小尺寸 `900 × 600`，主窗口默认隐藏，仅驻留菜单栏。
- 浏览器模式：`pnpm dev` 下用 `src/data/seed.ts` 的模拟数据展示原型，仅用于 UI 回归；Tauri 内自动切换真实后端。

## 产品红线（不可违反）

1. **不修改、不删除用户项目文件。** 移除项目只删除/忽略 Dockyard 的记录；“删除应用记录”也不碰磁盘目录。
2. **不自动执行扫描结果。** 扫描只识别，不安装依赖、不跑脚本、不自动修复环境；只有用户显式点击才启动命令。
3. **区分进程存活与服务就绪。** 端口存在不等于 Dockyard 托管进程存活；不要用端口猜测项目或进程状态。
4. **本地优先。** 不引入账号、云同步、遥测或远程上传。唯一外部网络请求是用户显式配置的 DeepSeek 命令建议。
5. **AI 数据最小化。** 只发送文件名清单与 `package.json` 摘要，不发送文件内容；Key 只保存在本机 SQLite，前端只能读到“是否已配置”。
6. **不假装支持。** 浏览器模式、权限不足、后端失败、功能未实现时都要明确说明，不得用模拟数据或空列表掩盖失败。
7. **安全停止。** 停止服务前必须复核 UID、可执行文件与启动时间；不得使用 `sudo`、`pkill`、`killall` 或无边界进程组信号。
8. **后台工作克制。** 不做持续项目目录监听；轮询只在页面需要时运行，离开页面或窗口不可见时降频/停止。
9. **数据只在应用目录。** 应用数据位于 `~/Library/Application Support/com.dockyard.dev/`；备忘录导出只写该目录下的 `memos/`。
10. **保持原生桌面观感。** 紧凑、克制、浅深色都可读；不要引入浏览器式大圆角卡片、营销页布局或第二套视觉语言。

## 领域不变量

这些规则已经体现在现有功能中，新增相关能力时必须延续：

- **项目发现**：只扫描根目录自身与直接子目录；识别 `package.json` + `scripts.dev`；不递归、不执行脚本。`node_modules` 第一层非空才自动可运行。
- **项目命名**：默认显示文件夹名；自定义名只影响 Dockyard 列表，不重命名磁盘目录；留空恢复默认；扫描、忽略恢复、重启都保留自定义名。
- **项目运行**：每个项目只托管一个实例；默认 Dev 不被快捷命令覆盖；多行命令在同一个 `zsh -lic` 会话执行；按 `.nvmrc` 选 Node，显式 `nvm use` 优先；日志上限 2000 行。
- **项目状态**：`running / starting / stopping / stopped / unmanaged` 与“待配置”是不同概念；端口只作摘要，真实服务信息在“本地服务”页。
- **剪切板**：5 条固定 + 10 条最近；内容去重；暂停状态持久化且恢复后不补采；文本、≤2 MiB 图片、单个文件链接；图片经 `asset://` 读取。
- **本地服务**：区分监听进程与 JS 启动器；默认停止已确认的项目树，详情可“仅停止监听进程”；启动器残留显示为“监听已停止 · 启动器仍运行”；SIGKILL 必须二次确认。
- **提醒**：支持一次性、间隔、每天、每周、月初/月末工作日；可选系统通知、置顶弹窗或两者；后台最长 1 小时检查一次；完全退出期间暂停，重开后每项最多补发一次。内置假期数据目前只覆盖 2026、2027，新年份公布后更新 `src-tauri/src/reminders/schedule.rs`。
- **窗口生命周期**：启动只显示菜单栏；关闭主窗口仅隐藏；有托管服务时退出需确认停止/保留；菜单栏面板失焦或 Esc 隐藏。
- **数据边界**：`dockyard.db`、`clipboard/`、`memos/` 均在应用数据目录；删除记录不删除磁盘项目；备份导出尚未实现。

## 常用命令

```bash
pnpm install
pnpm dev                 # 浏览器原型，http://127.0.0.1:5173
pnpm tauri dev           # 真实桌面应用（Rust 1.77+）
pnpm build               # tsc -b + vite build，提交前至少跑一次
pnpm tauri build         # 生成 .app / .dmg

cargo test --manifest-path src-tauri/Cargo.toml
```

浏览器回归测试需要先启动 `pnpm dev`，并默认使用 `/Applications/Microsoft Edge.app`（可用 `EDGE_PATH` 覆盖）：

```bash
pnpm test:ui
pnpm test:memo-ui
pnpm test:panel-ui
pnpm test:ai-ui
pnpm test:settings-ui
pnpm test:services-ui
pnpm test:services-stop

# 提醒测试从 dist 读取构建产物，先构建
pnpm build && node scripts/reminders-smoke.mjs
```

仓库没有 ESLint / Prettier 配置。不要为了“格式化”大面积重排无关文件；以 `tsc`、现有代码风格和测试为准。

## 仓库地图与依赖方向

```
src/
├── app/            应用外壳：全局状态、事件订阅、页面切换
├── features/       业务域：projects / services / clipboard / memos / reminders / panel / settings
├── components/     ui（无业务语义）/ layout（窗口级布局）/ feedback
├── hooks/          跨页面 Hook（主题、Toast）
├── lib/            backend 桥接、主题、路径、className 等框架无关工具
├── types/          前端领域类型
├── data/seed.ts    仅浏览器原型使用的模拟数据
└── styles/         分层 CSS

src-tauri/src/
├── lib.rs          AppState、命令注册、窗口/托盘生命周期
├── db.rs           SQLite schema、迁移与查询
├── models.rs       Rust ↔ 前端 DTO（serde camelCase）
├── scanner.rs      项目目录扫描
├── process.rs      托管进程、日志、端口与运行状态
├── project_commands.rs  项目脚本与快捷命令
├── clipboard.rs    系统剪切板轮询与持久化
├── preview.rs      图片预览边界
├── ai.rs           DeepSeek 命令建议
├── panel.rs        菜单栏悬浮面板定位/生命周期
├── services/       系统服务扫描、分类、身份校验与停止
└── reminders/      提醒排程、系统通知与弹窗
```

依赖只能从外层指向内层，禁止反向 import：

```
页面/组件 → 同域 hooks / components → lib/backend → Tauri command → Rust 模块 → SQLite / macOS API
```

具体规则：

- 页面组件（`XxxPage.tsx`）只做编排；业务 UI 放 `features/<域>/components/`，状态与副作用放 `features/<域>/hooks/`。
- `components/ui/` 只放无业务语义的基础控件；带“项目/服务/提醒”等语义的组件必须留在对应 feature。
- 跨页面复用达到两处以上再下沉到 `components/`、`hooks/` 或 `lib/`，不要提前抽象。
- 页面和组件不直接写 `invoke()`；新增后端能力优先加到 `src/lib/backend/client.ts` 与 `types.ts`。`services`、`reminders`、`useWorkspaceTheme` 的既有直连是历史例外，不要继续扩散。

## 前端规范

### TypeScript / React

- 遵循 `tsconfig.json`：`strict`、`noUnusedLocals`、`noUnusedParameters`、`verbatimModuleSyntax`。类型导入必须写 `import type`。
- 新页面默认导出（`export default function XxxPage`），其余新组件/Hook/工具使用命名导出，便于测试与重构；现有 `Sidebar`、`QuickPanelApp` 等默认导出是历史例外。
- Props 命名为 `XxxProps`；回调以 `onXxx` 命名，内部处理器以 `handleXxx` 命名（现有代码的局部简写可保留）。
- 不使用 `any`；外部数据用 `unknown` 并在边界收窄。避免无依据的 `as` 与非空断言。
- 状态只存真正需要驱动 UI 的最小数据；派生数据用普通计算或 `useMemo`，不要复制一份状态。
- `useEffect` 必须返回清理函数；异步回调要带 `active`/`mounted` 守卫，事件监听成对注册/注销。
- 高频 UI（项目卡片、日志行）使用稳定回调与 `memo`，避免单个状态变化导致整列表重渲染。
- 先保持简单：不要为一次性逻辑引入 Context、状态库、请求库或新的依赖。
- 用户可见文案使用中文（简体），标点与现有界面一致；标识符、命令名、事件名使用英文。

### 浏览器 / Tauri 双形态

- 通过 `isTauri` 或传入的 `backend?: AppBackend` 判断运行形态，不要在页面里探测 `window.__TAURI_INTERNALS__`。
- 浏览器原型可以模拟项目、剪切板、备忘录和提醒；**本地服务页不得回退到模拟数据**，必须提示“请在 Dockyard 桌面端查看服务”。
- 仅有桌面端可用的能力，在浏览器中要禁用入口并说明原因，不要静默失败。
- 新功能若需要真实后端，必须同时定义 `AppBackend` 方法、Rust command，并让页面在 `backend` 为空时有明确降级。

### 交互与可访问性

- 图标按钮必须有 `aria-label` 或可见文字；Radix 组件使用其语义角色，不要用 `div` 模拟按钮。
- 状态不能只靠颜色表达：圆点/颜色之外必须同时给出“运行中 / 启动中 / 未托管 / 待配置 / 未运行”等文字或 `title`。
- 保留全局 `:focus-visible` 轮廓；不要用 `outline: none` 去掉键盘焦点。
- 破坏性操作（移除、删除、强制停止）必须二次确认，确认按钮使用 `danger` 语义。
- 键盘快捷键尽量覆盖同类页面：搜索、新建、删除、Esc 关闭；新快捷键不得与系统级 `⌘` 组合冲突。
- 所有布局在 `900 × 600` 最小窗口下不得出现横向溢出；长路径、长命令必须截断或换行。

### 反馈与错误

- 轻量结果用 `notify(title, description?)`（`Notify` 类型）；标题简短，描述说明影响或下一步。
- 后端错误统一 `String(error)` 展示，不要把异常吞掉变成空状态。
- 表单行内错误放对应区域；页面级失败用提示条；Toast 不承载必须阅读的长文本。
- 加载中显示 `LoaderCircle` + 文案，按钮禁用；不要用不可见状态造成重复提交。

## 后端规范（Rust / Tauri）

- 每个模块只负责一件事；系统访问、数据库、DTO 不要混在 UI 命令里。
- Tauri command 返回 `Result<T, String>`；错误信息用中文并包含上下文，例如 `format!("读取项目列表失败：{error}")`。
- 所有跨前端 DTO 使用 `#[serde(rename_all = "camelCase")]`；前端字段与 Rust 字段逐项对齐。
- 数据库访问通过 `AppState.db` 的 `Mutex<Connection>`；锁内只做同步 DB 操作。不要在持锁时 `.await`，也不要在锁内做慢扫描。
- 需要等待系统命令、进程退出或大批扫描时使用 `tauri::async_runtime::spawn_blocking`；扫描/停止类操作必须串行化。
- 新增 command 必须同时：
  1. 在 `src-tauri/src/lib.rs` 的 `invoke_handler` 注册；
  2. 在 `src/lib/backend/types.ts` 的 `AppBackend` 声明；
  3. 在 `src/lib/backend/client.ts` 绑定；
  4. 需要跨窗口同步时定义事件并在 `events.ts` 暴露监听器。
- 数据库 schema 变更必须幂等、可迁移：先 `CREATE TABLE IF NOT EXISTS`，再用 `PRAGMA table_info` 检查后 `ALTER TABLE ADD COLUMN`；不得删除用户数据表或做破坏性迁移。
- 写入只允许应用数据目录；外部路径只读或通过系统 `open` 打开。不得替用户创建/修改项目文件。
- 扫描系统进程使用固定可执行文件路径 + 参数数组，不拼 shell 字符串；设置命令超时与输出上限。
- 停止服务前复核 UID、可执行文件、启动时间；目标集合在确认后固定，不追杀自动重启的新 PID。
- 生产代码避免新增 `unwrap()`/`expect()`；启动阶段的致命错误可以 `expect`，其余返回可读错误。
- 新逻辑优先写单元测试；涉及真实系统调用时，测试失败要明确报权限/环境原因，不能伪装成空结果。

## UI / CSS 规范

样式采用**手写语义类 + CSS 变量**，不是 Tailwind 工具类项目。虽然 `tokens.css` 引入了 Tailwind，现有界面全部使用语义类；页面中不要写 `flex p-4 text-sm` 这类工具类。

样式分层固定，`src/styles/index.css` 的导入顺序就是层叠顺序：

```
tokens.css → base.css → layout.css → components.css → pages/*.css → panel.css → motion.css
```

- 新页面样式放 `src/styles/pages/<page>.css`，并在 `index.css` 的页面段按合理顺序导入；`motion.css` 永远最后。
- 只使用 `tokens.css` 中的语义变量（`--surface`、`--text-secondary`、`--accent`、`--red`、`--amber`、`--border-control` 等）。不要新增散落的十六进制颜色。
- 新颜色必须同时补齐三处：`:root` 深色、`:root[data-theme="light"]`、`@media (prefers-color-scheme: light) :root[data-theme="system"]`。
- 颜色语义固定：强调/运行为绿 `--accent`，危险/停止/删除为 `--red`，注意/待配置/启动器残留为 `--amber`，进行中/信息为 `--blue`，中性为灰阶。
- 输入框和可选控件使用 `--border-control` 保证 3:1 可辨认边界；焦点态使用 `--accent` + `--accent-soft`。
- 类名使用 kebab-case；页面级类加页面前缀（如 `.services-view .services-toolbar`），共享控件用 `.button`、`.icon-button`、`.dialog-*` 等通用名。
- 保持现有紧凑密度：正文 13px，常见 UI 文本 10–12px，页面标题 19px 左右；不要整体放大。
- 现有 CSS 是“每条规则一行”的紧凑格式；修改时跟随所在文件，不整体重排。
- 过渡 0.15–0.25s，只过渡颜色/背景/边框/位移；不要新增影响布局的动画。
- 主窗口和菜单栏面板共用 token、状态点、动作配色；新增状态必须在 `src/features/projects/projectStatus.ts` 或对应 feature 的 model 中统一判定。

## 常用基础组件

优先复用，不要复制：

- `Button`：`primary | secondary | ghost | danger | danger-soft | run`，`sm | md | icon`。
- `IconButton`：仅图标按钮，必须传 `label`。
- `Modal` / `ConfirmDialog`：Radix 对话框；破坏性操作优先 `ConfirmDialog`。
- `ToastStack` + `useToasts`：全局轻提示。
- `EmptyState`、`FieldLabel`、`LogText`、`ProjectMark`、`ProjectStatusLabel`。
- Radix：`DropdownMenu`、`Tabs`、`Switch`、`Tooltip`、`AlertDialog`；图标统一 `lucide-react`。

不要引入新的 UI 组件库、图标库或 CSS-in-JS。新增依赖前先确认现有依赖无法完成，并在 PR/说明中给出理由。

## 新增功能的固定流程

1. **对齐范围**：查 `docs/PRD.md` 的“非目标”，确认不是云同步、自动安装、跨平台等明确不做的事。
2. **定类型**：领域类型放 `src/types/`；后端 DTO 放 `src-tauri/src/models.rs` 或对应模块，字段 camelCase 对齐。
3. **搭 feature**：新建 `src/features/<域>/`，页面只编排，细节拆到 `components/` 与 `hooks/`。
4. **接后端**：`AppBackend` → `client.ts` → Rust command → `invoke_handler`；必要时加事件。
5. **落样式**：先补 token，再写页面 CSS 并更新 `index.css` 导入。
6. **接导航**：新页面同时更新 `ViewId`、`Sidebar`、`Workspace`；若菜单栏也要入口，更新 `QuickPanelApp` 与对应 Panel 组件。
7. **补降级**：浏览器模式明确提示/模拟；原生失败明确报错，不伪装成功。
8. **写测试**：Rust 逻辑单测 + 受影响的 Playwright 冒烟；新增脚本只放测试 IPC，不进入生产包。
9. **同步文档**：更新 `README.md` 的“已实现/尚未实现”和测试命令；安全相关改动补 `docs/ServiceMonitoringValidation.md`。
10. **验证**：至少 `pnpm build`；改 Rust 必须跑 `cargo test`；改 UI 跑对应冒烟。

## 验证矩阵

| 改动 | 最低验证 |
| --- | --- |
| 纯 TypeScript / React | `pnpm build` |
| 页面布局或交互 | `pnpm build` + 对应 `pnpm test:*`（先 `pnpm dev`） |
| Rust 业务逻辑 | `cargo test --manifest-path src-tauri/Cargo.toml` |
| Rust + 前端契约 | Rust 测试 + `pnpm build` + 相关浏览器冒烟 |
| 系统进程/权限相关 | 完整 Rust 测试；真实 macOS 环境；失败时明确说明沙箱/权限限制 |
| 提醒排程 | `cargo test ... --lib reminders` + `pnpm build && node scripts/reminders-smoke.mjs` |
| 打包/图标/权限 | `pnpm tauri build`，检查 `.app` 与签名结果 |

真实系统扫描测试在受限开发沙箱中可能因 `Operation not permitted` 失败。这是环境限制，不是把结果改成空列表的理由；必须在说明中区分“测试环境受限”和“功能失败”。

## 文档同步要求

- 新增真实能力：更新 `README.md` 的“当前已实现的真实能力”。
- 新增限制或未完成项：更新“尚未实现”，不要把未验证能力写成已完成。
- 架构级改动（新窗口、新事件、新表、新安全边界）：更新 `docs/ARCHITECTURE.md`。
- 规范级改动（目录、命名、流程、验证方式）：更新 `docs/DEVELOPMENT.md` 与本文件。
- 涉及系统权限、进程终止、数据外发的改动：补充验证记录与失败边界。
- 不要只改代码不改文档；文档中的命令、路径、字段名必须能在仓库中找到。

## 常见错误（务必避免）

- 在 `Workspace` 里直接写业务逻辑，导致页面越来越难拆。
- 把带业务语义的组件塞进 `components/ui/`。
- 新增页面却忘记 `ViewId`、侧栏或 `Workspace` 映射。
- 持数据库锁调用 `project_dtos`、扫描或 `.await`，造成自锁/卡死。
- 在浏览器里用模拟服务填充“本地服务”，制造功能已实现的错觉。
- 用端口存在推断 Dockyard 托管状态，或按相似路径猜测并停止进程。
- 绕过身份复核直接 `kill`，或扩大到 shell/编辑器/PM2 父进程。
- 在 `README` 写“已实现”，但只在浏览器原型中可用。
- 新增颜色只改深色主题，浅色主题不可读。
- 用 Tailwind 工具类另起一套样式，破坏现有 token/层级。
- 把测试专用 IPC、fixture 或 mock 注入生产代码。
- 未确认范围就引入新依赖、重构目录或重排无关代码。

## 提交与协作

- 未经用户明确要求，不要 `git commit`、创建分支或推送。
- 提交信息沿用现有风格：`feat: 中文描述`、`fix(ai): 中文描述`、`fix: 中文描述`，聚焦一件事。
- 改动保持最小、聚焦、可回滚；不要顺手修复无关问题，但可以在最终说明中指出。
- 最终说明要写清：改了什么、验证了什么、还有什么未验证或受环境限制。

