import {
  ArrowUpRight, CircleAlert, CircleStop, Copy, ExternalLink, Folder, Gauge, Maximize2, Pencil, Play, RefreshCw, RotateCw, Sparkles, SquareTerminal, Trash2, X,
} from 'lucide-react'
import { useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { Button, IconButton } from '../../../components/ui'
import type { AppBackend, ProjectLog } from '../../../lib/backend'
import type { Notify, Project, QuickCommand } from '../../../types'
import { CommandAssistant } from './CommandAssistant'
import ProjectCommands from './ProjectCommands'
import { ProjectMark } from './ProjectMark'
import { ProjectStatusLabel } from './ProjectStatusLabel'
import { LogViewer } from './LogViewer'

export interface ProjectDetailProps {
  project: Project
  backend?: AppBackend
  logs: ProjectLog[]
  notify: Notify
  setProjects: Dispatch<SetStateAction<Project[]>>
  onClose: () => void
  onRun: (project: Project) => void
  onRunQuick: (project: Project, command: QuickCommand) => void
  onStop: (project: Project) => void
  onRestart: (project: Project) => void
  onRename: (project: Project) => void
  onEditCommand: (project: Project) => void
  onCopyPath: (project: Project) => void
  onClearLogs: (project: Project) => void
  onExpandLogs: () => void
}

/** 右侧项目详情面板：命令、脚本、运行状态与实时日志。 */
export function ProjectDetail({
  project, backend, logs, notify, setProjects, onClose, onRun, onRunQuick, onStop, onRestart,
  onRename, onEditCommand, onCopyPath, onClearLogs, onExpandLogs,
}: ProjectDetailProps) {
  const busy = ['starting', 'stopping'].includes(project.status)
  const [aiOpen, setAiOpen] = useState(false)
  return (
    <aside className="project-detail">
      <div className="detail-topbar">
        <span>项目详情</span>
        <IconButton label="关闭详情" onClick={onClose}><X size={16} /></IconButton>
      </div>
      <div className="detail-project-heading">
        <ProjectMark project={project} large />
        <div>
          <div className="detail-project-title">
            <h2>{project.name}</h2>
            <IconButton label="自定义项目名称" onClick={() => onRename(project)}><Pencil size={12} /></IconButton>
          </div>
          <ProjectStatusLabel project={project} />
        </div>
      </div>
      <div className="detail-path">
        <Folder size={14} />
        <span>{project.path}</span>
        <IconButton label="复制路径" onClick={() => onCopyPath(project)}><Copy size={13} /></IconButton>
      </div>
      {project.issue && (
        <div className="attention-callout">
          <CircleAlert size={16} />
          <div><strong>还不能自动运行</strong><p>{project.issue}</p></div>
        </div>
      )}
      <div className="command-block">
        <div>
          <span>启动命令</span>
          <div className="command-block-actions">
            <button className="command-ai-trigger" onClick={() => setAiOpen(true)}><Sparkles size={11} />AI 建议</button>
            <button onClick={() => onEditCommand(project)}>编辑</button>
          </div>
        </div>
        <pre>{project.command || '尚未配置启动命令'}</pre>
        <span className="command-source"><SquareTerminal size={12} />zsh · 项目根目录{project.manual ? ' · 手动配置' : ' · 自动识别'}</span>
      </div>
      <ProjectCommands
        key={project.id}
        project={project}
        backend={backend}
        setProjects={setProjects}
        notify={notify}
        onRun={(target, command) => onRunQuick(target, command)}
      />
      <div className="runtime-metrics">
        <div>
          <Gauge size={15} />
          <span>运行状态</span>
          <strong>{
            project.status === 'running' ? '进程运行中'
              : project.status === 'starting' ? '正在启动'
              : project.status === 'stopping' ? '正在停止'
              : project.status === 'unmanaged' ? '状态未知'
              : '进程未运行'
          }</strong>
        </div>
        <div>
          <ExternalLink size={15} />
          <span>监听端口</span>
          <strong>{project.port ? `localhost:${project.port}` : '—'}</strong>
        </div>
      </div>
      <div className="logs-heading">
        <span>运行日志</span>
        <div>
          <span className="live-indicator">LIVE</span>
          <IconButton label="放大查看日志" onClick={onExpandLogs}><Maximize2 size={13} /></IconButton>
          <IconButton label="清空日志" className="is-danger" onClick={() => onClearLogs(project)}><Trash2 size={13} /></IconButton>
        </div>
      </div>
      <div className="log-viewer"><LogViewer logs={logs} /></div>
      <div className="detail-actions">
        {project.status === 'running' ? (
          <>
            <Button variant="danger-soft" onClick={() => onStop(project)}><CircleStop size={15} />停止</Button>
            <Button variant="primary" onClick={() => onRestart(project)}><RotateCw size={15} />重启</Button>
          </>
        ) : project.status === 'starting' ? (
          <Button variant="danger-soft" onClick={() => onStop(project)}><CircleStop size={15} />停止</Button>
        ) : busy ? (
          <Button disabled><RefreshCw size={14} className="spin" />正在停止</Button>
        ) : (
          <Button variant="run" onClick={() => onRun(project)}><Play size={14} fill="currentColor" />{project.runnable ? '运行 Dev' : '配置并运行'}</Button>
        )}
        {project.port && (
          <IconButton label="在浏览器中打开" onClick={() => {
            const url = `http://localhost:${project.port}`
            if (backend) void backend.openUrl(url).catch((error) => notify('打开失败', String(error)))
            else notify('打开本地服务', url)
          }}><ArrowUpRight size={16} /></IconButton>
        )}
      </div>
      <CommandAssistant
        key={project.id}
        open={aiOpen}
        onOpenChange={setAiOpen}
        project={project}
        backend={backend}
        notify={notify}
        setProjects={setProjects}
      />
    </aside>
  )
}
