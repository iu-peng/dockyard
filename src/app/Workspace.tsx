import type { Dispatch, SetStateAction } from 'react'
import ClipboardPage from '../features/clipboard/ClipboardPage'
import MemosPage from '../features/memos/MemosPage'
import OverviewPage from '../features/overview/OverviewPage'
import ProjectsPage from '../features/projects/ProjectsPage'
import QuotasPage from '../features/quotas/QuotasPage'
import ServicesPage from '../features/services/ServicesPage'
import RemindersPage from '../features/reminders/RemindersPage'
import SettingsPage from '../features/settings/SettingsPage'
import ToolsPage from '../features/tools/ToolsPage'
import type { AppBackend, ProjectLog } from '../lib/backend'
import type { ClipboardItem, Memo, Notify, Project, ViewId } from '../types'

export interface WorkspaceProps {
  view: ViewId
  onNavigate: (view: ViewId) => void
  projects: Project[]
  setProjects: Dispatch<SetStateAction<Project[]>>
  clipboardItems: ClipboardItem[]
  setClipboardItems: Dispatch<SetStateAction<ClipboardItem[]>>
  memos: Memo[]
  setMemos: Dispatch<SetStateAction<Memo[]>>
  clipboardPaused: boolean
  setClipboardPaused: (paused: boolean) => void
  notify: Notify
  backend?: AppBackend
  scanRoots: string[]
  nativeLogs: Record<string, ProjectLog[]>
  loadLogs?: (id: string) => void
  clearNativeLogs?: (id: string) => void
  refreshBootstrap?: () => Promise<void>
  ignoredProjects: import('../lib/backend').IgnoredProject[]
  onRestoreProject: (id: string) => void
  onDeleteProject: (id: string) => Promise<void>
  dataDir: string
}

/** 按当前视图渲染对应页面。 */
export function Workspace(props: WorkspaceProps) {
  const { view, onNavigate, projects, setProjects, clipboardItems, setClipboardItems, memos, setMemos,
    clipboardPaused, setClipboardPaused, notify, backend, scanRoots, nativeLogs, loadLogs,
    clearNativeLogs, refreshBootstrap, ignoredProjects, onRestoreProject, onDeleteProject, dataDir } = props

  if (view === 'overview') {
    return (
      <OverviewPage
        backend={backend}
        projects={projects}
        clipboardItems={clipboardItems}
        memos={memos}
        clipboardPaused={clipboardPaused}
        notify={notify}
        onNavigate={onNavigate}
      />
    )
  }
  if (view === 'projects') {
    return (
      <ProjectsPage
        key={backend ? 'native' : 'demo'}
        projects={projects}
        setProjects={setProjects}
        notify={notify}
        backend={backend}
        scanRoots={scanRoots}
        nativeLogs={nativeLogs}
        loadLogs={loadLogs}
        clearNativeLogs={clearNativeLogs}
        refreshBootstrap={refreshBootstrap}
      />
    )
  }
  if (view === 'services') return <ServicesPage notify={notify} />
  if (view === 'quotas') return <QuotasPage backend={backend} notify={notify} />
  if (view === 'clipboard') {
    return (
      <ClipboardPage
        items={clipboardItems}
        setItems={setClipboardItems}
        paused={clipboardPaused}
        setPaused={setClipboardPaused}
        notify={notify}
        backend={backend}
      />
    )
  }
  if (view === 'reminders') return <RemindersPage notify={notify} />
  if (view === 'tools') return <ToolsPage backend={backend} notify={notify} />
  if (view === 'memos') {
    return <MemosPage memos={memos} setMemos={setMemos} notify={notify} backend={backend} />
  }
  return (
    <SettingsPage
      notify={notify}
      backend={backend}
      ignoredProjects={ignoredProjects}
      onRestoreProject={onRestoreProject}
      onDeleteProject={onDeleteProject}
      onScanRootsChanged={refreshBootstrap}
      dataDir={dataDir}
      scanRoots={scanRoots}
    />
  )
}
