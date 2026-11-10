import { listen } from '@tauri-apps/api/event'
import { useCallback, useEffect, useState } from 'react'
import { Bell, ChevronRight, CircleStop, Clipboard, Command, ExternalLink, FolderKanban, Menu, Pause, Play, Settings, X } from 'lucide-react'
import Sidebar, { BrandMark } from './components/Sidebar'
import ProjectsView from './components/ProjectsView'
import ServicesView from './components/ServicesView'
import ClipboardView from './components/ClipboardView'
import MemosView from './components/MemosView'
import SettingsView from './components/SettingsView'
import { Button, IconButton, Modal, ToastStack } from './components/ui'
import { initialClipboard, initialMemos, initialProjects } from './data'
import {
  backend, bootstrapNative, isTauri, onClipboardPauseChanged, onClipboardSkipped,
  onClipboardUpdated, onNavigate, onProcessLog, onProcessState, onQuitRequested,
} from './backend'
import type { IgnoredProject, ProjectLog } from './backend'
import type { ToastMessage, ViewId } from './types'
import useWorkspaceTheme from './useWorkspaceTheme'
import { startTitlebarDrag } from './desktopInteractions'

export default function App() {
  const [view, setView] = useState<ViewId>('projects')
  const [projects, setProjects] = useState(initialProjects)
  const [clipboardItems, setClipboardItems] = useState(initialClipboard)
  const [memos, setMemos] = useState(initialMemos)
  const [clipboardPaused, setClipboardPaused] = useState(false)
  const [quickOpen, setQuickOpen] = useState(false)
  const [quitOpen, setQuitOpen] = useState(false)
  const [quitMode, setQuitMode] = useState<'stopped' | 'left' | null>(null)
  const [toasts, setToasts] = useState<ToastMessage[]>([])
  const [scanRoots, setScanRoots] = useState<string[]>([])
  const [ignoredProjects, setIgnoredProjects] = useState<IgnoredProject[]>([])
  const [dataDir, setDataDir] = useState('')
  const [nativeLogs, setNativeLogs] = useState<Record<string, ProjectLog[]>>({})
  const running = projects.filter((project) => ['running', 'starting', 'stopping'].includes(project.status))

  const notify = useCallback((title: string, description?: string) => {
    const id = Date.now() + Math.random()
    setToasts((current) => [...current.slice(-2), { id, title, description }])
    window.setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 3600)
  }, [])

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

  const handleClipboardPause = useCallback((paused: boolean) => {
    setClipboardPaused(paused)
    if (isTauri) {
      void backend.setClipboardPaused(paused).catch((error) => notify('暂停设置失败', String(error)))
    }
  }, [notify])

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
    void refreshBootstrap().then(async () => {
      // 应用启动时触发的后台扫描此时可能刚完成，再取一次结果。
      const data = await bootstrapNative()
      if (mounted) {
        setProjects(data.projects)
        setScanRoots(data.scanRoots)
        setDataDir(data.dataDir)
      }
    }).catch(() => notify('读取本地数据失败', '请检查数据目录权限'))
    const unlisteners = [
      listen('projects-updated', () => void refreshBootstrap()),
      onProcessLog((event) => {
        setNativeLogs((current) => ({
          ...current,
          [event.projectId]: [...(current[event.projectId] ?? []).slice(-1999), event],
        }))
      }),
      onProcessState((event) => {
        setProjects((current) => current.map((project) => project.id === event.projectId
          ? { ...project, status: event.status, port: event.port }
          : project))
      }),
      onClipboardUpdated((items) => setClipboardItems(items)),
      onClipboardPauseChanged((paused) => setClipboardPaused(paused)),
      onClipboardSkipped((message) => notify('剪切板', message)),
      onNavigate((next) => setView((['projects', 'services', 'clipboard', 'memos', 'settings'].includes(next) ? next : 'projects') as ViewId)),
      // 菜单栏“退出”在有托管服务时打开确认弹窗。
      onQuitRequested(() => setQuitOpen(true)),
    ]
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
        setView('projects')
        window.setTimeout(() => document.querySelector<HTMLInputElement>('.project-toolbar input')?.focus(), 50)
      }
      if ((event.metaKey || event.ctrlKey) && event.key === ',') {
        event.preventDefault()
        setView('settings')
      }
      if (event.key === 'Escape') setQuickOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const changeView = (next: ViewId) => {
    setView(next)
    setQuickOpen(false)
    // 进入设置时刷新忽略列表与扫描根目录，确保移除项目后立刻可见。
    if (next === 'settings' && isTauri) {
      void Promise.all([backend.getIgnoredProjects(), bootstrapNative()])
        .then(([ignored, bootstrap]) => {
          setIgnoredProjects(ignored)
          setScanRoots(bootstrap.scanRoots)
          setDataDir(bootstrap.dataDir)
        })
        .catch(() => undefined)
    }
  }

  const quit = async (mode: 'stopped' | 'left') => {
    if (isTauri) {
      try {
        await backend.quit(mode)
        // 应用已退出；若仍在运行说明被拦截，无需切换界面。
        return
      } catch (error) {
        setQuitOpen(false)
        notify('退出未完成', String(error))
        return
      }
    }
    if (mode === 'stopped') setProjects((current) => current.map((project) => ({ ...project, status: 'stopped', port: undefined })))
    else setProjects((current) => current.map((project) => project.status === 'running' ? { ...project, status: 'unmanaged' } : project))
    setQuitOpen(false)
    setQuickOpen(false)
    setQuitMode(mode)
  }

  if (quitMode) return (
    <main className="quit-screen"><BrandMark /><span className="eyebrow">SESSION ENDED</span><h1>Dockyard 已退出</h1><p>{quitMode === 'stopped' ? '由应用托管的服务已停止。此退出画面仅用于原型演示。' : '服务已保留并标记为未托管。此退出画面仅用于原型演示。'}</p><Button variant="primary" onClick={() => setQuitMode(null)}><Play size={14} />重新打开原型</Button></main>
  )

  return (
    <main className="app-shell">
      <div className="desktop-window">
        <header className={isTauri ? 'titlebar titlebar-native' : 'titlebar'} onMouseDown={(event) => startTitlebarDrag(event, (error) => notify('窗口拖动失败', error))}>
          {!isTauri && <div className="traffic-lights" aria-hidden="true"><span className="traffic-red" /><span className="traffic-yellow" /><span className="traffic-green" /></div>}
          {isTauri && <div className="titlebar-native-buttons" aria-hidden="true" />}
          <div className="titlebar-title"><span className="titlebar-dock-icon"><BrandMark small /></span><strong>Dockyard</strong><span>—</span><span>本地开发工作台</span></div>
          <div className="titlebar-actions"><span className="local-status"><span />本地工作区</span><IconButton label="通知" onClick={() => notify('没有新通知', '所有服务都在正常工作')}><Bell size={15} /></IconButton><button className={quickOpen ? 'menubar-button active' : 'menubar-button'} onClick={() => setQuickOpen((open) => !open)}><Menu size={14} /><span>菜单栏</span></button></div>
        </header>
        <div className="app-body">
          <Sidebar view={view} onViewChange={changeView} runningCount={running.length} clipboardPaused={clipboardPaused} onClipboardPause={handleClipboardPause} theme={theme} onThemeChange={setTheme} />
          <div className="main-content" key={view}>
            {view === 'projects' && <ProjectsView projects={projects} setProjects={setProjects} notify={notify} backend={isTauri ? backend : undefined} scanRoots={scanRoots} nativeLogs={nativeLogs} loadLogs={loadLogs} clearNativeLogs={clearNativeLogs} refreshBootstrap={refreshBootstrap} key={isTauri ? 'native' : 'demo'} />}
            {view === 'services' && <ServicesView notify={notify} />}
            {view === 'clipboard' && <ClipboardView items={clipboardItems} setItems={setClipboardItems} paused={clipboardPaused} setPaused={handleClipboardPause} notify={notify} backend={isTauri ? backend : undefined} />}
            {view === 'memos' && <MemosView memos={memos} setMemos={setMemos} notify={notify} backend={isTauri ? backend : undefined} />}
            {view === 'settings' && <SettingsView theme={theme} onThemeChange={setTheme} notify={notify} backend={isTauri ? backend : undefined} ignoredProjects={ignoredProjects} onRestoreProject={restoreIgnored} dataDir={dataDir} scanRoots={scanRoots} />}
          </div>
        </div>
        {quickOpen && <div className="quick-panel">
          <div className="quick-panel-header"><div><BrandMark small /><strong>Dockyard</strong></div><IconButton label="关闭菜单栏面板" onClick={() => setQuickOpen(false)}><X size={15} /></IconButton></div>
          <button className="quick-search" onClick={() => { changeView('projects'); window.setTimeout(() => document.querySelector<HTMLInputElement>('.project-toolbar input')?.focus(), 50) }}><Command size={15} /><span>搜索项目与操作</span><kbd>⌘ K</kbd></button>
          <div className="quick-section-title"><span>正在运行</span><strong>{running.length}</strong></div>
          <div className="quick-running-list">{running.length ? running.map((project) => <div className="quick-running-item" key={project.id}><button onClick={() => changeView('projects')}><span className="running-pulse" /><span><strong>{project.name}</strong><small>{project.port ? `localhost:${project.port}` : '正在启动服务'}</small></span></button><IconButton label={`停止 ${project.name}`} className="is-danger" onClick={() => { if (isTauri) { void backend.stop(project.id).then(() => notify(`${project.name} 正在停止`)).catch((error) => notify('停止失败', String(error))) } else { setProjects((current) => current.map((item) => item.id === project.id ? { ...item, status: 'stopped', port: undefined } : item)); notify(`${project.name} 已停止`) } }}><CircleStop size={15} /></IconButton></div>) : <p className="quick-empty">当前没有运行中的项目</p>}</div>
          <div className="quick-section-title"><span>快速操作</span></div>
          <button className="quick-action" onClick={() => changeView('projects')}><FolderKanban size={16} /><span>打开项目管理</span><ChevronRight size={14} /></button>
          <button className="quick-action" onClick={() => handleClipboardPause(!clipboardPaused)}>{clipboardPaused ? <Play size={16} /> : <Pause size={16} />}<span>{clipboardPaused ? '恢复剪切板记录' : '暂停剪切板记录'}</span><span className={clipboardPaused ? 'quick-state paused' : 'quick-state'}>{clipboardPaused ? '已暂停' : '记录中'}</span></button>
          <button className="quick-action" onClick={() => changeView('clipboard')}><Clipboard size={16} /><span>查看剪切板</span><ChevronRight size={14} /></button>
          <div className="quick-panel-footer"><button onClick={() => changeView('settings')}><Settings size={14} />设置</button><span>数据仅在此 Mac</span><button onClick={() => { setQuickOpen(false); setQuitOpen(true) }}>退出</button></div>
        </div>}
      </div>
      <ToastStack toasts={toasts} />
      <Modal open={quitOpen} onOpenChange={setQuitOpen} title="退出 Dockyard？" description={running.length ? `仍有 ${running.length} 个由应用托管的服务正在运行。` : '当前没有运行中的服务。'}>
        <div className="dialog-body quit-dialog-body"><div className="quit-summary"><ExternalLink size={18} /><div><strong>{running.length ? '选择如何处理运行中的服务' : '可以安全退出'}</strong><p>关闭主窗口不会退出应用；只有这里会结束菜单栏驻留。</p></div></div></div>
        <div className="dialog-actions quit-actions"><Button onClick={() => setQuitOpen(false)}>取消</Button>{running.length > 0 && <Button onClick={() => quit('left')}>保留服务并退出</Button>}<Button variant="danger" onClick={() => quit('stopped')}>{running.length ? '停止服务并退出' : '退出原型'}</Button></div>
      </Modal>
    </main>
  )
}
