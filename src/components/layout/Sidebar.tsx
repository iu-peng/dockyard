import { Bell, Clipboard, FolderKanban, HardDrive, Monitor, Moon, NotebookPen, Pause, Play, Radio, Settings, Sun } from 'lucide-react'
import * as Switch from '@radix-ui/react-switch'
import { cn } from '../../lib/cn'
import type { Theme, ViewId } from '../../types'
import { BrandMark } from './BrandMark'

const navigation = [
  { id: 'projects' as const, label: '项目管理', icon: FolderKanban },
  { id: 'services' as const, label: '本地服务', icon: Radio },
  { id: 'clipboard' as const, label: '剪切板', icon: Clipboard },
  { id: 'memos' as const, label: '备忘录', icon: NotebookPen },
  { id: 'reminders' as const, label: '通知提醒', icon: Bell },
]

const themeOptions = [
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
  { value: 'system', label: '跟随系统', icon: Monitor },
] as const

export interface SidebarProps {
  view: ViewId
  onViewChange: (view: ViewId) => void
  runningCount: number
  clipboardPaused: boolean
  onClipboardPause: (paused: boolean) => void
  theme: Theme
  onThemeChange: (theme: Theme) => void
}

/** 应用左侧导航栏：工作区切换、主导航、剪切板开关与主题选择。 */
export default function Sidebar({
  view, onViewChange, runningCount, clipboardPaused, onClipboardPause, theme, onThemeChange,
}: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <BrandMark />
        <div><strong>Dockyard</strong><span>LOCAL WORKSPACE</span></div>
      </div>
      <div className="workspace-switcher">
        <span className="workspace-avatar">D</span>
        <div><strong>我的开发工作区</strong><span>此 Mac · 本地数据</span></div>
        <span className="online-dot" />
      </div>
      <nav className="sidebar-nav" aria-label="主导航">
        <span className="nav-section-label">工作区</span>
        {navigation.map((item) => (
          <button
            key={item.id}
            className={cn('nav-item', view === item.id && 'active')}
            onClick={() => onViewChange(item.id)}
            aria-current={view === item.id ? 'page' : undefined}
          >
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
        {themeOptions.map(({ value, label, icon: Icon }) => (
          <button key={value} aria-label={label} title={label} aria-pressed={theme === value} onClick={() => onThemeChange(value)}>
            <Icon size={14} /><span>{label}</span>
          </button>
        ))}
      </div>
      <button className={cn('nav-item settings-link', view === 'settings' && 'active')} onClick={() => onViewChange('settings')}>
        <Settings size={17} strokeWidth={1.8} /><span>设置</span><kbd>⌘,</kbd>
      </button>
      <div className="storage-note"><HardDrive size={13} /><span>数据仅保存在此 Mac</span><Play size={10} fill="currentColor" /></div>
    </aside>
  )
}
