import { memo, type PointerEvent } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  Code2, Copy, Folder, FolderOpen, MoreHorizontal, Pencil, Pin, PinOff, RotateCw, SquareTerminal, Trash2,
} from 'lucide-react'
import { motion } from 'motion/react'
import { cn } from '../../../lib/cn'
import { IconButton } from '../../../components/ui'
import { LiveWaveBars, SPRING_SMOOTH } from '../../../components/ui/MotionPrimitives'
import type { Project, QuickCommand } from '../../../types'
import { projectStatusDot as statusDot, projectStatusTitle as statusTitle } from '../projectStatus'
import { ProjectMark } from './ProjectMark'
import ProjectRunControl from './ProjectRunControl'

export interface ProjectCardProps {
  project: Project
  selected: boolean
  onSelect: (project: Project) => void
  onRunDev: (project: Project) => void
  onRunQuick: (project: Project, command: QuickCommand) => void
  onStop: (project: Project) => void
  onConfigure: (project: Project) => void
  onTogglePin: (project: Project) => void
  onRename: (project: Project) => void
  onEditCommand: (project: Project) => void
  onRestart: (project: Project) => void
  onCopyPath: (project: Project) => void
  onRemove: (project: Project) => void
  onOpenTarget: (project: Project, target: string) => void
}

function updateSpotlight(event: PointerEvent<HTMLElement>) {
  const rect = event.currentTarget.getBoundingClientRect()
  event.currentTarget.style.setProperty('--mx', `${event.clientX - rect.left}px`)
  event.currentTarget.style.setProperty('--my', `${event.clientY - rect.top}px`)
}

/** 项目列表卡片：弹簧空间重排 + 光标跟随光斑 + 运行中动态声波条。 */
export const ProjectCard = memo(function ProjectCard({
  project, selected, onSelect, onRunDev, onRunQuick, onStop, onConfigure,
  onTogglePin, onRename, onEditCommand, onRestart, onCopyPath, onRemove, onOpenTarget,
}: ProjectCardProps) {
  const busy = ['running', 'starting', 'stopping'].includes(project.status)
  const isRunning = project.status === 'running'

  return (
    <motion.article
      layout="position"
      transition={SPRING_SMOOTH}
      whileHover={{ y: -2 }}
      onPointerMove={updateSpotlight}
      className={cn('project-row spotlight-card', selected && 'selected', project.pinned && 'is-pinned', isRunning && 'is-live-card', !project.runnable && !busy && 'is-config-card')}
    >
      <button className="project-select" aria-pressed={selected} onClick={() => onSelect(project)}>
        <ProjectMark project={project} />
        <span className="project-copy">
          <span className="project-name-line">
            <strong>{project.name}</strong>
            {project.manual && <span className="manual-chip">手动</span>}
            {isRunning && project.port && <code className="project-port-chip">:{project.port}</code>}
            {isRunning ? (
              <span className="live-wave-wrap" title={statusTitle(project)} aria-label={statusTitle(project)}>
                <LiveWaveBars />
              </span>
            ) : (
              <span className={cn('status-dot', statusDot(project))} title={statusTitle(project)} aria-label={statusTitle(project)} />
            )}
          </span>
          <span className="project-path">{project.path}</span>
        </span>
      </button>
      <div className="project-actions">
        <ProjectRunControl
          project={project}
          onRunDev={() => onRunDev(project)}
          onRunQuick={(command) => onRunQuick(project, command)}
          onStop={() => onStop(project)}
          onConfigure={() => onConfigure(project)}
        />
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <IconButton label={`打开 ${project.name}`} className="row-open"><FolderOpen size={14} /></IconButton>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className="dropdown-content" align="start" sideOffset={5}>
              {['Finder', 'VS Code', 'Cursor', 'Terminal'].map((target) => (
                <DropdownMenu.Item key={target} onSelect={() => onOpenTarget(project, target)}>
                  {target === 'Finder' ? <Folder size={15} /> : target === 'Terminal' ? <SquareTerminal size={15} /> : <Code2 size={15} />}
                  {target}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        <IconButton
          label={project.pinned ? `取消置顶 ${project.name}` : `置顶 ${project.name}`}
          className={cn('row-pin', project.pinned && 'is-pinned')}
          onClick={() => onTogglePin(project)}
        >
          {project.pinned ? <PinOff size={14} /> : <Pin size={14} />}
        </IconButton>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <IconButton label={`${project.name} 更多操作`} className="row-more"><MoreHorizontal size={16} /></IconButton>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className="dropdown-content" align="end" sideOffset={5}>
              <DropdownMenu.Item onSelect={() => onTogglePin(project)}>
                {project.pinned ? <PinOff size={15} /> : <Pin size={15} />}
                {project.pinned ? '取消置顶' : '置顶项目'}
              </DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => onRename(project)}><Pencil size={15} />自定义项目名称</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => onEditCommand(project)}><SquareTerminal size={15} />编辑启动命令</DropdownMenu.Item>
              {project.status === 'running' && <DropdownMenu.Item onSelect={() => onRestart(project)}><RotateCw size={15} />重启服务</DropdownMenu.Item>}
              <DropdownMenu.Item onSelect={() => onCopyPath(project)}><Copy size={15} />复制路径</DropdownMenu.Item>
              <DropdownMenu.Separator />
              <DropdownMenu.Item className="danger-item" disabled={busy} onSelect={() => onRemove(project)}>
                <Trash2 size={15} />
                {busy ? '先停止服务再移除' : '从列表移除'}
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </motion.article>
  )
})
