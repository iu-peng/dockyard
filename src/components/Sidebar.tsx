import { Clipboard, FolderKanban, HardDrive, NotebookPen, Radio, Pause, Play, Settings, Sun, Moon, Monitor } from 'lucide-react'
import * as Switch from '@radix-ui/react-switch'
import type { Theme, ViewId } from '../types'
import { cn } from './ui'

const navigation = [
  { id: 'projects' as const, label: '项目管理', icon: FolderKanban },
  { id: 'services' as const, label: '本地服务', icon: Radio },
  { id: 'clipboard' as const, label: '剪切板', icon: Clipboard },
  { id: 'memos' as const, label: '备忘录', icon: NotebookPen },
]

export function BrandMark({ small = false }: { small?: boolean }) {
  return (
    <span className={cn('brand-mark', small && 'brand-mark-small')} aria-hidden="true">
      <svg viewBox="36 48 186 174" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <path d="M128 53C135 53 140 57 147 61L207 96C217 102 217 113 207 119L147 155C135 162 121 162 109 155L49 119C39 113 39 102 49 96L109 61C116 57 121 53 128 53Z" fill="currentColor" stroke="none" />
        <path d="M51 158L110 195Q128 207 146 195L205 158" strokeWidth="20" />
      </svg>
    </span>
  )
}

export default function Sidebar({ view, onViewChange, runningCount, clipboardPaused, onClipboardPause, theme, onThemeChange }: {
  theme: Theme
  onThemeChange: (theme: Theme) => void
  view: ViewId
  onViewChange: (view: ViewId) => void
  runningCount: number
  clipboardPaused: boolean
  onClipboardPause: (paused: boolean) => void
}) {
  return (
    <aside className="sidebar">
      <div className="sidebar-brand"><BrandMark /><div><strong>Dockyard</strong><span>LOCAL WORKSPACE</span></div></div>
      <div className="workspace-switcher">
        <span className="workspace-avatar">D</span>
        <div><strong>我的开发工作区</strong><span>此 Mac · 本地数据</span></div>
        <span className="online-dot" />
      </div>
      <nav className="sidebar-nav" aria-label="主导航">
        <span className="nav-section-label">工作区</span>
        {navigation.map((item) => (
          <button key={item.id} className={cn('nav-item', view === item.id && 'active')} onClick={() => onViewChange(item.id)} aria-current={view === item.id ? 'page' : undefined}>
            <item.icon size={17} strokeWidth={1.8} />
            <span>{item.label}</span>
            {item.id === 'projects' && runningCount > 0 && <span className="nav-count">{runningCount}</span>}
            {item.id === 'clipboard' && clipboardPaused && <span className="paused-dot" title="剪切板已暂停" />}
          </button>
        ))}
      </nav>
      <div className="sidebar-spacer" />
      <div className="clipboard-quick-control">
        <span className="quick-control-icon">{clipboardPaused ? <Pause size={15} /> : <Clipboard size={15} />}</span>
        <div><strong>剪切板记录</strong><span>{clipboardPaused ? '已暂停采集' : '正在记录'}</span></div>
        <Switch.Root className="switch-root" checked={!clipboardPaused} onCheckedChange={(checked) => onClipboardPause(!checked)} aria-label="剪切板记录开关">
          <Switch.Thumb className="switch-thumb" />
        </Switch.Root>
      </div>
      <div className="sidebar-theme" role="group" aria-label="外观主题">
        {([{ value: 'light', label: '浅色', icon: Sun }, { value: 'dark', label: '深色', icon: Moon }, { value: 'system', label: '跟随系统', icon: Monitor }] as const).map(({ value, label, icon: Icon }) =>
          <button key={value} aria-label={label} title={label} aria-pressed={theme === value} onClick={() => onThemeChange(value)}><Icon size={14} /><span>{label}</span></button>
        )}
      </div>
      <button className={cn('nav-item settings-link', view === 'settings' && 'active')} onClick={() => onViewChange('settings')}>
        <Settings size={17} strokeWidth={1.8} /><span>设置</span><kbd>⌘,</kbd>
      </button>
      <div className="storage-note"><HardDrive size={13} /><span>数据仅保存在此 Mac</span><Play size={10} fill="currentColor" /></div>
    </aside>
  )
}
