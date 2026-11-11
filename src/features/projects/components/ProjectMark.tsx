import { cn } from '../../../lib/cn'
import type { Project } from '../../../types'

/** 项目首字母色块；`tone` 决定配色，来自 `src/styles` 中的 tone-* 变量。 */
export function ProjectMark({ project, large = false }: { project: Project; large?: boolean }) {
  return <span className={cn('project-mark', `tone-${project.tone}`, large && 'project-mark-large')}>{project.initials}</span>
}
