import type { Project } from '../../types'

// 项目状态的圆点与文案判定。主窗口与菜单栏悬浮面板共用，避免两处状态含义不一致。
export const projectStatusDot = (project: Project) => project.status === 'running' ? 'is-running'
  : ['starting', 'stopping'].includes(project.status) ? 'is-busy'
  : project.status === 'unmanaged' ? 'is-attention'
  : !project.runnable ? 'is-config'
  : 'is-idle'

export const projectStatusTitle = (project: Project) => project.status === 'running' ? `运行中${project.port ? ` · :${project.port}` : ''}`
  : project.status === 'starting' ? '启动中'
  : project.status === 'stopping' ? '停止中'
  : project.status === 'unmanaged' ? '未托管'
  : !project.runnable ? '待配置：未检测到可运行的 Dev 命令'
  : '未运行'
