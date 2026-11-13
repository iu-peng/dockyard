# Dockyard 开发规范

> 本文是 `AGENTS.md` 的展开版，面向具体编码。若两者冲突，以根目录 `AGENTS.md` 的产品红线为准，并同步修正两份文档。

## 1. 环境与命令

要求：

- macOS（Apple Silicon 或 Intel）。
- Node.js + pnpm。
- Rust 1.77.2+（`src-tauri/Cargo.toml`）。
- 浏览器回归使用 Microsoft Edge；可用 `EDGE_PATH` 指向其他 Chromium。

```bash
pnpm install
pnpm dev
pnpm tauri dev
pnpm build
pnpm tauri build
cargo test --manifest-path src-tauri/Cargo.toml
```

没有 ESLint / Prettier。不要新增格式化工具或对无关文件做批量格式化。

## 2. 文件与命名

| 类型 | 规则 | 示例 |
| --- | --- | --- |
| 页面 | `features/<域>/<域>Page.tsx`，默认导出 | `ProjectsPage.tsx` |
| 业务组件 | `features/<域>/components/PascalCase.tsx`，命名导出 | `ProjectCard.tsx` |
| 页面 Hook | `features/<域>/hooks/useXxx.ts` | `useProjectActions.ts` |
| 领域模型 | `features/<域>/<域>Model.ts` 或 `reminders.ts` | `servicesModel.ts` |
| 通用组件 | `components/ui/PascalCase.tsx` | `Button.tsx` |
| 工具 | `lib/camelCase.ts` | `paths.ts`、`cn.ts` |
| 样式 | `styles/pages/<page>.css` | `projects.css` |
| Rust 模块 | `src-tauri/src/snake_case.rs` | `project_commands.rs` |
| Rust command | `snake_case` | `save_run_command` |
| Tauri 事件 | `kebab-case` | `process-state` |
| CSS 类 | `kebab-case`，页面前缀 | `.services-toolbar` |

命名语义：

- `onXxx`：外部传入的回调 prop。
- `handleXxx`：组件内部事件处理器。
- `setXxx`：状态 setter。
- `isXxx` / `hasXxx` / `canXxx`：布尔判断。
- `XxxDto`：Rust 输出给前端的结构。
- `XxxWire`：需要在前端转换的原始传输结构（如剪切板）。

## 3. React / TypeScript 模板

### 3.1 新页面

```tsx
import type { Notify } from '../../types'
import { useExample } from './hooks/useExample'
import { ExampleDetail } from './components/ExampleDetail'

export interface ExamplePageProps {
  notify: Notify
  backend?: import('../../lib/backend').AppBackend
}

/** 示例页：列表 + 详情，所有副作用在 useExample 中。 */
export default function ExamplePage({ notify, backend }: ExamplePageProps) {
  const state = useExample({ notify, backend })

  return (
    <section className="view example-view">
      <header className="view-header">
        <div><span className="eyebrow">EXAMPLE</span><h1>示例</h1><p>一句话说明这个页面解决什么问题。</p></div>
      </header>
      <div className="example-workspace">
        {/* 列表与详情 */}
      </div>
    </section>
  )
}
```

接入步骤：

1. `src/types/app.ts` 的 `ViewId` 增加页面 ID。
2. `src/components/layout/Sidebar.tsx` 增加导航项与图标。
3. `src/app/Workspace.tsx` 增加分支并传递所需状态。
4. `src/styles/pages/<page>.css` 写样式，并在 `src/styles/index.css` 导入。
5. 如果菜单栏也要入口，更新 `src/features/panel/QuickPanelApp.tsx` 与对应 `PanelXxx`。

### 3.2 Hook 模板

```tsx
import { useCallback, useEffect, useState } from 'react'
import type { Notify } from '../../../types'

export function useExample({ notify }: { notify: Notify }) {
  const [items, setItems] = useState<string[]>([])
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      // 调用 backend；不存在时保持浏览器降级
    } catch (error) {
      notify('读取失败', String(error))
    } finally {
      setLoading(false)
    }
  }, [notify])

  useEffect(() => {
    let active = true
    void load().then(() => { if (!active) return })
    return () => { active = false }
  }, [load])

  return { items, setItems, loading, load }
}
```

要求：

- 异步 effect 用 `active`/`mounted` 守卫，卸载后不 setState。
- 事件监听返回的 `unlisten` 必须在 cleanup 中调用。
- 回调依赖完整，避免闭包读到旧状态；高频列表用 `memo` + 稳定回调。

### 3.3 表单与对话框

- 对话框优先用 `Modal`，破坏性确认用 `ConfirmDialog`。
- 输入使用 `.text-input`、`.command-input`、`.search-field` 等既有类。
- 每个输入有 `FieldLabel` 或 `aria-label`；错误放在字段附近，不只弹 Toast。
- 提交中禁用按钮并显示 `LoaderCircle`；成功后关闭对话框并 `notify`。

## 4. 后端接入模板

### 4.1 前端契约

```ts
// src/lib/backend/types.ts
export interface AppBackend {
  // ...
  getExample: (id: string) => Promise<ExampleItem>
  saveExample: (id: string, value: string) => Promise<ExampleItem[]>
}

// src/lib/backend/client.ts
getExample: (id) => invoke<ExampleItem>('get_example', { id }),
saveExample: (id, value) => invoke<ExampleItem[]>('save_example', { id, value }),
```

### 4.2 Rust command

```rust
#[tauri::command]
fn save_example(app: AppHandle, id: String, value: String) -> Result<Vec<ProjectDto>, String> {
    if value.trim().is_empty() {
        return Err("内容不能为空。".to_string());
    }
    {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(|_| "无法锁定数据库。".to_string())?;
        db::save_example(&conn, &id, value.trim())?;
    }
    let projects = project_dtos(&app)?;
    let _ = app.emit("example-updated", ());
    Ok(projects)
}
```

注册：

```rust
tauri::generate_handler![
    // ...
    get_example,
    save_example,
]
```

### 4.3 DB 迁移

```rust
let has_column = {
    let mut statement = conn.prepare("PRAGMA table_info(example_table)")
        .map_err(|error| db_error("读取表结构失败", error))?;
    let columns = statement.query_map([], |row| row.get::<_, String>(1))
        .map_err(|error| db_error("读取表结构失败", error))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| db_error("解析表结构失败", error))?;
    columns.iter().any(|column| column == "new_column")
};
if !has_column {
    conn.execute("ALTER TABLE example_table ADD COLUMN new_column TEXT", [])
        .map_err(|error| db_error("迁移 new_column 失败", error))?;
}
```

要求：

- 先 `CREATE TABLE IF NOT EXISTS`，再加列。
- 每个迁移可重复执行。
- 不删除表、不 `DROP COLUMN`、不清空用户数据。
- 写入时间统一用 `db::now()`（RFC 3339）。

### 4.4 事件

后端：

```rust
let _ = app.emit("example-updated", ());
```

前端：

```ts
export function onExampleUpdated(callback: () => void) {
  return listen('example-updated', callback)
}
```

- 事件名 kebab-case；载荷用可序列化 DTO。
- 监听注册在 `App.tsx` 或页面 Hook 中，卸载必须注销。
- 不要用事件替代请求/响应；事件用于跨窗口或异步状态同步。

## 5. Rust 代码规范

- `Result<T, String>` 是命令边界；内部模块可以返回更具体的错误，但最终转成可展示中文。
- 错误格式：`format!("{动作}失败：{error}")`，不要只返回底层英文。
- 不在生产路径新增 `unwrap()`/`expect()`；启动致命错误除外。
- 锁范围尽量小；需要返回 DTO 时先 `drop(state)`。
- 慢操作（扫描、等待子进程、HTTP 探测）必须 `spawn_blocking`，并设置超时/输出上限。
- 系统命令使用固定路径与参数数组，禁止 `sh -c` 拼接扫描命令。
- 处理进程时必须校验身份；不要按名称或端口猜测。
- 新逻辑写 `#[cfg(test)]` 单测；涉及真实系统调用的测试要可解释失败。
- 注释只解释“为什么”，不要复述代码；中文注释与现有风格一致。

## 6. CSS / 视觉规范

### 6.1 变量

优先使用：

```css
/* 背景 */
var(--bg) var(--window) var(--sidebar) var(--surface) var(--surface-raised)
var(--surface-hover) var(--surface-soft)

/* 边框 */
var(--border) var(--border-soft) var(--border-control)

/* 文本 */
var(--text) var(--text-secondary) var(--muted)

/* 语义 */
var(--accent) var(--accent-strong) var(--accent-ink) var(--accent-soft)
var(--blue) var(--red) var(--amber)

/* 日志 */
var(--log-bg) var(--log-border) var(--log-text) var(--log-dim)
var(--log-command) var(--log-accent)
```

新增颜色时必须同时写入三处主题块。仅允许少量结构性固定色（如 macOS 交通灯、白色 switch thumb）。

### 6.2 命名与作用域

- 通用控件：`.button`、`.icon-button`、`.search-field`、`.dialog-*`、`.toast-*`。
- 页面：`.projects-view`、`.services-view`、`.memos-view`、`.settings-view` 等根类。
- 页面内元素加前缀：`.services-view .services-toolbar`，避免影响其他页。
- 状态类：`.is-running`、`.is-busy`、`.is-attention`、`.is-config`、`.is-idle`。
- 避免内联样式；动态尺寸/坐标可用 CSS 变量或少量 `style`。

### 6.3 布局与密度

- 主窗口最小 `900 × 600`；页面根用 `.view`，头部 `.view-header`，内容区负责滚动。
- 项目/服务卡片网格用 `repeat(auto-fill, minmax(296px, 1fr))` 的紧凑间距（约 7px）。
- 右侧详情面板宽约 345px，绝对定位在内容区右侧；新增页面保持一致交互。
- 中文正文不要小于 10px；关键操作文案 11–12px；页面标题约 19px。
- 长路径/命令使用 `overflow-wrap: anywhere`、`text-overflow: ellipsis` 或横向滚动，不撑破布局。

### 6.4 状态与颜色

| 状态 | 颜色 | 文案 |
| --- | --- | --- |
| 运行中 | 绿 `--accent` | 运行中 · :端口 |
| 启动中/停止中 | 蓝 `--blue` | 启动中 / 停止中 |
| 未托管/启动器残留 | 琥珀 `--amber` | 未托管 / 监听已停止 · 启动器仍运行 |
| 待配置 | 琥珀 `--amber` | 待配置 |
| 未运行 | 灰 `--muted` | 未运行 |
| 危险操作 | 红 `--red` | 停止 / 删除 |

状态必须同时有文字或 `title`，不能只靠圆点颜色。

## 7. 交互与文案

- 中文界面，语气克制、直接、可执行；避免“可能/也许”掩盖未知状态。
- 按钮用动词：`运行 Dev`、`停止`、`重新扫描`、`保存命令`、`仅从这里移除`。
- 确认框说明后果与不做什么，例如“只会从 Dockyard 移除并忽略此路径，不会删除或修改磁盘中的任何项目文件。”
- 未知状态写“未知/无法读取”，不要猜项目名或端口。
- Toast 标题 4–12 字，描述补充影响；同一次失败不要同时弹多个。
- 禁用态要有原因（`title` 或旁边说明），不要只变灰。

## 8. 测试规范

### 8.1 Rust

- 业务逻辑单元测试与实现同文件 `#[cfg(test)] mod tests`；服务扫描大型测试放 `services/tests.rs`。
- 测试名称描述行为，例如 `rejects_reused_pid`、`keeps_unknown_services_stoppable_false`。
- 真实进程/HTTP 测试要清理子进程；失败时不留后台服务。
- 不要为了让测试通过而把权限错误伪装成空列表。

### 8.2 Playwright 冒烟

- 脚本放 `scripts/*-smoke.mjs`，使用 `playwright-core` + Edge。
- 新脚本优先通过 `page.addInitScript()` 注入 `window.__TAURI_INTERNALS__` 模拟 IPC；测试专用模拟不得进入 `src/`。
- 断言用户可见行为（角色、文案、布局、类名），不要只断言内部状态。
- 收集 `pageerror`，结束时断言为空；失败时保留截图到 `artifacts/`（已被 gitignore）。
- 需要构建产物的脚本（如提醒）从 `dist/` 读取；需要 dev server 的脚本先 `pnpm dev`。
- 新脚本要加 `package.json` 的 `test:*` 命令，并更新 README 测试段。

### 8.3 手工验证

- `pnpm tauri dev` 下验证真实窗口、菜单栏、通知、Finder/浏览器打开、复制、停止确认。
- 修改窗口/面板布局时至少在 900×600 与 1440×900 两个尺寸检查。
- 修改主题时检查深色、浅色、跟随系统三态。

## 9. Definition of Done

一个功能完成需要同时满足：

- [ ] 行为符合 PRD 与 `AGENTS.md` 产品红线。
- [ ] 页面只编排，逻辑在 Hook/组件/后端模块中。
- [ ] 浏览器与 Tauri 两种形态都有明确行为，没有假装支持。
- [ ] 错误、空状态、加载态、权限不足都有可读反馈。
- [ ] 深色/浅色主题都可读，900×600 不溢出。
- [ ] 破坏性操作有确认，状态不只靠颜色。
- [ ] 新后端能力已注册 command、前端契约、必要时事件。
- [ ] 数据库变更幂等、可迁移、不破坏用户数据。
- [ ] `pnpm build` 通过；改 Rust 跑 `cargo test`；改 UI 跑对应冒烟。
- [ ] README 的“已实现/尚未实现”同步；安全相关补验证记录。
- [ ] 没有提交测试专用 mock、fixture、临时文件或构建产物。

## 10. Git 与协作

- 默认不创建分支、不提交、不推送，除非用户明确要求。
- 提交信息风格：`feat: 中文描述`、`fix(scope): 中文描述`、`docs: 中文描述`。
- 一次提交只做一件事；不夹带无关格式化、依赖升级或重构。
- 遇到既有失败测试，先判断是否与本次改动相关；无关问题在最终说明中指出，不擅自修复。

