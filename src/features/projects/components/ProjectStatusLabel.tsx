import { CircleAlert, RefreshCw } from 'lucide-react'
import type { Project } from '../../../types'

/** 项目状态标签：颜色之外同时给出文字，颜色不是唯一信息载体。 */
export function ProjectStatusLabel({ project }: { project: Project }) {
  if (project.status === 'running') return <span className="status-label status-running"><span />运行中{project.port ? ` · :${project.port}` : ''}</span>
  if (project.status === 'starting') return <span className="status-label status-starting"><RefreshCw size={12} className="spin" />启动中</span>
  if (project.status === 'stopping') return <span className="status-label status-starting"><RefreshCw size={12} className="spin" />停止中</span>
  if (project.status === 'unmanaged') return <span className="status-label status-attention"><CircleAlert size={12} />未托管</span>
  if (!project.runnable) return <span className="status-label status-attention"><CircleAlert size={12} />待配置</span>
  return <span className="status-label status-stopped"><span />未运行</span>
}
