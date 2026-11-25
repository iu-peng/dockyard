import { useMemo, type Dispatch, type SetStateAction } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { ChevronDown, FileCode2, FolderOpen, Pin, Plus, RefreshCw, Search } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { Button, ConfirmDialog } from '../../components/ui'
import { isWorkspaceBackgroundClick } from '../../lib/desktopInteractions'
import type { AppBackend, ProjectLog } from '../../lib/backend'
import type { Notify, Project, QuickCommand } from '../../types'
import { ProjectCard } from './components/ProjectCard'
import { ProjectDetail } from './components/ProjectDetail'
import {
  ProjectCommandDialog, ProjectLogDialog, ProjectRenameDialog,
} from './components/ProjectDialogs'
import { ProjectToolbar } from './components/ProjectToolbar'
import { useLogScroll } from './hooks/useLogScroll'
import { useProjectActions } from './hooks/useProjectActions'
import { useProjectFilter } from './hooks/useProjectFilter'

export interface ProjectsPageProps {
  projects: Project[]
  setProjects: Dispatch<SetStateAction<Project[]>>
  notify: Notify
  backend?: AppBackend
  scanRoots?: string[]
  nativeLogs?: Record<string, ProjectLog[]>
  loadLogs?: (id: string) => void
  clearNativeLogs?: (id: string) => void
  refreshBootstrap?: () => Promise<void>
}

/** 项目管理页：项目列表 + 详情面板 + 相关对话框。 */
export default function ProjectsPage({
  projects, setProjects, notify, backend, scanRoots = [], nativeLogs = {}, loadLogs, clearNativeLogs, refreshBootstrap,
}: ProjectsPageProps) {
  const {
    selectedId, setSelectedId, selected, scanning, logs,
    commandOpen, setCommandOpen, logsOpen, setLogsOpen, commandDraft, setCommandDraft,
    nameOpen, setNameOpen, nameDraft, setNameDraft, savingName,
    removeOpen, setRemoveOpen,
    folderName, selectProject, runProject, runQuick, stopProject, restartProject,
    openCommand, openRename, saveName, saveCommand, removeProject, scan,
    addScanRoot, addManualProject, togglePin, copyPath, openTarget, clearLogs,
  } = useProjectActions({
    projects, setProjects, notify, backend, loadLogs, clearNativeLogs, refreshBootstrap,
  })

  const { query, setQuery, filter, setFilter, visibleProjects, pinnedProjects, unpinnedProjects } = useProjectFilter(projects)
  const visibleLogs = backend && selected ? (nativeLogs[selected.id] ?? []) : logs
  const { viewerRef, scrollTo, handleScroll } = useLogScroll(visibleLogs, logsOpen)

  // 回调引用保持稳定，配合 memo 化的 ProjectCard，单条日志/单个项目状态变化时不再整列表重渲染。
  const cardProps = useMemo(() => ({
    selected: false,
    onSelect: selectProject,
    onRunDev: (project: Project) => void runProject(project),
    onRunQuick: (project: Project, command: QuickCommand) => void runQuick(project, command),
    onStop: (project: Project) => void stopProject(project),
    onConfigure: openCommand,
    onTogglePin: (project: Project) => void togglePin(project),
    onRename: openRename,
    onEditCommand: openCommand,
    onRestart: (project: Project) => void restartProject(project),
    onCopyPath: (project: Project) => void copyPath(project),
    onRemove: (project: Project) => { setSelectedId(project.id); setRemoveOpen(true) },
    onOpenTarget: (project: Project, target: string) => void openTarget(project, target),
  }), [selectProject, runProject, runQuick, stopProject, openCommand, togglePin, openRename, restartProject, copyPath, openTarget, setSelectedId, setRemoveOpen])

  return (
    <section className="view projects-view detail-overlay-view"
      onClick={(event) => { if (selected && isWorkspaceBackgroundClick(event)) setSelectedId(null) }}>
      <header className="view-header">
        <div><span className="eyebrow">DEVELOPER WORKSPACE</span><h1>项目管理</h1><p>分散的目录，一个清晰的起点。</p></div>
        <div className="header-actions">
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild><Button><Plus size={15} />添加<ChevronDown size={12} /></Button></DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className="dropdown-content" align="end">
                <DropdownMenu.Item onSelect={() => void addScanRoot()}><FolderOpen size={15} />添加扫描目录</DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => void addManualProject()}><FileCode2 size={15} />手动添加项目</DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          <Button variant="primary" onClick={() => void scan()} disabled={scanning}>
            <RefreshCw size={15} className={scanning ? 'spin' : ''} />{scanning ? '扫描中' : '重新扫描'}
          </Button>
        </div>
      </header>

      <div className="project-workspace">
        <div className="project-browser">
          <ProjectToolbar
            query={query}
            onQueryChange={setQuery}
            filter={filter}
            onFilterChange={setFilter}
            projects={projects}
            visibleCount={visibleProjects.length}
            scanRoots={scanRoots}
            hasBackend={Boolean(backend)}
          />
          <div className="project-list">
            {pinnedProjects.length > 0 && (
              <div className="pinned-group">
                <div className="pinned-group-heading"><Pin size={11} />置顶 · {pinnedProjects.length}</div>
                <div className="pinned-group-grid">
                  {pinnedProjects.map((project) => <ProjectCard key={project.id} project={project} {...cardProps} selected={selectedId === project.id} />)}
                </div>
              </div>
            )}
            {unpinnedProjects.length > 0 && (
              <div className="regular-group">
                {unpinnedProjects.map((project) => <ProjectCard key={project.id} project={project} {...cardProps} selected={selectedId === project.id} />)}
              </div>
            )}
            {visibleProjects.length === 0 && <div className="inline-empty"><Search size={24} /><strong>没有匹配的项目</strong><span>试试其他关键词或筛选条件。</span></div>}
          </div>
        </div>
      </div>

      <AnimatePresence>
        {selected && (
          <ProjectDetail
            key="project-inspector"
            project={selected}
            backend={backend}
            logs={visibleLogs}
            notify={notify}
            setProjects={setProjects}
            onClose={() => setSelectedId(null)}
            onRun={(project) => void runProject(project)}
            onRunQuick={(project, command) => void runQuick(project, command)}
            onStop={(project) => void stopProject(project)}
            onRestart={(project) => void restartProject(project)}
            onRename={openRename}
            onEditCommand={openCommand}
            onCopyPath={(project) => void copyPath(project)}
            onClearLogs={clearLogs}
            onExpandLogs={() => setLogsOpen(true)}
          />
        )}
      </AnimatePresence>

      <ProjectCommandDialog
        open={commandOpen}
        onOpenChange={setCommandOpen}
        project={selected}
        command={commandDraft}
        onCommandChange={setCommandDraft}
        onSave={() => void saveCommand()}
        canSave={Boolean(backend) || Boolean(commandDraft.trim())}
      />
      <ProjectRenameDialog
        open={nameOpen}
        onOpenChange={setNameOpen}
        project={selected}
        folderName={selected ? folderName(selected) : ''}
        name={nameDraft}
        onNameChange={setNameDraft}
        onSave={() => void saveName()}
        onReset={() => setNameDraft('')}
        saving={savingName}
      />
      <ProjectLogDialog
        open={logsOpen}
        onOpenChange={setLogsOpen}
        project={selected}
        logs={visibleLogs}
        viewerRef={viewerRef}
        onScroll={handleScroll}
        onScrollTo={scrollTo}
        onClear={() => selected && clearLogs(selected)}
      />
      <ConfirmDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        title={`移除 ${selected?.name ?? '项目'}？`}
        description="只会从 Dockyard 移除并忽略此路径，不会删除或修改磁盘中的任何项目文件。"
        confirmLabel="仅从这里移除"
        onConfirm={() => void removeProject()}
      />
    </section>
  )
}
