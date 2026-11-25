import * as Tabs from '@radix-ui/react-tabs'
import { FolderOpen, Search, X } from 'lucide-react'
import { motion } from 'motion/react'
import { RollingNumber, SPRING_SNAPPY } from '../../../components/ui/MotionPrimitives'
import type { Project } from '../../../types'
import type { ProjectFilter } from '../hooks/useProjectFilter'

export const projectFilters = [
  { id: 'all', label: '全部' },
  { id: 'running', label: '运行中' },
  { id: 'ready', label: '可运行' },
  { id: 'attention', label: '待配置' },
]

export interface ProjectToolbarProps {
  query: string
  onQueryChange: (query: string) => void
  filter: ProjectFilter
  onFilterChange: (filter: ProjectFilter) => void
  projects: Project[]
  visibleCount: number
  scanRoots: string[]
  hasBackend: boolean
}

/** 项目列表工具栏：弹簧滑动胶囊筛选条 + 搜索胶囊。 */
export function ProjectToolbar({
  query, onQueryChange, filter, onFilterChange, projects, visibleCount, scanRoots, hasBackend,
}: ProjectToolbarProps) {
  const runningCount = projects.filter((project) => project.status === 'running').length
  return (
    <div className="project-toolbar">
      <Tabs.Root value={filter} onValueChange={onFilterChange}>
        <Tabs.List className="pill-filter-rail" aria-label="筛选项目">
          {projectFilters.map((item) => {
            const active = filter === item.id
            return (
              <Tabs.Trigger key={item.id} value={item.id} className="pill-filter-item">
                {active && (
                  <motion.span
                    layoutId="project-filter-pill"
                    className="pill-filter-active-bg"
                    transition={SPRING_SNAPPY}
                  />
                )}
                <span className="pill-filter-content">
                  {item.label}
                  {item.id === 'running' && runningCount > 0 && (
                    <span className="pill-filter-count"><RollingNumber value={runningCount} /></span>
                  )}
                  {item.id === 'all' && (
                    <span className="pill-filter-muted"><RollingNumber value={projects.length} /></span>
                  )}
                </span>
              </Tabs.Trigger>
            )
          })}
        </Tabs.List>
      </Tabs.Root>
      <div className="project-toolbar-right">
        <span className="scan-root-chip" title={scanRoots.join(' · ') || '扫描根目录'}>
          <FolderOpen size={12} />
          <span>
            {scanRoots.length
              ? scanRoots.slice(0, 2).map((root) => root.replace(/^\/Users\/[^/]+/, '~')).join(' · ')
              : hasBackend ? '未添加目录' : '~/Develop · ~/Lab'}
          </span>
        </span>
        <div className="search-field search-pill">
          <Search size={13} />
          <input value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder={`筛选 ${visibleCount} 个项目…`} aria-label="搜索项目" />
          {query && <button onClick={() => onQueryChange('')} aria-label="清除搜索"><X size={13} /></button>}
        </div>
      </div>
    </div>
  )
}
