import { ChevronRight, CircleStop, Clipboard, Command, FolderKanban, Pause, Play, Settings, X } from 'lucide-react'
import { BrandMark } from './BrandMark'
import { IconButton } from '../ui'
import type { Project, ViewId } from '../../types'

export interface QuickPanelOverlayProps {
  projects: Project[]
  clipboardPaused: boolean
  onClose: () => void
  onNavigate: (view: ViewId) => void
  onSearch: () => void
  onToggleClipboardPause: (paused: boolean) => void
  onStopProject: (project: Project) => void
  onOpenSettings: () => void
  onQuit: () => void
}

/** 主窗口内的菜单栏快捷面板：运行中项目与快速入口。 */
export function QuickPanelOverlay({
  projects, clipboardPaused, onClose, onNavigate, onSearch, onToggleClipboardPause,
  onStopProject, onOpenSettings, onQuit,
}: QuickPanelOverlayProps) {
  const running = projects.filter((project) => ['running', 'starting', 'stopping'].includes(project.status))
  return (
    <div className="quick-panel">
      <div className="quick-panel-header">
        <div><BrandMark small /><strong>Dockyard</strong></div>
        <IconButton label="关闭菜单栏面板" onClick={onClose}><X size={15} /></IconButton>
      </div>
      <button className="quick-search" onClick={onSearch}>
        <Command size={15} /><span>搜索项目与操作</span><kbd>⌘ K</kbd>
      </button>
      <div className="quick-section-title"><span>正在运行</span><strong>{running.length}</strong></div>
      <div className="quick-running-list">
        {running.length ? running.map((project) => (
          <div className="quick-running-item" key={project.id}>
            <button onClick={() => onNavigate('projects')}>
              <span className="running-pulse" />
              <span><strong>{project.name}</strong><small>{project.port ? `localhost:${project.port}` : '正在启动服务'}</small></span>
            </button>
            <IconButton label={`停止 ${project.name}`} className="is-danger" onClick={() => onStopProject(project)}><CircleStop size={15} /></IconButton>
          </div>
        )) : <p className="quick-empty">当前没有运行中的项目</p>}
      </div>
      <div className="quick-section-title"><span>快速操作</span></div>
      <button className="quick-action" onClick={() => onNavigate('projects')}><FolderKanban size={16} /><span>打开项目管理</span><ChevronRight size={14} /></button>
      <button className="quick-action" onClick={() => onToggleClipboardPause(!clipboardPaused)}>
        {clipboardPaused ? <Play size={16} /> : <Pause size={16} />}
        <span>{clipboardPaused ? '恢复剪切板记录' : '暂停剪切板记录'}</span>
        <span className={clipboardPaused ? 'quick-state paused' : 'quick-state'}>{clipboardPaused ? '已暂停' : '记录中'}</span>
      </button>
      <button className="quick-action" onClick={() => onNavigate('clipboard')}><Clipboard size={16} /><span>查看剪切板</span><ChevronRight size={14} /></button>
      <div className="quick-panel-footer">
        <button onClick={onOpenSettings}><Settings size={14} />设置</button>
        <span>数据仅在此 Mac</span>
        <button onClick={onQuit}>退出</button>
      </div>
    </div>
  )
}
