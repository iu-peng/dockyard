import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink, Play } from 'lucide-react'
import { BrandMark } from '../components/layout/BrandMark'
import { CommandPalette } from '../components/layout/CommandPalette'
import { QuickPanelOverlay } from '../components/layout/QuickPanelOverlay'
import Sidebar from '../components/layout/Sidebar'
import { TitleBar } from '../components/layout/TitleBar'
import { Button, Modal, ToastStack } from '../components/ui'
import { initialClipboard, initialMemos, initialProjects } from '../data/seed'
import { useToasts } from '../hooks/useToasts'
import useWorkspaceTheme from '../hooks/useWorkspaceTheme'
import {
  backend, bootstrapNative, isTauri, onClipboardPauseChanged, onClipboardSaveFailed,
  onClipboardSkipped, onClipboardUpdated, onNavigate, onProcessLog, onProcessState,
  onProjectsUpdated, onProjectsScanFailed, onQuitRequested,
} from '../lib/backend'
import type { IgnoredProject, ProjectLog } from '../lib/backend'
import { isViewId, type ClipboardItem, type Project, type ViewId } from '../types'
import { Workspace } from './Workspace'

/** 主窗口：极简悬浮顶栏 + 聚焦画布 + ⌘K 命令面板 + 快捷运行栈。 */
export default function App() {
  const [view, setView] = useState<ViewId>('overview')
  const [projects, setProjects] = useState(isTauri ? [] : initialProjects)
  const [clipboardItems, setClipboardItems] = useState(isTauri ? [] : initialClipboard)
  const [memos, setMemos] = useState(initialMemos)
  const [clipboardPaused, setClipboardPaused] = useState(false)
  const [quickOpen, setQuickOpen] = useState(false)
  const [commandOpen, setCommandOpen] = useState(false)
  const [quitOpen, setQuitOpen] = useState(false)
  const [quitMode, setQuitMode] = useState<'stopped' | 'left' | null>(null)
  const [scanRoots, setScanRoots] = useState<string[]>([])
  const [ignoredProjects, setIgnoredProjects] = useState<IgnoredProject[]>([])
  const [dataDir, setDataDir] = useState('')
  const [nativeLogs, setNativeLogs] = useState<Record<string, ProjectLog[]>>({})
  const running = useMemo(
    () => projects.filter((project) => ['running', 'starting', 'stopping'].includes(project.status)),
    [projects],
  )

  const { toasts, notify } = useToasts()
  const [theme, setTheme] = useWorkspaceTheme((error) => notify('外观设置保存失败', error))

  const refreshBootstrap = useCallback(async () => {
    const [data, items, paused, ignored] = await Promise.all([
      bootstrapNative(), backend.getClipboardItems(), backend.getClipboardPaused(),
      backend.getIgnoredProjects(),
    ])
    setProjects(data.projects)
    setScanRoots(data.scanRoots)
    setDataDir(data.dataDir)
    setClipboardItems(items)
    setClipboardPaused(paused)
    setIgnoredProjects(ignored)
  }, [])

  const clipboardPauseWrites = useRef<Promise<void>>(Promise.resolve())
  const handleClipboardPause = useCallback((paused: boolean) => {
    if (!isTauri) {
      setClipboardPaused(paused)
      return
    }
    clipboardPauseWrites.current = clipboardPauseWrites.current
      .then(async () => { setClipboardPaused(await backend.setClipboardPaused(paused)) })
      .catch((error) => notify('暂停设置失败', String(error)))
  }, [notify])

  const deleteIgnored = useCallback(async (id: string) => {
    setIgnoredProjects(await backend.deleteIgnoredProject(id))
  }, [])

  const restoreIgnored = useCallback(async (id: string) => {
    try {
      setProjects(await backend.restoreProject(id))
      setIgnoredProjects(await backend.getIgnoredProjects())
      notify('项目已恢复', '可以重新扫描，或立即在列表中看到它')
    } catch (error) { notify('恢复失败', String(error)) }
  }, [notify])

  useEffect(() => {
    if (!isTauri) return
    let mounted = true
    const unlisteners = [
      onProjectsUpdated(() => {
        if (!mounted) return
        void refreshBootstrap().catch((error) => { if (mounted) notify('读取本地数据失败', String(error)) })
      }),
      onProjectsScanFailed((message) => { if (mounted) notify('项目扫描失败', message) }),
      onProcessLog((event) => {
        if (!mounted) return
        setNativeLogs((current) => ({
          ...current,
          [event.projectId]: [...(current[event.projectId] ?? []).slice(-1999), { time: event.time, text: event.text, tone: event.tone }],
        }))
      }),
      onProcessState((event) => {
        if (!mounted) return
        setProjects((items) => items.map((item) => item.id === event.projectId
          ? { ...item, status: event.status, port: event.port }
          : item))
      }),
      onClipboardUpdated((items) => { if (mounted) setClipboardItems(items) }),
      onClipboardPauseChanged((paused) => { if (mounted) setClipboardPaused(paused) }),
      onClipboardSkipped((message) => notify('剪切板', message)),
      onClipboardSaveFailed((message) => { if (mounted) notify('剪切板保存失败', message) }),
      onNavigate((next) => {
        if (!mounted) return
        setView(isViewId(next) ? next : 'overview')
        setQuickOpen(false)
        setCommandOpen(false)
      }),
      onQuitRequested(() => setQuitOpen(true)),
    ]
    void Promise.all(unlisteners)
      .then(() => { if (mounted) return refreshBootstrap() })
      .catch((error) => { if (mounted) notify('读取本地数据失败', String(error)) })
    return () => {
      mounted = false
      unlisteners.forEach((item) => void item.then((unlisten) => unlisten()))
    }
  }, [refreshBootstrap, notify])

  const loadLogs = useCallback((id: string) => {
    if (!isTauri) return
    void backend.getLogs(id).then((items) => {
      setNativeLogs((current) => ({ ...current, [id]: items }))
    }).catch(() => undefined)
  }, [])

  const clearNativeLogs = useCallback((id: string) => {
    setNativeLogs((current) => ({ ...current, [id]: [] }))
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setQuickOpen(false)
        setCommandOpen((open) => !open)
      }
      if ((event.metaKey || event.ctrlKey) && event.key === ',') {
        event.preventDefault()
        setCommandOpen(false)
        setView('settings')
      }
      if (event.key === 'Escape') {
        setQuickOpen(false)
        setCommandOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    if (view !== 'settings' || !isTauri) return
    let active = true
    void Promise.all([backend.getIgnoredProjects(), bootstrapNative()])
      .then(([ignored, bootstrap]) => {
        if (!active) return
        setIgnoredProjects(ignored)
        setScanRoots(bootstrap.scanRoots)
        setDataDir(bootstrap.dataDir)
      })
      .catch((error) => { if (active) notify('读取设置失败', String(error)) })
    return () => { active = false }
  }, [view, notify])

  const changeView = useCallback((next: ViewId) => {
    setView(next)
    setQuickOpen(false)
    setCommandOpen(false)
  }, [])

  const handleToggleQuickPanel = useCallback(() => {
    setQuickOpen((open) => !open)
  }, [])

  const handleOpenCommand = useCallback(() => {
    setQuickOpen(false)
    setCommandOpen(true)
  }, [])

  const handleNotifyView = useCallback(() => {
    changeView('reminders')
  }, [changeView])

  const handleDragError = useCallback((message: string) => {
    notify('窗口拖动失败', message)
  }, [notify])

  const handleRestoreProject = useCallback((id: string) => {
    void restoreIgnored(id)
  }, [restoreIgnored])

  const toggleProjectFromPalette = useCallback((project: Project) => {
    const active = project.status === 'running' || project.status === 'starting'
    if (active) {
      if (isTauri) {
        void backend.stop(project.id).then(() => notify(`${project.name} 正在停止`)).catch((error) => notify('停止失败', String(error)))
      } else {
        setProjects((items) => items.map((item) => item.id === project.id ? { ...item, status: 'stopped', port: undefined } : item))
        notify(`${project.name} 已停止`)
      }
    } else if (project.runnable) {
      if (isTauri) {
        void backend.start(project.id).then(() => notify(`${project.name} 正在启动`)).catch((error) => notify('启动失败', String(error)))
      } else {
        setProjects((items) => items.map((item) => item.id === project.id ? { ...item, status: 'running', port: item.port ?? 5173 } : item))
        notify(`${project.name} 已启动`)
      }
    } else {
      setView('projects')
      notify('需要先配置启动命令', project.name)
    }
  }, [notify])

  const copyClipboardFromPalette = useCallback((item: ClipboardItem) => {
    if (isTauri) {
      void backend.copyClipboardItem(item.id).then(() => notify('已复制到剪切板', item.content)).catch((error) => notify('复制失败', String(error)))
    } else {
      void navigator.clipboard?.writeText(item.content).catch(() => undefined)
      notify('已复制到剪切板', item.content)
    }
  }, [notify])

  const quit = async (mode: 'stopped' | 'left') => {
    if (isTauri) {
      try {
        await backend.quit(mode)
        return
      } catch (error) {
        setQuitOpen(false)
        notify('退出未完成', String(error))
        return
      }
    }
    if (mode === 'stopped') setProjects((current) => current.map((project) => project.status === 'running' ? { ...project, status: 'stopped', port: undefined } : project))
    else setProjects((current) => current.map((project) => project.status === 'running' ? { ...project, status: 'unmanaged' } : project))
    setQuitOpen(false)
    setQuickOpen(false)
    setQuitMode(mode)
  }

  if (quitMode) {
    return (
      <main className="quit-screen">
        <BrandMark />
        <span className="eyebrow">SESSION ENDED</span>
        <h1>Dockyard 已退出</h1>
        <p>{quitMode === 'stopped' ? '由应用托管的服务已停止。此退出画面仅用于原型演示。' : '服务已保留并标记为未托管。此退出画面仅用于原型演示。'}</p>
        <Button variant="primary" onClick={() => setQuitMode(null)}><Play size={14} />重新打开原型</Button>
      </main>
    )
  }

  return (
    <main className="app-shell">
      <div className="desktop-window">
        <TitleBar
          runningCount={running.length}
          quickOpen={quickOpen}
          onToggleQuickPanel={handleToggleQuickPanel}
          onNotify={handleNotifyView}
          onDragError={handleDragError}
        />
        <div className="app-body">
          <Sidebar
            view={view}
            onViewChange={changeView}
            runningCount={running.length}
            clipboardPaused={clipboardPaused}
            onClipboardPause={handleClipboardPause}
            theme={theme}
            onThemeChange={setTheme}
            onOpenCommand={handleOpenCommand}
          />
          <div className="main-content" key={view}>
            <Workspace
              view={view}
              onNavigate={changeView}
              projects={projects}
              setProjects={setProjects}
              clipboardItems={clipboardItems}
              setClipboardItems={setClipboardItems}
              memos={memos}
              setMemos={setMemos}
              clipboardPaused={clipboardPaused}
              setClipboardPaused={handleClipboardPause}
              notify={notify}
              backend={isTauri ? backend : undefined}
              scanRoots={scanRoots}
              nativeLogs={nativeLogs}
              loadLogs={loadLogs}
              clearNativeLogs={clearNativeLogs}
              refreshBootstrap={refreshBootstrap}
              ignoredProjects={ignoredProjects}
              onRestoreProject={handleRestoreProject}
              onDeleteProject={deleteIgnored}
              dataDir={dataDir}
            />
          </div>
        </div>
        {quickOpen && (
          <QuickPanelOverlay
            projects={projects}
            clipboardPaused={clipboardPaused}
            onClose={() => setQuickOpen(false)}
            onNavigate={changeView}
            onSearch={() => { setQuickOpen(false); setCommandOpen(true) }}
            onToggleClipboardPause={handleClipboardPause}
            onStopProject={(project) => {
              if (isTauri) {
                void backend.stop(project.id).then(() => notify(`${project.name} 正在停止`)).catch((error) => notify('停止失败', String(error)))
              } else {
                setProjects((items) => items.map((item) => item.id === project.id ? { ...item, status: 'stopped', port: undefined } : item))
                notify(`${project.name} 已停止`)
              }
            }}
            onOpenSettings={() => changeView('settings')}
            onQuit={() => { setQuickOpen(false); setQuitOpen(true) }}
          />
        )}
        <CommandPalette
          open={commandOpen}
          onClose={() => setCommandOpen(false)}
          projects={projects}
          clipboardItems={clipboardItems}
          memos={memos}
          clipboardPaused={clipboardPaused}
          theme={theme}
          onNavigate={changeView}
          onToggleProject={toggleProjectFromPalette}
          onCopyClipboard={copyClipboardFromPalette}
          onToggleClipboardPause={handleClipboardPause}
          onThemeChange={setTheme}
        />
      </div>
      <ToastStack toasts={toasts} />
      <Modal
        open={quitOpen}
        onOpenChange={setQuitOpen}
        title="退出 Dockyard？"
        description={running.length ? `仍有 ${running.length} 个由应用托管的服务正在运行。` : '当前没有运行中的服务。'}
      >
        <div className="dialog-body quit-dialog-body">
          <div className="quit-summary"><ExternalLink size={18} /><div><strong>{running.length ? '选择如何处理运行中的服务' : '可以安全退出'}</strong><p>关闭主窗口不会退出应用；只有这里会结束菜单栏驻留。</p></div></div>
        </div>
        <div className="dialog-actions quit-actions">
          <Button onClick={() => setQuitOpen(false)}>取消</Button>
          {running.length > 0 && <Button onClick={() => void quit('left')}>保留服务并退出</Button>}
          <Button variant="danger" onClick={() => void quit('stopped')}>{running.length ? '停止服务并退出' : '退出原型'}</Button>
        </div>
      </Modal>
    </main>
  )
}
