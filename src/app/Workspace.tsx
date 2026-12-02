import { lazy, Suspense, type Dispatch, type SetStateAction } from 'react'
import type { AppBackend, IgnoredProject, ProjectLog } from '../lib/backend'
import type { ClipboardItem, Memo, Notify, Project, ViewId } from '../types'

// 所有业务页面按视图路由懒加载，减少主窗口首屏 JS 解析量并保持后续新增页面解耦。
const OverviewPage = lazy(() => import('../features/overview/OverviewPage'))
const ProjectsPage = lazy(() => import('../features/projects/ProjectsPage'))
const ServicesPage = lazy(() => import('../features/services/ServicesPage'))
const QuotasPage = lazy(() => import('../features/quotas/QuotasPage'))
const ClipboardPage = lazy(() => import('../features/clipboard/ClipboardPage'))
const RemindersPage = lazy(() => import('../features/reminders/RemindersPage'))
const ToolsPage = lazy(() => import('../features/tools/ToolsPage'))
const MemosPage = lazy(() => import('../features/memos/MemosPage'))
const SettingsPage = lazy(() => import('../features/settings/SettingsPage'))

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
  ignoredProjects: IgnoredProject[]
  onRestoreProject: (id: string) => void
  onDeleteProject: (id: string) => Promise<void>
  dataDir: string
}

/** 按当前视图懒加载渲染对应页面。 */
export function Workspace(props: WorkspaceProps) {
  const {
    view, onNavigate, projects, setProjects, clipboardItems, setClipboardItems, memos, setMemos,
    clipboardPaused, setClipboardPaused, notify, backend, scanRoots, nativeLogs, loadLogs,
    clearNativeLogs, refreshBootstrap, ignoredProjects, onRestoreProject, onDeleteProject, dataDir,
  } = props

  const content = (() => {
    switch (view) {
      case 'overview':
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
      case 'projects':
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
      case 'services':
        return <ServicesPage notify={notify} />
      case 'quotas':
        return <QuotasPage backend={backend} notify={notify} />
      case 'clipboard':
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
      case 'reminders':
        return <RemindersPage notify={notify} />
      case 'tools':
        return <ToolsPage backend={backend} notify={notify} />
      case 'memos':
        return <MemosPage memos={memos} setMemos={setMemos} notify={notify} backend={backend} />
      case 'settings':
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
  })()

  return <Suspense fallback={null}>{content}</Suspense>
}
