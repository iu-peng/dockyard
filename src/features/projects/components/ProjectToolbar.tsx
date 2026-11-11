import * as Tabs from '@radix-ui/react-tabs'
import { FolderOpen, Search, X } from 'lucide-react'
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

/** 项目列表工具栏：搜索、状态筛选、结果计数与扫描根目录提示。 */
export function ProjectToolbar({
  query, onQueryChange, filter, onFilterChange, projects, visibleCount, scanRoots, hasBackend,
}: ProjectToolbarProps) {
  const runningCount = projects.filter((project) => project.status === 'running').length
  return (
    <>
      <div className="project-toolbar">
        <div className="search-field">
          <Search size={14} />
          <input value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder="搜索名称、路径或类型…" aria-label="搜索项目" />
          {query && <button onClick={() => onQueryChange('')} aria-label="清除搜索"><X size={13} /></button>}
        </div>
        <Tabs.Root value={filter} onValueChange={onFilterChange}>
          <Tabs.List className="filter-tabs" aria-label="筛选项目">
            {projectFilters.map((item) => (
              <Tabs.Trigger key={item.id} value={item.id}>
                {item.label}
                {item.id === 'running' && <span>{runningCount}</span>}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
        </Tabs.Root>
        <span className="project-count">{visibleCount} 个项目</span>
      </div>
      <div className="list-meta-row">
        <span className="status-legend" aria-label="状态点图例">
          <span><i className="status-dot is-running" />运行中</span>
          <span><i className="status-dot is-busy" />启动 / 停止中</span>
          <span><i className="status-dot is-idle" />未运行</span>
          <span><i className="status-dot is-config" />待配置</span>
          <span><i className="status-dot is-attention" />未托管</span>
        </span>
        <span className="scan-root-note">
          <FolderOpen size={12} />
          {scanRoots.length
            ? scanRoots.slice(0, 2).map((root) => <span key={root}>{root.replace(/^\/Users\/[^/]+/, '~')}</span>)
            : <span>{hasBackend ? '尚未添加扫描目录' : '~/Develop · ~/Lab'}</span>}
          <span className="scan-note-end">仅扫描第一层</span>
        </span>
      </div>
    </>
  )
}
