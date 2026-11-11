import { ArrowDownToLine, ArrowUpToLine, SquareTerminal } from 'lucide-react'
import type { RefObject } from 'react'
import { Button, FieldLabel, Modal } from '../../../components/ui'
import type { Project } from '../../../types'
import { LogViewer } from './LogViewer'
import type { ProjectLog } from '../../../lib/backend'

export interface ProjectCommandDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  project: Project | null
  command: string
  onCommandChange: (command: string) => void
  onSave: () => void
  canSave: boolean
}

/** 配置项目启动命令的对话框。 */
export function ProjectCommandDialog({
  open, onOpenChange, project, command, onCommandChange, onSave, canSave,
}: ProjectCommandDialogProps) {
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="配置启动命令" description={project ? `${project.name} · 所有命令在同一 zsh 会话中执行` : ''}>
      <div className="dialog-body">
        <FieldLabel htmlFor="run-command">启动命令</FieldLabel>
        <textarea id="run-command" className="command-input" value={command} onChange={(event) => onCommandChange(event.target.value)} placeholder={'nvm use 16\npnpm dev'} spellCheck={false} />
        <p className="field-help">支持多行命令；上一行失败时停止执行。手动配置会覆盖自动识别结果。</p>
        <div className="shell-note"><SquareTerminal size={15} /><span>工作目录：{project?.path}</span></div>
      </div>
      <div className="dialog-actions">
        <Button onClick={() => onOpenChange(false)}>取消</Button>
        <Button variant="primary" onClick={onSave} disabled={!canSave}>保存命令</Button>
      </div>
    </Modal>
  )
}

export interface ProjectRenameDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  project: Project | null
  folderName: string
  name: string
  onNameChange: (name: string) => void
  onSave: () => void
  onReset: () => void
  saving: boolean
}

/** 自定义项目显示名称的对话框；不修改磁盘上的文件夹名。 */
export function ProjectRenameDialog({
  open, onOpenChange, project, folderName, name, onNameChange, onSave, onReset, saving,
}: ProjectRenameDialogProps) {
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="自定义项目名称" description="只修改 Dockyard 中的显示名称，不会重命名磁盘文件夹。">
      <div className="dialog-body project-name-form">
        <FieldLabel htmlFor="project-display-name">显示名称</FieldLabel>
        <input id="project-display-name" value={name} maxLength={100} onChange={(event) => onNameChange(event.target.value)} placeholder={project ? folderName : ''} />
        <p className="field-help">默认使用文件夹名称：{project ? folderName : ''}。留空即可恢复默认名称，重新扫描会保留自定义名称。</p>
      </div>
      <div className="dialog-actions">
        <Button onClick={onReset}>恢复文件夹名</Button>
        <Button onClick={() => onOpenChange(false)}>取消</Button>
        <Button variant="primary" disabled={saving} onClick={onSave}>{saving ? '保存中…' : '保存名称'}</Button>
      </div>
    </Modal>
  )
}

export interface ProjectLogDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  project: Project | null
  logs: ProjectLog[]
  viewerRef: RefObject<HTMLDivElement | null>
  onScroll: () => void
  onScrollTo: (edge: 'top' | 'bottom') => void
  onClear: () => void
}

/** 放大后的日志窗口，可跳转到顶部或底部。 */
export function ProjectLogDialog({
  open, onOpenChange, project, logs, viewerRef, onScroll, onScrollTo, onClear,
}: ProjectLogDialogProps) {
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={`运行日志 · ${project?.name ?? ''}`} description="实时输出，内容与详情面板同步；文本可直接选择复制。" wide>
      <div className="dialog-body log-expanded-body">
        <div className="log-viewer log-viewer-expanded" ref={viewerRef} onScroll={onScroll}>
          <LogViewer logs={logs} />
        </div>
        <div className="log-nav-buttons">
          <button type="button" className="log-nav-button" aria-label="返回顶部" title="返回顶部" onClick={() => onScrollTo('top')}><ArrowUpToLine size={14} /></button>
          <button type="button" className="log-nav-button" aria-label="返回底部" title="返回底部" onClick={() => onScrollTo('bottom')}><ArrowDownToLine size={14} /></button>
        </div>
      </div>
      <div className="dialog-actions">
        <Button onClick={onClear}>清空日志</Button>
        <Button variant="primary" onClick={() => onOpenChange(false)}>关闭</Button>
      </div>
    </Modal>
  )
}
