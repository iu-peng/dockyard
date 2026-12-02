import { Bell, Clipboard, FolderKanban, Gauge, HardDrive, LayoutDashboard, Monitor, Moon, NotebookPen, Pause, Radio, Search, Settings, Sun, Wrench } from 'lucide-react'
import * as Switch from '@radix-ui/react-switch'
import { motion } from 'motion/react'
import { cn } from '../../lib/cn'
import type { Theme, ViewId } from '../../types'
import { RollingNumber, SPRING_SNAPPY } from '../ui/MotionPrimitives'
import { BrandMark } from './BrandMark'

const navigation = [
  { id: 'overview' as const, label: '概览', icon: LayoutDashboard },
  { id: 'projects' as const, label: '项目管理', icon: FolderKanban },
  { id: 'services' as const, label: '本地服务', icon: Radio },
  { id: 'quotas' as const, label: 'AI 额度', icon: Gauge },
  { id: 'clipboard' as const, label: '剪切板', icon: Clipboard },
  { id: 'memos' as const, label: '备忘录', icon: NotebookPen },
  { id: 'reminders' as const, label: '通知提醒', icon: Bell },
  { id: 'tools' as const, label: '工具集', icon: Wrench },
]

const themeOptions = [
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
  { value: 'system', label: '系统', icon: Monitor },
] as const

export interface SidebarProps {
  view: ViewId
  onViewChange: (view: ViewId) => void
  runningCount: number
  clipboardPaused: boolean
  onClipboardPause: (paused: boolean) => void
  theme: Theme
  onThemeChange: (theme: Theme) => void
  onOpenCommand: () => void
}

/** 左侧弹簧滑动导航栏：光标追踪徽章、⌘K 入口、layoutId 滑动选中胶囊与主题分段器。 */
export default function Sidebar({
  view, onViewChange, runningCount, clipboardPaused, onClipboardPause, theme, onThemeChange, onOpenCommand,
}: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <span className="sidebar-logo-tile"><BrandMark /></span>
        <div>
          <strong>Dockyard</strong>
          <span>{runningCount > 0 ? `${runningCount} 个服务活跃` : '本地开发工作台'}</span>
        </div>
      </div>

      <motion.button
        type="button"
        className="sidebar-search-trigger"
        onClick={onOpenCommand}
        whileHover={{ scale: 1.01 }}
        whileTap={{ scale: 0.97 }}
        transition={SPRING_SNAPPY}
      >
        <Search size={13} />
        <span>快速搜索…</span>
        <kbd>⌘K</kbd>
      </motion.button>

      <nav className="sidebar-nav" aria-label="主导航">
        {navigation.map((item) => {
          const active = view === item.id
          return (
            <button
              key={item.id}
              type="button"
              className={cn('nav-item', active && 'active')}
              onClick={() => onViewChange(item.id)}
              aria-current={active ? 'page' : undefined}
            >
              {active && (
                <motion.span
                  layoutId="sidebar-active-pill"
                  className="nav-active-bg"
                  transition={SPRING_SNAPPY}
                />
              )}
              <span className="nav-item-content">
                <item.icon size={16} strokeWidth={active ? 2.1 : 1.75} />
                <span className="nav-item-label">{item.label}</span>
                {item.id === 'projects' && runningCount > 0 && (
                  <span className="nav-count"><RollingNumber value={runningCount} /></span>
                )}
                {item.id === 'clipboard' && clipboardPaused && (
                  <span className="paused-dot" title="剪切板已暂停" />
                )}
              </span>
            </button>
          )
        })}
      </nav>

      <div className="sidebar-spacer" />

      <div className="clipboard-quick-control">
        <span className={cn('quick-control-icon', !clipboardPaused && 'is-recording')}>
          {clipboardPaused ? <Pause size={14} /> : <Clipboard size={14} />}
        </span>
        <div>
          <strong>剪切板记录</strong>
          <span>{clipboardPaused ? '已暂停采集' : '正在后台记录'}</span>
        </div>
        <Switch.Root
          className="switch-root"
          checked={!clipboardPaused}
          onCheckedChange={(checked) => onClipboardPause(!checked)}
          aria-label="剪切板记录开关"
        >
          <Switch.Thumb className="switch-thumb" />
        </Switch.Root>
      </div>

      <div className="sidebar-theme" role="group" aria-label="外观主题">
        {themeOptions.map(({ value, label, icon: Icon }) => {
          const selected = theme === value
          return (
            <button
              key={value}
              type="button"
              aria-label={label === '系统' ? '跟随系统' : label}
              title={label === '系统' ? '跟随系统' : label}
              aria-pressed={selected}
              className={cn(selected && 'is-selected')}
              onClick={() => onThemeChange(value)}
            >
              {selected && (
                <motion.span
                  layoutId="sidebar-theme-pill"
                  className="sidebar-theme-bg"
                  transition={SPRING_SNAPPY}
                />
              )}
              <span className="sidebar-theme-content"><Icon size={13} /><span>{label}</span></span>
            </button>
          )
        })}
      </div>

      <button
        type="button"
        className={cn('nav-item settings-link', view === 'settings' && 'active')}
        onClick={() => onViewChange('settings')}
      >
        {view === 'settings' && (
          <motion.span
            layoutId="sidebar-active-pill"
            className="nav-active-bg"
            transition={SPRING_SNAPPY}
          />
        )}
        <span className="nav-item-content">
          <Settings size={16} strokeWidth={view === 'settings' ? 2.1 : 1.75} />
          <span className="nav-item-label">设置</span>
          <kbd>⌘,</kbd>
        </span>
      </button>

      <div className="storage-note"><HardDrive size={12} /><span>数据仅保存在此 Mac</span></div>
    </aside>
  )
}
