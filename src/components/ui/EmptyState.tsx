import type { ReactNode } from 'react'

/** 空状态占位：图标 + 标题 + 说明 + 可选操作。 */
export function EmptyState({ icon, title, description, action }: {
  icon: ReactNode
  title: string
  description: string
  action?: ReactNode
}) {
  return <div className="empty-state"><span className="empty-icon">{icon}</span><h3>{title}</h3><p>{description}</p>{action}</div>
}
