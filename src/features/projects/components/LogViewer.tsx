import { memo } from 'react'
import { cn } from '../../../lib/cn'
import LogText from '../../../components/feedback/LogText'
import type { ProjectLog } from '../../../lib/backend'

export interface LogViewerProps {
  logs: ProjectLog[]
}

/** 把日志数组渲染成带时间戳的行；空日志时给出占位说明。 */
export const LogViewer = memo(function LogViewer({ logs }: LogViewerProps) {
  if (!logs.length) return <span className="log-empty">日志已清空，新的输出会显示在这里。</span>
  return (
    <>
      {logs.map((log, index) => (
        <div className={cn('log-line', `log-${log.tone}`)} key={`${log.time}-${index}`}>
          <time>{log.time}</time>
          <LogText text={log.text} tone={log.tone} />
        </div>
      ))}
    </>
  )
})
