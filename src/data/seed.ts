import type { ClipboardItem, Memo, Project } from '../types'

export const initialProjects: Project[] = [
  {
    id: 'atlas', name: 'Atlas Dashboard', path: '~/Develop/products/atlas', kind: 'Web', initials: 'AT', tone: 'mint',
    command: 'pnpm dev', packageManager: 'pnpm', status: 'running', runnable: true, manual: false, port: 3000, updated: '今天 14:32',
  },
  {
    id: 'relay', name: 'Relay API', path: '~/Develop/services/relay', kind: 'API', initials: 'RE', tone: 'blue',
    command: 'npm run dev', packageManager: 'npm', status: 'running', runnable: true, manual: false, port: 4100, updated: '今天 13:08',
  },
  {
    id: 'mellow', name: 'Mellow H5', path: '~/Develop/campaigns/mellow', kind: 'H5', initials: 'ME', tone: 'amber',
    command: 'nvm use 16\nnpm run dev', packageManager: 'npm · Node 16', status: 'stopped', runnable: true, manual: true, updated: '昨天 19:42',
  },
  {
    id: 'orbit', name: 'Orbit Mobile', path: '~/Develop/products/orbit', kind: 'RN', initials: 'OR', tone: 'violet',
    command: 'npx react-native start', packageManager: 'pnpm', status: 'stopped', runnable: true, manual: true, updated: '周二 11:20',
  },
  {
    id: 'minimart', name: 'Mini Mart', path: '~/Develop/labs/mini-mart', kind: '小程序', initials: 'MM', tone: 'rose',
    command: '', packageManager: 'npm', status: 'stopped', runnable: false, manual: false,
    issue: 'node_modules 为空，尚未配置启动命令', updated: '周一 17:16',
  },
  {
    id: 'fieldnotes', name: 'Field Notes', path: '~/Develop/sites/field-notes', kind: '文档', initials: 'FN', tone: 'slate',
    command: 'pnpm dev', packageManager: 'pnpm', status: 'stopped', runnable: true, manual: false, updated: '10 月 28 日',
  },
]

export const initialClipboard: ClipboardItem[] = [
  { id: 'c1', kind: 'text', content: 'pnpm --filter @atlas/web dev', source: 'Terminal', time: '14:28', pinned: true, meta: '命令' },
  { id: 'c2', kind: 'file', content: 'Dockyard-架构草图.excalidraw', source: 'Finder', time: '13:54', pinned: true, path: '~/Design/Dockyard-架构草图.excalidraw', meta: '文件链接' },
  { id: 'c3', kind: 'text', content: '把运行状态与端口状态分开，不让“进程存活”误导为“服务已就绪”。', source: 'Craft', time: '14:42', pinned: false, meta: '42 个字符' },
  { id: 'c4', kind: 'image', content: '界面配色参考', source: 'Arc', time: '14:16', pinned: false, meta: 'PNG · 684 KB' },
  { id: 'c5', kind: 'file', content: 'release-notes.md', source: 'Xcode', time: '13:48', pinned: false, path: '~/Develop/docs/release-notes.md', meta: 'Markdown · 18 KB' },
  { id: 'c6', kind: 'text', content: 'https://localhost:3000/settings', source: 'Arc', time: '12:30', pinned: false, meta: '链接' },
  { id: 'c7', kind: 'text', content: 'DY_DATA_DIR="$HOME/Library/Application Support/Dockyard"', source: 'VS Code', time: '11:05', pinned: false, meta: '环境变量' },
]

export const initialMemos: Memo[] = [
  { id: 'm1', title: 'Dockyard 第一版原则', body: '保持轻量，不做持续目录监听。\n运行状态与服务就绪状态分开。\n所有磁盘操作都必须显式，移除项目不影响源文件。', updated: '刚刚', updatedAt: 1_760_000_000_000, pinned: true, pinnedAt: 1_760_000_000_000 },
  { id: 'm2', title: 'Atlas 本地调试', body: '账号：developer@example.test\n端口：3000\nAPI：http://localhost:4100\n\n如果 4100 被占用，先检查 Relay API 是否已经运行。', updated: '今天 11:24', updatedAt: 1_759_960_000_000 },
  { id: 'm3', title: '发布前检查', body: '□ 检查数据目录备份\n□ 验证 nvm 多行命令\n□ 验证暂停剪切板在重启后保持\n□ 验证移除项目不会修改源文件', updated: '昨天 18:09', updatedAt: 1_759_900_000_000, pinned: true, pinnedAt: 1_759_900_000_000 },
]

export const initialLogs = [
  { time: '14:32:01', text: 'pnpm dev', tone: 'command' },
  { time: '14:32:02', text: 'VITE v7.1.4  ready in 284 ms', tone: 'muted' },
  { time: '14:32:02', text: '➜  Local:   http://localhost:3000/', tone: 'success' },
  { time: '14:32:02', text: '➜  Network: http://192.168.1.12:3000/', tone: 'muted' },
  { time: '14:32:08', text: 'Atlas workspace loaded · 12 modules', tone: 'muted' },
]
