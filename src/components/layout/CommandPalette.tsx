import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight, Bell, CircleStop, Clipboard, FolderKanban, Gauge, LayoutDashboard, Monitor, Moon, NotebookPen, Pause, Play, Radio, Search, Settings, Sun, Wrench,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { cn } from '../../lib/cn'
import type { ClipboardItem, Memo, Project, Theme, ViewId } from '../../types'
import { SPRING_SNAPPY } from '../ui/MotionPrimitives'

interface CommandEntry {
  id: string
  group: '项目' | '导航' | '剪切板' | '快捷操作'
  title: string
  subtitle?: string
  badge?: string
  icon: React.ReactNode
  onSelect: () => void
}

export interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  projects: Project[]
  clipboardItems: ClipboardItem[]
  memos: Memo[]
  clipboardPaused: boolean
  theme: Theme
  onNavigate: (view: ViewId) => void
  onToggleProject: (project: Project) => void
  onCopyClipboard: (item: ClipboardItem) => void
  onToggleClipboardPause: (paused: boolean) => void
  onThemeChange: (theme: Theme) => void
}

/** 全局 ⌘K 悬浮命令面板：弹簧入场、毛玻璃虚化与 layoutId 滑动选中条。 */
export function CommandPalette({
  open, onClose, projects, clipboardItems, memos, clipboardPaused, theme,
  onNavigate, onToggleProject, onCopyClipboard, onToggleClipboardPause, onThemeChange,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveIndex(0)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30)
    return () => window.clearTimeout(timer)
  }, [open])

  const entries = useMemo<CommandEntry[]>(() => {
    const kw = query.trim().toLowerCase()
    const list: CommandEntry[] = []

    const navItems: { id: ViewId; title: string; subtitle: string; icon: React.ReactNode }[] = [
      { id: 'overview', title: '概览仪表盘', subtitle: '本机运行时间、CPU 内存与工作台图表', icon: <LayoutDashboard size={15} /> },
      { id: 'projects', title: '项目管理', subtitle: `${projects.length} 个本地项目`, icon: <FolderKanban size={15} /> },
      { id: 'services', title: '本地服务', subtitle: '查看本机监听端口与进程', icon: <Radio size={15} /> },
      { id: 'quotas', title: 'AI 额度', subtitle: '查看 Magpie 额度与 Google AI Pro 福利入口', icon: <Gauge size={15} /> },
      { id: 'clipboard', title: '剪切板历史', subtitle: `${clipboardItems.length} 条记录`, icon: <Clipboard size={15} /> },
      { id: 'memos', title: '备忘录', subtitle: `${memos.length} 条本地笔记`, icon: <NotebookPen size={15} /> },
      { id: 'reminders', title: '通知提醒', subtitle: '定时与周期提醒', icon: <Bell size={15} /> },
      { id: 'tools', title: '工具集', subtitle: 'PDF 合并与图片自动排版', icon: <Wrench size={15} /> },
      { id: 'settings', title: '设置', subtitle: '扫描目录、AI 助手与本地数据', icon: <Settings size={15} /> },
    ]

    for (const p of projects) {
      if (kw && !`${p.name} ${p.path} ${p.port ?? ''}`.toLowerCase().includes(kw)) continue
      const running = p.status === 'running' || p.status === 'starting'
      list.push({
        id: `project-${p.id}`,
        group: '项目',
        title: p.name,
        subtitle: p.path,
        badge: running ? (p.port ? `:${p.port} · 停止` : '停止') : '运行 Dev',
        icon: running ? <CircleStop size={15} className="cmd-icon-danger" /> : <Play size={15} className="cmd-icon-accent" />,
        onSelect: () => { onToggleProject(p); onClose() },
      })
    }

    for (const item of navItems) {
      if (kw && !`${item.title} ${item.subtitle}`.toLowerCase().includes(kw)) continue
      list.push({
        id: `nav-${item.id}`,
        group: '导航',
        title: item.title,
        subtitle: item.subtitle,
        badge: '前往',
        icon: item.icon,
        onSelect: () => { onNavigate(item.id); onClose() },
      })
    }

    if (kw) {
      for (const c of clipboardItems.slice(0, 6)) {
        if (!`${c.content} ${c.source} ${c.path ?? ''}`.toLowerCase().includes(kw)) continue
        list.push({
          id: `clip-${c.id}`,
          group: '剪切板',
          title: c.content,
          subtitle: `${c.source} · ${c.time}`,
          badge: '复制',
          icon: <Clipboard size={15} />,
          onSelect: () => { onCopyClipboard(c); onClose() },
        })
      }
    }

    const actions: CommandEntry[] = [
      {
        id: 'action-clip-pause',
        group: '快捷操作',
        title: clipboardPaused ? '恢复剪切板采集' : '暂停剪切板采集',
        subtitle: clipboardPaused ? '当前已暂停记录新内容' : '当前正在后台记录',
        icon: clipboardPaused ? <Play size={15} /> : <Pause size={15} />,
        onSelect: () => { onToggleClipboardPause(!clipboardPaused); onClose() },
      },
      {
        id: 'action-theme-light',
        group: '快捷操作',
        title: '切换为浅色外观',
        badge: theme === 'light' ? '当前' : undefined,
        icon: <Sun size={15} />,
        onSelect: () => { onThemeChange('light'); onClose() },
      },
      {
        id: 'action-theme-dark',
        group: '快捷操作',
        title: '切换为深色外观',
        badge: theme === 'dark' ? '当前' : undefined,
        icon: <Moon size={15} />,
        onSelect: () => { onThemeChange('dark'); onClose() },
      },
      {
        id: 'action-theme-system',
        group: '快捷操作',
        title: '外观跟随系统',
        badge: theme === 'system' ? '当前' : undefined,
        icon: <Monitor size={15} />,
        onSelect: () => { onThemeChange('system'); onClose() },
      },
    ]

    for (const a of actions) {
      if (kw && !`${a.title} ${a.subtitle ?? ''}`.toLowerCase().includes(kw)) continue
      list.push(a)
    }

    return list
  }, [query, projects, clipboardItems, memos, clipboardPaused, theme, onNavigate, onToggleProject, onCopyClipboard, onToggleClipboardPause, onThemeChange, onClose])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => (entries.length ? (index + 1) % entries.length : 0))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => (entries.length ? (index - 1 + entries.length) % entries.length : 0))
      return
    }
    if (event.key === 'Enter' && entries[activeIndex]) {
      event.preventDefault()
      entries[activeIndex].onSelect()
    }
  }

  let lastGroup = ''

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="command-backdrop"
          onClick={onClose}
          role="presentation"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
        >
          <motion.div
            className="command-palette"
            role="dialog"
            aria-modal="true"
            aria-label="全局命令面板"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={handleKeyDown}
            initial={{ opacity: 0, y: -16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.97 }}
            transition={SPRING_SNAPPY}
          >
            <div className="command-input-row">
              <Search size={16} />
              <input
                ref={inputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索项目、切换页面、复制剪切板或执行操作…"
                aria-label="搜索命令"
              />
              <kbd>ESC</kbd>
            </div>
            <div className="command-results">
              {entries.length === 0 ? (
                <div className="command-empty">没有找到与「{query}」匹配的条目</div>
              ) : entries.map((entry, idx) => {
                const showGroup = entry.group !== lastGroup
                lastGroup = entry.group
                const isActive = idx === activeIndex
                return (
                  <div key={entry.id}>
                    {showGroup && <div className="command-group-label">{entry.group}</div>}
                    <button
                      type="button"
                      className={cn('command-item', isActive && 'is-active')}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={entry.onSelect}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="command-active-bg"
                          className="command-item-bg"
                          transition={SPRING_SNAPPY}
                        />
                      )}
                      <span className="command-item-icon">{entry.icon}</span>
                      <span className="command-item-copy">
                        <strong>{entry.title}</strong>
                        {entry.subtitle && <small>{entry.subtitle}</small>}
                      </span>
                      {entry.badge ? <span className="command-item-badge">{entry.badge}</span> : <ArrowRight size={13} className="command-item-arrow" />}
                    </button>
                  </div>
                )
              })}
            </div>
            <div className="command-footer">
              <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
              <span><kbd>↵</kbd> 执行</span>
              <span><kbd>ESC</kbd> 关闭</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
