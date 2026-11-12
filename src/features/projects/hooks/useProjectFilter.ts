import { useMemo, useState } from 'react'
import type { Project } from '../../../types'

export type ProjectFilter = 'all' | 'running' | 'ready' | 'attention'

/** 项目列表的搜索与状态筛选，返回分组后的可见项目。 */
export function useProjectFilter(projects: Project[]) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<ProjectFilter>('all')

  const visibleProjects = useMemo(() => projects.filter((project) => {
    const matchesQuery = `${project.name} ${project.path} ${project.kind}`.toLowerCase().includes(query.toLowerCase())
    const matchesFilter = filter === 'all'
      || (filter === 'running' && ['running', 'starting', 'stopping'].includes(project.status))
      || (filter === 'ready' && project.runnable)
      || (filter === 'attention' && !project.runnable)
    return matchesQuery && matchesFilter
  }).sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))), [projects, query, filter])

  const { pinnedProjects, unpinnedProjects } = useMemo(() => ({
    pinnedProjects: visibleProjects.filter((project) => project.pinned),
    unpinnedProjects: visibleProjects.filter((project) => !project.pinned),
  }), [visibleProjects])

  return {
    query,
    setQuery,
    filter,
    setFilter,
    visibleProjects,
    pinnedProjects,
    unpinnedProjects,
  }
}
