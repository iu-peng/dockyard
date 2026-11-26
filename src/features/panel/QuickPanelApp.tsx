import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import {
  Bell, Clipboard, ExternalLink, FolderKanban, Laptop, LogOut, Network, RefreshCw, Search, Settings,
} from 'lucide-react'
import { BrandMark } from '../../components/layout/BrandMark'
import { Button, IconButton } from '../../components/ui'
import { cn } from '../../lib/cn'
import { initialClipboard, initialLogs, initialProjects } from '../../data/seed'
import useWorkspaceTheme from '../../hooks/useWorkspaceTheme'
import {
  backend, bootstrapNative, isTauri, onClipboardPauseChanged, onClipboardUpdated, onProcessLog, onProcessState,
} from '../../lib/backend'
import type { ProjectLog } from '../../lib/backend'
import type { ClipboardItem, Project, QuickCommand, ViewId } from '../../types'
import ClipboardPage from '../clipboard/ClipboardPage'
import { useReminders } from '../reminders/hooks/useReminders'
import { PanelReminders } from './components/PanelReminders'
import { PanelProjects } from './components/PanelProjects'
import { PanelServices } from './components/PanelServices'
import { PanelSystem } from './components/PanelSystem'

type PanelTab = 'system' | 'projects' | 'services' | 'clipboard' | 'reminders'
const PANEL_TAB_STORAGE_KEY = 'dockyard-panel-tab'
const VALID_PANEL_TABS: PanelTab[] = ['system', 'projects', 'services', 'clipboard', 'reminders']

function loadSavedTab(): PanelTab {
  try {
    const saved = window.localStorage.getItem(PANEL_TAB_STORAGE_KEY) as PanelTab | null
    if (saved && VALID_PANEL_TABS.includes(saved)) return saved
  } catch {
    // ignore storage errors
  }
  return 'system'
}

/** 菜单栏悬浮面板：本机状态、项目、服务、剪切板与通知的快速入口，并缓存上次打开的 Tab。 */
export default function QuickPanelApp() {
  const [projects, setProjects] = useState<Project[]>(isTauri ? [] : initialProjects)
  const [clipboard, setClipboard] = useState<ClipboardItem[]>(isTauri ? [] : initialClipboard)
  const [paused, setPaused] = useState(false)
  const [tab, setTab] = useState<PanelTab>(loadSavedTab)
  const reminderList = useReminders(tab === 'reminders')
  const [query, setQuery] = useState('')
  const [confirmQuit, setConfirmQuit] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [theme] = useWorkspaceTheme()
  const [loading, setLoading] = useState(false)
  const [serviceRefresh, setServiceRefresh] = useState(0)
  const [systemRefresh, setSystemRefresh] = useState(0)
  const [serviceSpinning, setServiceSpinning] = useState(false)
  const [serviceScanTime, setServiceScanTime] = useState<Date | null>(null)
  const [projectLogs, setProjectLogs] = useState<Record<string, ProjectLog[]>>((): Record<string, ProjectLog[]> => (
    isTauri ? {} : {
      atlas: initialLogs,
      relay: [
        { time: '13:08:01', text: 'npm run dev', tone: 'command' },
        { time: '13:08:02', text: 'Starting Relay API server…', tone: 'muted' },
        { time: '13:08:02', text: 'Ready · listening on http://localhost:4100', tone: 'success' },
      ],
    }
  ))
  const [runLabels, setRunLabels] = useState<Record<string, string>>({})
  const [exitCodes, setExitCodes] = useState<Record<string, number | null>>({})
  const [pinnedConsoles, setPinnedConsoles] = useState<Record<string, boolean>>({})
  const [collapsedConsoles, setCollapsedConsoles] = useState<Record<string, boolean>>({})
  const feedbackTimer = useRef<number | undefined>(undefined)
  const spinTimer = useRef<number | undefined>(undefined)
  const manualStopIds = useRef<Set<string>>(new Set())
  const demoTimers = useRef<number[]>([])

  const selectTab = useCallback((next: PanelTab) => {
    setTab(next)
    setQuery('')
    try {
      window.localStorage.setItem(PANEL_TAB_STORAGE_KEY, next)
    } catch {
      // ignore storage errors
    }
  }, [])

  const flash = useCallback((message: string, description?: string) => {
    setFeedback(description ? `${message} · ${description}` : message)
    window.clearTimeout(feedbackTimer.current)
    feedbackTimer.current = window.setTimeout(() => setFeedback(''), 3200)
  }, [])

  useEffect(() => () => {
    window.clearTimeout(feedbackTimer.current)
    window.clearTimeout(spinTimer.current)
    demoTimers.current.forEach((timer) => window.clearTimeout(timer))
  }, [])

  const load = useCallback(async () => {
    if (!isTauri) return
    const [bootstrap, items, pauseState] = await Promise.all([bootstrapNative(), backend.getClipboardItems(), backend.getClipboardPaused()])
    setProjects(bootstrap.projects)
    setClipboard(items)
    setPaused(pauseState)
    const activeProjects = bootstrap.projects.filter((project) => ['running', 'starting', 'stopping'].includes(project.status))
    if (activeProjects.length > 0) {
      const fetched = await Promise.all(
        activeProjects.map(async (project) => [project.id, (await backend.getLogs(project.id).catch(() => [])).slice(-200)] as const),
      )
      setProjectLogs((current) => {
        const next = { ...current }
        for (const [id, logs] of fetched) {
          if (logs.length > 0 || !next[id]) next[id] = logs
        }
        return next
      })
    }
  }, [])

  useEffect(() => {
    void load().catch((error) => flash('读取本地数据失败', String(error)))
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('[role="dialog"]')) {
        if (isTauri) void backend.hideQuickWindow()
      }
    }
    window.addEventListener('keydown', onKey)
    const unlisteners = isTauri ? [
      listen('quick-opened', () => {
        setConfirmQuit(false)
        setSystemRefresh((value) => value + 1)
        void load().catch((error) => flash(String(error)))
      }),
      listen('projects-updated', () => void load()),
      onProcessLog((event) => {
        setProjectLogs((current) => ({
          ...current,
          [event.projectId]: [...(current[event.projectId] ?? []).slice(-199), { time: event.time, text: event.text, tone: event.tone }],
        }))
      }),
      onProcessState((event) => {
        setProjects((current) => current.map((project) => project.id === event.projectId ? { ...project, status: event.status, port: event.port } : project))
        if (event.status === 'starting' || event.status === 'running') {
          manualStopIds.current.delete(event.projectId)
          setExitCodes((current) => ({ ...current, [event.projectId]: null }))
        } else if (event.status === 'stopped') {
          const code = event.exitCode ?? null
          setExitCodes((current) => ({ ...current, [event.projectId]: code }))
          if (manualStopIds.current.has(event.projectId)) {
            manualStopIds.current.delete(event.projectId)
            setPinnedConsoles((current) => ({ ...current, [event.projectId]: false }))
          } else if (code !== null && code !== 0) {
            setPinnedConsoles((current) => ({ ...current, [event.projectId]: true }))
          }
        }
      }),
      onClipboardUpdated(setClipboard),
      onClipboardPauseChanged(setPaused),
    ] : []
    return () => {
      window.removeEventListener('keydown', onKey)
      unlisteners.forEach((item) => void item.then((off) => off()))
    }
  }, [load, flash])

  const openMain = async (view: ViewId) => {
    if (!isTauri) { window.location.href = `/?view=${view}`; return }
    try { await backend.showMainWindow(view); await backend.hideQuickWindow() }
    catch (error) { flash('打开失败', String(error)) }
  }

  const run = async (project: Project, quick?: QuickCommand) => {
    const label = quick?.name ?? 'Dev'
    manualStopIds.current.delete(project.id)
    setRunLabels((current) => ({ ...current, [project.id]: label }))
    setExitCodes((current) => ({ ...current, [project.id]: null }))
    setPinnedConsoles((current) => ({ ...current, [project.id]: true }))
    setCollapsedConsoles((current) => ({ ...current, [project.id]: false }))
    setProjectLogs((current) => ({ ...current, [project.id]: [] }))
    setProjects((current) => current.map((item) => item.id === project.id ? { ...item, status: 'starting' } : item))
    try {
      if (isTauri) {
        if (quick) await backend.runQuickCommand(project.id, quick.id)
        else await backend.start(project.id)
      } else {
        const now = () => new Date().toTimeString().slice(0, 8)
        const commandText = (quick?.command ?? project.command).replaceAll('\n', ' && ')
        const demoLines: Array<[number, string, string]> = [
          [0, commandText || 'pnpm dev', 'command'],
          [120, `Starting managed process · ${project.name}`, 'muted'],
          [260, 'Resolving workspace dependencies…', 'muted'],
          [420, 'Compiling modules (12 / 48)…', 'muted'],
          [580, 'Compiling modules (48 / 48)…', 'muted'],
          [740, 'Built in 620 ms', 'muted'],
          [900, `➜  Local:   http://localhost:${project.port ?? 5173}/`, 'success'],
          [1060, 'Watching for file changes…', 'muted'],
        ]
        demoLines.forEach(([delay, text, tone]) => {
          const timer = window.setTimeout(() => {
            setProjectLogs((current) => ({
              ...current,
              [project.id]: [...(current[project.id] ?? []).slice(-199), { time: now(), text, tone }],
            }))
          }, delay)
          demoTimers.current.push(timer)
        })
        const readyTimer = window.setTimeout(() => {
          setProjects((current) => current.map((item) => item.id === project.id ? { ...item, status: 'running', port: item.port ?? 5173 } : item))
        }, 900)
        demoTimers.current.push(readyTimer)
      }
      flash(`正在运行 ${label}`)
    } catch (error) {
      const message = String(error)
      setProjects((current) => current.map((item) => item.id === project.id ? { ...item, status: 'stopped' } : item))
      setExitCodes((current) => ({ ...current, [project.id]: 1 }))
      setProjectLogs((current) => ({
        ...current,
        [project.id]: [...(current[project.id] ?? []).slice(-199), { time: new Date().toTimeString().slice(0, 8), text: message, tone: 'error' }],
      }))
      flash('启动失败', message)
    }
  }

  const stop = async (project: Project) => {
    manualStopIds.current.add(project.id)
    try {
      if (isTauri) await backend.stop(project.id)
      else {
        manualStopIds.current.delete(project.id)
        setPinnedConsoles((current) => ({ ...current, [project.id]: false }))
        setProjects((current) => current.map((item) => item.id === project.id ? { ...item, status: 'stopped', port: undefined } : item))
      }
      flash('停止结果', `${project.name} 已停止`)
    } catch (error) {
      manualStopIds.current.delete(project.id)
      flash('停止失败', String(error))
    }
  }

  const restart = async (project: Project) => {
    manualStopIds.current.delete(project.id)
    setExitCodes((current) => ({ ...current, [project.id]: null }))
    setPinnedConsoles((current) => ({ ...current, [project.id]: true }))
    setCollapsedConsoles((current) => ({ ...current, [project.id]: false }))
    setProjectLogs((current) => ({ ...current, [project.id]: [] }))
    try { if (isTauri) await backend.restart(project.id); else await run(project); flash('正在重启') }
    catch (error) { flash('重启失败', String(error)) }
  }

  const toggleConsoleCollapse = useCallback((projectId: string) => {
    setCollapsedConsoles((current) => ({ ...current, [projectId]: !current[projectId] }))
  }, [])

  const dismissConsole = useCallback((projectId: string) => {
    setPinnedConsoles((current) => ({ ...current, [projectId]: false }))
  }, [])

  const openProject = async (project: Project, target: string) => {
    try { if (isTauri) await backend.openProject(project.id, target); else flash(`在 ${target} 打开`, project.name) }
    catch (error) { flash('打开失败', String(error)) }
  }

  const copyPath = async (project: Project) => {
    try { if (isTauri) await backend.copyText(project.path); else await navigator.clipboard.writeText(project.path); flash('项目路径已复制') }
    catch (error) { flash('复制失败', String(error)) }
  }

  const togglePause = async (next: boolean) => {
    try { setPaused(isTauri ? await backend.setClipboardPaused(next) : next) }
    catch (error) { flash('暂停设置失败', String(error)) }
  }

  const scan = async () => {
    setLoading(true)
    try { if (isTauri) setProjects(await backend.scanAll()); flash('项目列表已刷新') }
    catch (error) { flash('扫描失败', String(error)) }
    finally { setLoading(false) }
  }

  const refreshServices = useCallback(() => {
    setServiceSpinning(true)
    setServiceRefresh((value) => value + 1)
    window.clearTimeout(spinTimer.current)
    spinTimer.current = window.setTimeout(() => setServiceSpinning(false), 900)
  }, [])

  const quit = async (mode: 'stopped' | 'left') => {
    try { if (isTauri) await backend.quit(mode); else setConfirmQuit(false) }
    catch (error) { flash('退出失败', String(error)) }
  }

  const running = useMemo(
    () => projects.filter((project) => ['running', 'starting', 'stopping'].includes(project.status)),
    [projects],
  )
  const requestQuit = () => {
    if (running.length > 0) { setConfirmQuit(true); return }
    void quit('stopped')
  }
  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return projects
    return projects.filter((project) => `${project.name} ${project.path}`.toLowerCase().includes(keyword))
  }, [projects, query])
  const filteredClipboard = useMemo(
    () => clipboard.filter((item) => `${item.content} ${item.path ?? ''} ${item.source}`.toLowerCase().includes(query.toLowerCase())),
    [clipboard, query],
  )

  const search = {
    system: ['', ''],
    projects: ['搜索项目', '搜索项目、路径…'],
    services: ['搜索服务', '搜索服务、端口…'],
    clipboard: ['搜索剪切板', '搜索剪切板内容…'],
    reminders: ['搜索提醒', '搜索提醒标题或描述…'],
  }[tab]

  const mainViewForTab: ViewId = tab === 'system' ? 'overview' : tab
  const serviceScanText = serviceScanTime
    ? `上次扫描 ${serviceScanTime.toLocaleTimeString('zh-CN', { hour12: false })}`
    : '正在读取本机服务…'

  return (
    <div className="panel-root workspace-panel">
      <header className="panel-header">
        <div className="panel-brand"><BrandMark small /><strong>Dockyard</strong></div>
        <div className="panel-header-actions">
          {tab === 'system' && (
            <IconButton label="刷新本机状态" onClick={() => setSystemRefresh((v) => v + 1)}><RefreshCw size={14} /></IconButton>
          )}
          <IconButton label="打开主窗口" onClick={() => void openMain(mainViewForTab)}><ExternalLink size={15} /></IconButton>
          <IconButton label="打开设置" onClick={() => void openMain('settings')}><Settings size={15} /></IconButton>
          <IconButton label="退出 Dockyard" onClick={requestQuit}><LogOut size={15} /></IconButton>
        </div>
      </header>
      <nav className="panel-tabs workspace-tabs" aria-label="工作区">
        <button className={cn(tab === 'system' && 'active')} onClick={() => selectTab('system')}><Laptop size={12} />本机</button>
        <button className={cn(tab === 'projects' && 'active')} onClick={() => selectTab('projects')}><FolderKanban size={12} />项目<span>{projects.length}</span></button>
        <button className={cn(tab === 'services' && 'active')} onClick={() => selectTab('services')}><Network size={12} />服务</button>
        <button className={cn(tab === 'clipboard' && 'active')} onClick={() => selectTab('clipboard')}><Clipboard size={12} />剪贴板</button>
        <button className={cn(tab === 'reminders' && 'active')} aria-pressed={tab === 'reminders'}
          onClick={() => selectTab('reminders')}><Bell size={12} />通知</button>
      </nav>
      {confirmQuit ? (
        <div className="panel-quit-confirm" role="alertdialog" aria-labelledby="panel-quit-title" aria-describedby="panel-quit-description">
          <strong id="panel-quit-title">退出 Dockyard？</strong>
          <p id="panel-quit-description">还有 {running.length} 个托管服务正在运行。</p>
          <div className="panel-quit-actions">
            <Button size="sm" onClick={() => void quit('left')}>保留服务并退出</Button>
            <Button variant="danger" size="sm" onClick={() => void quit('stopped')}>停止服务并退出</Button>
            <Button variant="ghost" size="sm" autoFocus onClick={() => setConfirmQuit(false)}>取消</Button>
          </div>
        </div>
      ) : (
        <>
          {tab !== 'system' && (
            <div className="panel-search-row">
              <div className="search-field">
                <Search size={13} />
                <input
                  aria-label={search[0]}
                  placeholder={search[1]}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              {tab !== 'clipboard' && (
                <IconButton
                  label={tab === 'projects' ? '重新扫描项目' : tab === 'services' ? '刷新服务列表' : '刷新提醒列表'}
                  onClick={() => tab === 'projects' ? void scan() : tab === 'services' ? refreshServices() : isTauri && void reminderList.refresh()}
                >
                  <RefreshCw size={14} className={(tab === 'projects' ? loading : tab === 'services' ? serviceSpinning : reminderList.loading) ? 'spin' : ''} />
                </IconButton>
              )}
            </div>
          )}
          {tab === 'system' && <PanelSystem refreshSignal={systemRefresh} onFlash={flash} />}
          {tab === 'projects' && (
            <PanelProjects
              projects={filtered}
              projectLogs={projectLogs}
              runLabels={runLabels}
              exitCodes={exitCodes}
              pinnedConsoles={pinnedConsoles}
              collapsedConsoles={collapsedConsoles}
              onToggleConsoleCollapse={toggleConsoleCollapse}
              onDismissConsole={dismissConsole}
              onRun={(project, quick) => void run(project, quick)}
              onStop={(project) => void stop(project)}
              onRestart={(project) => void restart(project)}
              onOpenProject={(project, target) => void openProject(project, target)}
              onCopyPath={(project) => void copyPath(project)}
              onOpenMain={(view) => void openMain(view)}
              onFlash={flash}
            />
          )}
          {tab === 'services' && <PanelServices query={query} refreshSignal={serviceRefresh} onFlash={flash} onLastScanChange={setServiceScanTime} />}
          {tab === 'reminders' && <PanelReminders {...reminderList} query={query}
            onOpen={() => void openMain('reminders')} onFlash={flash} />}
          {tab === 'clipboard' && (
            <div className="panel-clipboard-workspace">
              <ClipboardPage
                items={filteredClipboard}
                setItems={setClipboard}
                paused={paused}
                setPaused={(next) => void togglePause(next)}
                notify={flash}
                backend={isTauri ? backend : undefined}
              />
            </div>
          )}
        </>
      )}
      <footer className="panel-footer">
        <span>{tab === 'services' ? serviceScanText : tab === 'clipboard' && paused ? '剪切板已暂停' : '数据仅保存在此 Mac'}</span>
        <span>{theme === 'system' ? '跟随系统' : theme === 'light' ? '浅色外观' : '深色外观'}</span>
      </footer>
      {feedback && <div className="panel-feedback" role="status">{feedback}</div>}
    </div>
  )
}
