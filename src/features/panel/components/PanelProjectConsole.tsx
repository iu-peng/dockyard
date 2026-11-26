import { memo, useLayoutEffect, useRef } from 'react'
import { ChevronDown, ChevronUp, ExternalLink, X } from 'lucide-react'
import LogText from '../../../components/feedback/LogText'
import { IconButton } from '../../../components/ui'
import type { ProjectLog } from '../../../lib/backend'
import { cn } from '../../../lib/cn'
import type { Project } from '../../../types'

export interface PanelProjectConsoleProps {
  project: Project
  logs: ProjectLog[]
  commandLabel?: string
  exitCode?: number | null
  collapsed: boolean
  onToggleCollapse: () => void
  onDismiss: () => void
  onOpenMain: () => void
}

/** 悬浮面板项目卡片下方的紧凑运行输出框：随输出增加自动向上滚动，限制高度以免挤占面板空间。 */
export const PanelProjectConsole = memo(function PanelProjectConsole({
  project,
  logs,
  commandLabel = 'Dev',
  exitCode = null,
  collapsed,
  onToggleCollapse,
  onDismiss,
  onOpenMain,
}: PanelProjectConsoleProps) {
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const pinnedRef = useRef(true)

  const active = project.status === 'starting' || project.status === 'running' || project.status === 'stopping'
  const failed = !active && exitCode !== null && exitCode !== 0

  useLayoutEffect(() => {
    if (collapsed) return
    const el = bodyRef.current
    if (el && pinnedRef.current) {
      el.scrollTop = el.scrollHeight
    }
  }, [logs, collapsed])

  const handleScroll = () => {
    const el = bodyRef.current
    if (!el) return
    pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 18
  }

  const statusText = project.status === 'starting'
    ? `启动中 · ${commandLabel}`
    : project.status === 'running'
      ? `运行中 · ${commandLabel}`
      : project.status === 'stopping'
        ? '停止中…'
        : failed
          ? `已退出 (${exitCode}) · ${commandLabel}`
          : `已结束 · ${commandLabel}`

  const dotClass = project.status === 'running'
    ? 'is-running'
    : project.status === 'starting' || project.status === 'stopping'
      ? 'is-busy'
      : failed
        ? 'is-attention'
        : 'is-idle'

  return (
    <div
      className={cn(
        'panel-project-console',
        active && 'is-active',
        failed && 'is-failed',
        collapsed && 'is-collapsed',
      )}
    >
      <div className="panel-console-head">
        <span className="panel-console-status">
          <span className={cn('status-dot', dotClass)} aria-hidden="true" />
          <span>{statusText}</span>
        </span>
        <span className="panel-console-actions">
          <IconButton label={`在主窗口查看 ${project.name} 完整日志`} onClick={onOpenMain}>
            <ExternalLink size={11} />
          </IconButton>
          {active ? (
            <IconButton
              label={collapsed ? `展开 ${project.name} 运行输出` : `收起 ${project.name} 运行输出`}
              onClick={onToggleCollapse}
            >
              {collapsed ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
            </IconButton>
          ) : (
            <IconButton label={`关闭 ${project.name} 运行输出`} onClick={onDismiss}>
              <X size={12} />
            </IconButton>
          )}
        </span>
      </div>
      {!collapsed && (
        <div
          ref={bodyRef}
          className="panel-console-body"
          role="log"
          aria-live="polite"
          aria-label={`${project.name} 运行输出`}
          onScroll={handleScroll}
        >
          {logs.length > 0 ? (
            logs.map((log, index) => (
              <div className={cn('panel-console-line', `log-${log.tone}`)} key={`${log.time}-${index}`}>
                <LogText text={log.text} tone={log.tone} />
              </div>
            ))
          ) : (
            <div className="panel-console-empty">正在等待命令输出…</div>
          )}
        </div>
      )}
    </div>
  )
})
