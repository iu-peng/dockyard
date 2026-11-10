import { useCallback, useEffect, useMemo, useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { CircleStop, Clipboard, Copy, ExternalLink, FolderKanban, LogOut, MoreHorizontal, Network, NotebookPen, RefreshCw, RotateCw, Search, Settings, Terminal } from 'lucide-react'
import { BrandMark } from './components/Sidebar'
import ClipboardView from './components/ClipboardView'
import ProjectRunControl from './components/ProjectRunControl'
import { Button, IconButton, cn, EmptyState } from './components/ui'
import { backend, bootstrapNative, isTauri, onClipboardPauseChanged, onClipboardUpdated, onProcessState } from './backend'
import { listen } from '@tauri-apps/api/event'
import { initialClipboard, initialProjects } from './data'
import useWorkspaceTheme from './useWorkspaceTheme'
import { useServiceMonitor } from './useServiceMonitor'
import { projectStatusDot, projectStatusTitle } from './projectStatus'
import { browserUrl, endpointsOf, servicePorts, serviceSearchText, serviceStatusText, serviceTypeInfo, stopService } from './services'
import type { Service, StopScope } from './services'
import type { ClipboardItem, Project, QuickCommand, ViewId } from './types'

type PanelTab = 'projects' | 'services' | 'clipboard'

// 本地服务标签页：只在切到该标签时挂载，隐藏时不持续轮询本机端口。
function PanelServices({ flash, query, refreshSignal }: { flash: (message: string, description?: string) => void; query: string; refreshSignal: number }) {
  const monitor = useServiceMonitor()
  const [pendingForce, setPendingForce] = useState<string | null>(null)
  const known = monitor.lastUpdated !== null && !monitor.error
  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase().replace(/^:/, '')
    if (!keyword) return monitor.services
    return monitor.services.filter((service) => serviceSearchText(service).includes(keyword))
  }, [monitor.services, query])

  // 顶部刷新按钮通过递增信号触发一次重新扫描。
  useEffect(() => {
    if (refreshSignal > 0) monitor.refresh()
  }, [refreshSignal])

  const stop = async (service: Service) => {
    const scope: StopScope = service.treeRoot ? 'tree' : 'listener'
    try {
      if (pendingForce === service.id) {
        const forced = await stopService(service.id, scope, true)
        setPendingForce(null)
        flash('停止结果', forced.message)
      } else {
        const result = await stopService(service.id, scope)
        if (result.requiresForce) {
          setPendingForce(service.id)
          flash('进程仍未退出', '再次点击停止按钮可强制结束')
        } else flash('停止结果', result.message)
      }
      monitor.refresh()
    } catch (error) { flash('停止失败', String(error)) }
  }

  if (!monitor.supported) {
    return <div className="panel-project-scroll"><EmptyState icon={<Network size={22} />} title="请在 Dockyard 桌面端查看服务" description="浏览器无法读取本机监听端口和进程信息。" /></div>
  }

  return <div className="panel-project-scroll">
    <div className="panel-list-caption"><span>{visible.length} / {monitor.services.length} 个服务</span><span>{known ? `${visible.filter((service) => service.status === 'running').length} 个监听中` : '状态未知'}</span></div>
    {monitor.error && <div className="panel-notice">扫描失败，当前状态未知</div>}
    {visible.map((service) => {
      const type = serviceTypeInfo(service)
      const launcherOnly = service.status === 'launcher-only'
      const ports = servicePorts(service)
      const url = endpointsOf(service).map(browserUrl).find((item) => item !== null)
      const stopping = pendingForce === service.id
      return <article className="panel-service-row" key={service.id}>
        <span className="panel-service-text">
          <span className="panel-service-name">
            <span className={cn('status-dot', known && (launcherOnly ? 'is-launcher' : 'is-running'))} title={serviceStatusText(service, known)} aria-label={serviceStatusText(service, known)} />
            <strong>{service.name || '未知服务'}</strong>
            <span className="kind-chip">{type.label}</span>
          </span>
          <span className="panel-service-meta">{launcherOnly ? '启动器 PID' : 'PID'} {service.pid}{ports.length ? ` · ${ports.map((port) => `:${port}`).join(' ')}` : ''}</span>
        </span>
        <span className="panel-service-actions">
          {url && <IconButton label={`在浏览器中打开 ${url}`} onClick={() => void backend.openUrl(url).catch((error) => flash(String(error)))}><ExternalLink size={13} /></IconButton>}
          <IconButton label={stopping ? '强制停止' : '停止服务'} className={cn('is-danger', stopping && 'is-force')} disabled={!known || !service.canStop} onClick={() => void stop(service)}>{stopping ? <RotateCw size={13} /> : <CircleStop size={13} />}</IconButton>
        </span>
      </article>
    })}
    {!visible.length && !monitor.error && <div className="panel-empty-line">{monitor.lastUpdated ? '未发现监听服务' : '正在读取本机服务…'}</div>}
  </div>
}

export default function QuickPanel() {
  const [projects, setProjects] = useState<Project[]>(isTauri ? [] : initialProjects)
  const [clipboard, setClipboard] = useState<ClipboardItem[]>(isTauri ? [] : initialClipboard)
  const [paused, setPaused] = useState(false)
  const [tab, setTab] = useState<PanelTab>('projects')
  const [query, setQuery] = useState('')
  const [confirmQuit, setConfirmQuit] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [theme] = useWorkspaceTheme()
  const [loading, setLoading] = useState(false)
  const [serviceRefresh, setServiceRefresh] = useState(0)
  const [serviceSpinning, setServiceSpinning] = useState(false)
  const flash = useCallback((message: string, description?: string) => {
    setFeedback(description ? `${message} · ${description}` : message)
    window.setTimeout(() => setFeedback(''), 3200)
  }, [])

  const load = useCallback(async () => {
    if (!isTauri) return
    const [bootstrap, items, pauseState] = await Promise.all([bootstrapNative(), backend.getClipboardItems(), backend.getClipboardPaused()])
    setProjects(bootstrap.projects)
    setClipboard(items)
    setPaused(pauseState)
  }, [])

  useEffect(() => {
    void load().catch((error) => flash('读取本地数据失败', String(error)))
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !document.querySelector('[role="dialog"]')) { if (isTauri) void backend.hideQuickWindow() } }
    window.addEventListener('keydown', onKey)
    const unlisteners = isTauri ? [
      listen('quick-opened', () => { setConfirmQuit(false); void load().catch((error) => flash(String(error))) }),
      listen('projects-updated', () => void load()),
      onProcessState((event) => setProjects((current) => current.map((project) => project.id === event.projectId ? { ...project, status: event.status, port: event.port } : project))),
      onClipboardUpdated(setClipboard),
      onClipboardPauseChanged(setPaused),
    ] : []
    return () => { window.removeEventListener('keydown', onKey); unlisteners.forEach((item) => void item.then((off) => off())) }
  }, [load, flash])

  const openMain = async (view: ViewId) => {
    if (!isTauri) { window.location.href = `/?view=${view}`; return }
    try { await backend.showMainWindow(view); await backend.hideQuickWindow() }
    catch (error) { flash('打开失败', String(error)) }
  }
  const run = async (project: Project, quick?: QuickCommand) => {
    setProjects((current) => current.map((item) => item.id === project.id ? { ...item, status: 'starting' } : item))
    try {
      if (isTauri) { if (quick) await backend.runQuickCommand(project.id, quick.id); else await backend.start(project.id) }
      else setProjects((current) => current.map((item) => item.id === project.id ? { ...item, status: 'running' } : item))
      flash(`正在运行 ${quick?.name ?? 'Dev'}`)
    } catch (error) {
      setProjects((current) => current.map((item) => item.id === project.id ? { ...item, status: 'stopped' } : item))
      flash('启动失败', String(error))
    }
  }
  const stop = async (project: Project) => {
    try {
      if (isTauri) await backend.stop(project.id)
      else setProjects((current) => current.map((item) => item.id === project.id ? { ...item, status: 'stopped', port: undefined } : item))
      flash('停止结果', `${project.name} 已停止`)
    } catch (error) { flash('停止失败', String(error)) }
  }
  const restart = async (project: Project) => {
    try { if (isTauri) await backend.restart(project.id); else await run(project); flash('正在重启') }
    catch (error) { flash('重启失败', String(error)) }
  }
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
  const refreshServices = () => {
    setServiceSpinning(true)
    setServiceRefresh((value) => value + 1)
    window.setTimeout(() => setServiceSpinning(false), 900)
  }
  const quit = async (mode: 'stopped' | 'left') => {
    try { if (isTauri) await backend.quit(mode); else setConfirmQuit(false) }
    catch (error) { flash('退出失败', String(error)) }
  }
  const running = projects.filter((project) => ['running', 'starting', 'stopping'].includes(project.status))
  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return projects
    return projects.filter((project) => `${project.name} ${project.path}`.toLowerCase().includes(keyword))
  }, [projects, query])
  const filteredClipboard = clipboard.filter((item) => `${item.content} ${item.path ?? ''} ${item.source}`.toLowerCase().includes(query.toLowerCase()))

  const searchPlaceholder = tab === 'projects' ? '搜索项目、路径…' : tab === 'clipboard' ? '搜索剪切板内容…' : '搜索服务、端口…'

  return <div className="panel-root workspace-panel">
    <header className="panel-header">
      <div className="panel-brand"><BrandMark small /><strong>Dockyard</strong></div>
      <div className="panel-header-actions"><IconButton label="打开主窗口" onClick={() => void openMain(tab)}><ExternalLink size={15} /></IconButton><IconButton label="打开设置" onClick={() => void openMain('settings')}><Settings size={15} /></IconButton><IconButton label="退出 Dockyard" onClick={() => setConfirmQuit(true)}><LogOut size={15} /></IconButton></div>
    </header>
    <nav className="panel-tabs workspace-tabs" aria-label="工作区">
      <button className={cn(tab === 'projects' && 'active')} onClick={() => { setTab('projects'); setQuery('') }}><FolderKanban size={13} />项目<span>{projects.length}</span></button>
      <button className={cn(tab === 'services' && 'active')} onClick={() => { setTab('services'); setQuery('') }}><Network size={13} />服务</button>
      <button className={cn(tab === 'clipboard' && 'active')} onClick={() => { setTab('clipboard'); setQuery('') }}><Clipboard size={13} />剪切板<span>{clipboard.length}</span></button>
      <button title="在主窗口打开备忘录" onClick={() => void openMain('memos')}><NotebookPen size={13} />备忘录</button>
    </nav>
    {confirmQuit ? <div className="panel-quit-confirm"><strong>退出 Dockyard？</strong><p>{running.length ? `还有 ${running.length} 个托管服务。` : '剪切板采集也将停止。'}</p><Button size="sm" onClick={() => void quit('stopped')}>停止服务并退出</Button>{running.length > 0 && <Button size="sm" onClick={() => void quit('left')}>保留服务并退出</Button>}<Button size="sm" onClick={() => setConfirmQuit(false)}>取消</Button></div>
    : <>
      <div className="panel-search-row"><div className="search-field"><Search size={13} /><input aria-label={tab === 'projects' ? '搜索项目' : tab === 'services' ? '搜索服务' : '搜索剪切板'} placeholder={searchPlaceholder} value={query} onChange={(event) => setQuery(event.target.value)} /></div>{(tab === 'projects' || tab === 'services') && <IconButton label={tab === 'projects' ? '重新扫描项目' : '刷新服务列表'} onClick={() => tab === 'projects' ? void scan() : refreshServices()}><RefreshCw size={14} className={(tab === 'projects' ? loading : serviceSpinning) ? 'spin' : ''} /></IconButton>}</div>
      {tab === 'projects' && <div className="panel-project-scroll">
        <div className="panel-list-caption"><span>{filtered.length} 个项目</span><span>{running.length} 个运行中</span></div>
        {filtered.length ? filtered.map((project) => (
          <article className="panel-project-card" key={project.id}>
            <span className="panel-project-text">
              <span className="panel-project-name">
                <span className={cn('status-dot', projectStatusDot(project))} title={projectStatusTitle(project)} aria-label={projectStatusTitle(project)} />
                <strong>{project.name}</strong>
                {project.manual && <span className="manual-chip">手动</span>}
                {project.port && <code>:{project.port}</code>}
              </span>
              <span className="panel-project-path" title={project.path}>{project.path.replace(/^\/Users\/[^/]+/, '~')}</span>
            </span>
            <span className="panel-project-actions">
              <ProjectRunControl project={project} onRunDev={() => void run(project)} onRunQuick={(command) => void run(project, command)} onStop={() => void stop(project)} onConfigure={() => void openMain('projects')} />
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild><IconButton label={`${project.name} 更多操作`}><MoreHorizontal size={14} /></IconButton></DropdownMenu.Trigger>
                <DropdownMenu.Portal><DropdownMenu.Content className="dropdown-content" align="end">
                  {['Finder', 'VS Code', 'Cursor', 'Terminal'].map((target) => <DropdownMenu.Item key={target} onSelect={() => void openProject(project, target)}><Terminal size={13} />{target}</DropdownMenu.Item>)}
                  <DropdownMenu.Separator />
                  <DropdownMenu.Item onSelect={() => void copyPath(project)}><Copy size={13} />复制路径</DropdownMenu.Item>
                  {project.status === 'running' && <DropdownMenu.Item onSelect={() => void restart(project)}><RotateCw size={13} />重启</DropdownMenu.Item>}
                  {project.port && <DropdownMenu.Item onSelect={() => void backend.openUrl(`http://localhost:${project.port}`).catch((error) => flash(String(error)))}><ExternalLink size={13} />访问 :{project.port}</DropdownMenu.Item>}
                  <DropdownMenu.Separator />
                  <DropdownMenu.Item onSelect={() => void openMain('projects')}><ExternalLink size={13} />脚本与命令管理</DropdownMenu.Item>
                </DropdownMenu.Content></DropdownMenu.Portal>
              </DropdownMenu.Root>
            </span>
          </article>
        )) : <EmptyState icon={<FolderKanban size={22} />} title={query ? '没有匹配的项目' : '还没有项目'} description="在主窗口添加目录，项目和快捷命令会同步到这里。" />}
      </div>}
      {tab === 'services' && <PanelServices flash={flash} query={query} refreshSignal={serviceRefresh} />}
      {tab === 'clipboard' && <div className="panel-clipboard-workspace"><ClipboardView items={filteredClipboard} setItems={setClipboard} paused={paused} setPaused={(next) => void togglePause(next)} notify={flash} backend={isTauri ? backend : undefined} /></div>}
    </>}
    <footer className="panel-footer"><span>{paused ? '剪切板已暂停' : '数据仅保存在此 Mac'}</span><span>{theme === 'system' ? '跟随系统' : theme === 'light' ? '浅色外观' : '深色外观'}</span></footer>
    {feedback && <div className="panel-feedback" role="status">{feedback}</div>}
  </div>
}
