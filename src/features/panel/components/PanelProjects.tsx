import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Copy, ExternalLink, FolderKanban, MoreHorizontal, RotateCw, Terminal } from 'lucide-react'
import { cn } from '../../../lib/cn'
import { EmptyState, IconButton } from '../../../components/ui'
import { backend } from '../../../lib/backend'
import ProjectRunControl from '../../projects/components/ProjectRunControl'
import { projectStatusDot, projectStatusTitle } from '../../projects/projectStatus'
import type { Project, QuickCommand } from '../../../types'

export interface PanelProjectsProps {
  projects: Project[]
  onRun: (project: Project, quick?: QuickCommand) => void
  onStop: (project: Project) => void
  onRestart: (project: Project) => void
  onOpenProject: (project: Project, target: string) => void
  onCopyPath: (project: Project) => void
  onOpenMain: (view: 'projects') => void
  onFlash: (message: string, description?: string) => void
}

/** 小窗中的项目列表：紧凑行 + 状态点 + 运行控制。 */
export function PanelProjects({
  projects, onRun, onStop, onRestart, onOpenProject, onCopyPath, onOpenMain, onFlash,
}: PanelProjectsProps) {
  return (
    <div className="panel-project-scroll">
      <div className="panel-list-caption"><span>{projects.length} 个项目</span><span>{projects.filter((project) => project.status === 'running').length} 个运行中</span></div>
      {projects.map((project) => (
        <article className="panel-project-card" key={project.id}>
          <span className="panel-project-text">
            <span className="panel-project-name">
              <span className={cn('status-dot', projectStatusDot(project))} title={projectStatusTitle(project)} aria-label={projectStatusTitle(project)} />
              <strong>{project.name}</strong>
              {project.manual && <span className="manual-chip">手动</span>}
              {project.port && <code>:{project.port}</code>}
            </span>
            <span className="panel-project-path" title={project.path}>{project.path.replace(/^\/Users\/[^/]+/, '~')}</span>
          </span>
          <span className="panel-project-actions">
            <ProjectRunControl
              project={project}
              onRunDev={() => onRun(project)}
              onRunQuick={(command) => onRun(project, command)}
              onStop={() => onStop(project)}
              onConfigure={() => onOpenMain('projects')}
            />
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild><IconButton label={`${project.name} 更多操作`}><MoreHorizontal size={14} /></IconButton></DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className="dropdown-content" align="end">
                  {['Finder', 'VS Code', 'Cursor', 'Terminal'].map((target) => (
                    <DropdownMenu.Item key={target} onSelect={() => onOpenProject(project, target)}><Terminal size={13} />{target}</DropdownMenu.Item>
                  ))}
                  <DropdownMenu.Separator />
                  <DropdownMenu.Item onSelect={() => onCopyPath(project)}><Copy size={13} />复制路径</DropdownMenu.Item>
                  {project.status === 'running' && <DropdownMenu.Item onSelect={() => onRestart(project)}><RotateCw size={13} />重启</DropdownMenu.Item>}
                  {project.port && (
                    <DropdownMenu.Item onSelect={() => void backend.openUrl(`http://localhost:${project.port}`).catch((error) => onFlash(String(error)))}>
                      <ExternalLink size={13} />访问 :{project.port}
                    </DropdownMenu.Item>
                  )}
                  <DropdownMenu.Separator />
                  <DropdownMenu.Item onSelect={() => onOpenMain('projects')}><ExternalLink size={13} />脚本与命令管理</DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </span>
        </article>
      ))}
      {!projects.length && (
        <EmptyState
          icon={<FolderKanban size={22} />}
          title="还没有项目"
          description="在主窗口添加目录，项目和快捷命令会同步到这里。"
        />
      )}
    </div>
  )
}
