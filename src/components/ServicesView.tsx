import { useMemo, useRef, useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import * as Tabs from '@radix-ui/react-tabs'
import { CircleAlert, CircleStop, Copy, ExternalLink, FolderOpen, Info, MoreHorizontal, Network, RefreshCw, Search, X } from 'lucide-react'
import { backend } from '../backend'
import { serviceCategories, serviceSearchText, serviceStatusText, serviceTypeInfo, stopService, endpointsOf, browserUrl, endpointKey } from '../services'
import type { Service, ServiceCategory, StopScope } from '../services'
import { useServiceMonitor } from '../useServiceMonitor'
import { Button, EmptyState, IconButton, Modal, cn } from './ui'

const sourceLabel = { app: 'Dockyard 托管', external: '外部启动', unknown: '来源未知' }
const absoluteDirectory = (directory: string | null): directory is string => Boolean(directory?.startsWith('/'))
const statusFilters = [{ id: 'all', label: '全部' }, { id: 'running', label: '监听中' }, { id: 'launcher-only', label: '启动器' }] as const
type StatusFilter = typeof statusFilters[number]['id']
function ServiceMark({ service, large = false }: { service: Service; large?: boolean }) {
  const type = serviceTypeInfo(service)
  const initials = service.name && !service.name.startsWith('未知')
    ? service.name.replace(/^@/, '').split(/[\s/_-]+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join('').toUpperCase()
    : type.mark
  return <span className={cn('project-mark', `tone-${type.tone}`, large && 'project-mark-large')}>{initials || type.mark}</span>
}

type Confirmation = { service: Service; scope: StopScope; force: boolean; message?: string }

export default function ServicesView({ notify }: { notify: (title: string, description?: string) => void }) {
  const monitor = useServiceMonitor()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [category, setCategory] = useState<ServiceCategory>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [stoppingId, setStoppingId] = useState<string | null>(null)
  const stopping = useRef(false)
  const known = monitor.lastUpdated !== null && !monitor.error
  const selected = monitor.services.find((service) => service.id === selectedId) ?? null
  const counts = useMemo(() => ({
    processes: new Set(monitor.services.filter((service) => service.status === 'running').map((service) => service.pid)).size,
    ports: new Set(monitor.services.filter((service) => service.status === 'running').flatMap((service) => service.endpoints.map((endpoint) => endpoint.port))).size,
    launchers: new Set(monitor.services.filter((service) => service.status === 'launcher-only').map((service) => service.treeRoot?.pid ?? service.pid)).size,
  }), [monitor.services])
  const visibleServices = useMemo(() => {
    const search = query.trim().toLowerCase().replace(/^:/, '')
    return monitor.services.filter((service) => (!search || serviceSearchText(service).includes(search))
      && (filter === 'all' || service.status === filter)
      && (category === 'all' || serviceTypeInfo(service).category === category))
      .sort((a, b) => (a.directory ?? '').localeCompare(b.directory ?? '') || a.pid - b.pid)
  }, [monitor.services, query, filter, category])
  const groups = useMemo(() => {
    const grouped = new Map<string, Service[]>()
    for (const service of visibleServices) {
      const key = service.directory ? `directory:${service.directory}` : `unknown:${service.id}`
      grouped.set(key, [...(grouped.get(key) ?? []), service])
    }
    return [...grouped.entries()]
  }, [visibleServices])

  const action = async (title: string, operation: () => Promise<void>) => {
    try { await operation() } catch (failure) { notify(title, String(failure)) }
  }
  const copy = (text: string, label: string) => void action('复制失败', async () => {
    await backend.copyText(text)
    notify(`已复制${label}`)
  })
  const openDirectory = (directory: string) => void action('无法打开 Finder', () => backend.openFile(directory))
  const requestStop = (service: Service, scope: StopScope = service.treeRoot ? 'tree' : 'listener') => setConfirmation({ service, scope, force: false })
  const statusText = (service: Service) => serviceStatusText(service, known)
  const stopDisabled = (service: Service) => !known || !service.canStop || (service.status === 'launcher-only' && !service.treeRoot) || stoppingId !== null
  const stopLabel = (service: Service) => stoppingId === service.id ? '停止中…' : service.status === 'launcher-only' ? '停止启动器' : '停止服务'
  const confirmStop = async () => {
    if (!confirmation || stopping.current || !known) return
    const { service, scope, force } = confirmation
    const current = monitor.services.find((item) => item.id === service.id)
    // A retained row keeps its original ID while displaying the actual surviving
    // launcher. Force remains restricted to the backend's original captured set.
    const targetChanged = current?.status === 'running' && (current.pid !== service.pid || current.startTime !== service.startTime)
    const allowed = force
      ? service.canStop && !targetChanged
      : current?.canStop && (scope === 'tree'
        ? current.treeRoot && current.treeRoot.pid === service.treeRoot?.pid && current.treeRoot.startTime === service.treeRoot?.startTime
        : current.status === 'running' && current.pid === service.pid && current.startTime === service.startTime)
    if (!allowed) {
      setConfirmation(null)
      notify('服务已变化', '请刷新后重新选择要停止的进程。')
      return
    }
    stopping.current = true
    setStoppingId(service.id)
    try {
      const result = await stopService(service.id, scope, force)
      if (result.requiresForce && !force && result.serviceId === service.id) {
        setConfirmation({ service, scope, force: true, message: result.message })
      } else {
        setConfirmation(null)
        notify(result.requiresForce ? '进程仍未退出' : scope === 'listener' ? '监听停止结果' : '服务停止结果', result.message)
      }
    } catch (failure) {
      setConfirmation(null)
      notify('停止失败', String(failure))
    } finally {
      stopping.current = false
      setStoppingId(null)
      monitor.refresh()
    }
  }

  const renderCard = (service: Service) => {
    const type = serviceTypeInfo(service)
    const launcherOnly = service.status === 'launcher-only'
    const ports = [...new Set(endpointsOf(service).map((endpoint) => endpoint.port))]
    return <article className={cn('project-row services-row', selectedId === service.id && 'selected', launcherOnly && 'services-row-launcher')} key={service.id}>
      <button className="project-select services-select" aria-label={`查看 ${service.name} · PID ${service.pid}`} aria-pressed={selectedId === service.id} onClick={() => setSelectedId(service.id)}>
        <ServiceMark service={service} /><span className="project-copy"><span className="project-name-line"><strong>{service.name || '未知服务'}</strong><span className={cn('status-dot', known && (launcherOnly ? 'is-launcher' : 'is-running'))} title={statusText(service)} aria-label={statusText(service)} /></span><span className="project-path" title={service.directory ?? undefined}>{service.directory || '项目目录未知'}</span></span>
      </button>
      <div className="services-card-meta"><span className="kind-chip" title={type.label}>{type.label}</span><span className="services-pid">{launcherOnly ? '启动器 PID' : 'PID'} {service.pid}</span><span className="services-card-ports">{ports.slice(0, 3).map((port) => <code key={port}>:{port}</code>)}{ports.length > 3 && <small>+{ports.length - 3}</small>}</span></div>
      {launcherOnly && <div className="services-launcher-status"><CircleAlert size={11} /><span>{statusText(service)}</span></div>}
      <div className="project-actions services-card-actions">
        <Button size="sm" variant="danger-soft" disabled={stopDisabled(service)} onClick={() => requestStop(service)}><CircleStop size={12} />{stopLabel(service)}</Button>
        {absoluteDirectory(service.directory) && <IconButton label={`在 Finder 中显示 ${service.name}`} onClick={() => openDirectory(service.directory!)}><FolderOpen size={14} /></IconButton>}
        <span className="services-origin">{sourceLabel[service.source]}</span>
        <DropdownMenu.Root><DropdownMenu.Trigger asChild><IconButton label={`${service.name} 更多操作`} className="row-more"><MoreHorizontal size={16} /></IconButton></DropdownMenu.Trigger><DropdownMenu.Portal><DropdownMenu.Content className="dropdown-content" align="end" sideOffset={5}>
          <DropdownMenu.Item onSelect={() => setSelectedId(service.id)}><Info size={14} />查看服务详情</DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => copy(String(service.pid), 'PID')}><Copy size={14} />复制 PID</DropdownMenu.Item>
          {absoluteDirectory(service.directory) && <DropdownMenu.Item onSelect={() => copy(service.directory!, '路径')}><FolderOpen size={14} />复制项目路径</DropdownMenu.Item>}
        </DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>
      </div>
    </article>
  }

  return <section className="view services-view">
    <header className="view-header"><div><h1>本地服务</h1></div><div className="header-actions"><Button variant="primary" disabled={!monitor.supported} onClick={monitor.refresh}><RefreshCw size={15} className={cn(monitor.scanning && 'spin')} />{monitor.scanning ? '扫描中' : '刷新'}</Button></div></header>
    {!monitor.supported ? <EmptyState icon={<Network size={22} />} title="请在 Dockyard 桌面端查看服务" description="浏览器无法读取本机监听端口和进程信息。此页面仅显示桌面端的真实扫描结果。" /> : <div className="project-workspace services-workspace">
      <div className="project-browser services-browser">
        <div className="project-toolbar services-toolbar">
          <div className="search-field"><Search size={14} /><input aria-label="搜索端口或项目" placeholder="搜索名称、端口、路径或 PID…" value={query} onChange={(event) => setQuery(event.target.value)} />{query && <button onClick={() => setQuery('')} aria-label="清除服务搜索"><X size={13} /></button>}</div>
          <Tabs.Root value={filter} onValueChange={(value) => setFilter(value as StatusFilter)}><Tabs.List className="filter-tabs" aria-label="筛选服务状态">{statusFilters.map((item) => <Tabs.Trigger value={item.id} key={item.id}>{item.label}{item.id === 'running' && <span>{counts.processes}</span>}</Tabs.Trigger>)}</Tabs.List></Tabs.Root>
          <select className="services-type-filter" aria-label="筛选服务类型" value={category} onChange={(event) => setCategory(event.target.value as ServiceCategory)}>{serviceCategories.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
          <span className="project-count services-match-count">{visibleServices.length} / {monitor.services.length} 个服务</span>
        </div>
        <div className="list-meta-row services-list-meta"><span className="status-legend"><span><i className="status-dot is-running" />监听中</span><span><i className="status-dot is-launcher" />启动器仍运行</span></span><span className="services-counts" aria-live="polite">{known ? <>{counts.processes} 个监听进程 · {counts.ports} 个监听端口{counts.launchers > 0 && <span className="services-launcher-count"> · {counts.launchers} 组启动器</span>}</> : '运行状态未知'}</span></div>
        <div className="services-scroll" aria-busy={monitor.scanning}>
          {monitor.error && <div className="services-notice" role="alert"><CircleAlert size={15} /><div><strong>扫描失败，当前状态未知</strong><p>{monitor.error}</p>{monitor.lastUpdated && <p>保留上次结果，停止操作暂不可用。</p>}</div></div>}
          {monitor.warnings.map((warning) => <div className="services-notice" key={warning}><CircleAlert size={14} /><span>{warning}</span></div>)}
          {!monitor.lastUpdated && !monitor.error && <div className="inline-empty"><RefreshCw className="spin" size={20} /><span>正在读取本机服务…</span></div>}
          {monitor.lastUpdated && !visibleServices.length && <EmptyState icon={<Network size={22} />} title={query || filter !== 'all' || category !== 'all' ? '没有匹配的服务' : monitor.error ? '暂无可显示的扫描结果' : '未发现监听服务'} description={query || filter !== 'all' || category !== 'all' ? '试试其他关键词或筛选条件。' : '新的本地服务开始监听后会自动显示。'} />}
          <div className="services-card-list">{groups.map(([key, services]) => <section className={services.length > 1 ? 'services-group services-project-group' : 'services-single-group'} key={key}>{services.length > 1 && <div className="services-group-heading"><FolderOpen size={11} /><span>{services[0].directory || '未知目录'}</span><small>{services.length} 个进程</small></div>}<div className="services-grid">{services.map(renderCard)}</div></section>)}</div>
        </div>
        <footer className="project-list-footer services-footer"><span>{monitor.scanning ? '正在扫描…' : monitor.lastUpdated ? `上次扫描 ${monitor.lastUpdated.toLocaleTimeString()}` : '等待扫描'}{monitor.error && ' · 状态未知'}</span><span title="只展示真实监听服务，以及本会话停止监听后仍存活的已确认启动器。">{monitor.foreground ? '前台每 3 秒刷新' : '后台每 10 秒刷新'}</span></footer>
      </div>
      {selected && <aside className="project-detail services-detail" aria-label="服务详情">
        <div className="detail-topbar"><span>服务详情</span><IconButton label="关闭服务详情" onClick={() => setSelectedId(null)}><X size={16} /></IconButton></div>
        <div className="detail-project-heading"><ServiceMark service={selected} large /><div><h2>{selected.name || '未知服务'}</h2><span className={cn('status-label', known && (selected.status === 'launcher-only' ? 'status-attention' : 'status-running'))}><span />{statusText(selected)}</span></div></div>
        <div className="detail-path"><span className="selectable-text" title={selected.directory ?? undefined}>{selected.directory || '项目目录未知'}</span>{absoluteDirectory(selected.directory) && <><IconButton label="复制项目路径" onClick={() => copy(selected.directory!, '路径')}><Copy size={13} /></IconButton><IconButton label="在 Finder 中显示项目" onClick={() => openDirectory(selected.directory!)}><FolderOpen size={13} /></IconButton></>}</div>
        <div className="services-detail-actions"><Button size="sm" variant="danger-soft" disabled={stopDisabled(selected)} onClick={() => requestStop(selected)}><CircleStop size={13} />{stopLabel(selected)}</Button></div>
        {selected.status === 'launcher-only' && <p className="services-warning"><CircleAlert size={13} />监听已停止，终端中的启动器尚未退出。</p>}
        <div className="services-detail-section"><h3>监听端口</h3><div className="services-endpoints">{endpointsOf(selected).map((endpoint) => {
          const url = browserUrl(endpoint)
          return <div className="services-endpoint" key={endpointKey(endpoint)}><code className="selectable-text">{endpoint.address.includes(':') ? `[${endpoint.address}]` : endpoint.address}:{endpoint.port}</code><small>{endpoint.family}</small><IconButton label={`复制端口 ${endpoint.port}`} onClick={() => copy(String(endpoint.port), '端口')}><Copy size={12} /></IconButton>{url && <IconButton label={`在浏览器中打开 ${url}`} onClick={() => void action('无法打开浏览器', () => backend.openUrl(url))}><ExternalLink size={12} /></IconButton>}</div>
        })}{!endpointsOf(selected).length && <span className="services-muted">{selected.status === 'launcher-only' ? '当前没有监听端口' : '未返回监听端点'}</span>}</div></div>
        <dl className="services-detail-facts"><dt>服务类型</dt><dd>{serviceTypeInfo(selected).label}</dd><dt>启动来源</dt><dd>{sourceLabel[selected.source]}</dd><dt>{selected.status === 'launcher-only' ? '启动器 PID' : '监听 PID'}</dt><dd><span className="selectable-text">{selected.pid}</span><IconButton label={`复制 PID ${selected.pid}`} onClick={() => copy(String(selected.pid), 'PID')}><Copy size={11} /></IconButton></dd><dt>父进程 / 用户</dt><dd className="selectable-text">{selected.ppid} / UID {selected.uid}</dd><dt>启动标识</dt><dd className="selectable-text">{selected.startTime || '未知'}</dd><dt>可执行文件</dt><dd className="selectable-text">{selected.executable || '未知'}</dd></dl>
        <div className="command-block"><div><span>启动命令</span></div><pre className="selectable-text">{selected.command || '未知 · 无法读取命令'}</pre></div>
        <div className="services-detail-section"><h3>父进程链</h3>{selected.ancestors.length ? <ol className="services-ancestors">{selected.ancestors.map((ancestor) => <li className="selectable-text" key={`${ancestor.pid}:${ancestor.startTime}`}><code>PID {ancestor.pid} · {ancestor.command || '命令未知'}</code><small>启动标识：{ancestor.startTime || '未知'}</small></li>)}</ol> : <p className="services-muted">未返回可验证的父进程信息</p>}</div>
        <div className="services-detail-section"><h3>已确认的停止目标</h3><p className="services-target selectable-text">{selected.treeRoot ? `PID ${selected.treeRoot.pid} · ${selected.treeRoot.command || '命令未知'}` : `监听进程 PID ${selected.pid}`}</p></div>
        {selected.warning && <p className="services-warning"><CircleAlert size={13} />{selected.warning}</p>}
        {!selected.canStop && <p className="services-help">此服务只读或无法安全确认权限，停止操作不可用。</p>}
        {selected.status === 'running' && <div className="services-listener-action"><p>仅停止监听进程会保留构建监控等启动器，服务可能被重新启动。</p><Button size="sm" variant="ghost" disabled={stopDisabled(selected)} onClick={() => requestStop(selected, 'listener')}>仅停止监听进程</Button></div>}
      </aside>}
    </div>}
    <Modal open={confirmation !== null} onOpenChange={(open) => { if (!open && !stopping.current) setConfirmation(null) }} title={confirmation?.force ? '进程未退出 · 确认强制终止' : confirmation?.scope === 'tree' ? confirmation.service.status === 'launcher-only' ? '确认停止启动器' : '确认停止服务' : '确认仅停止监听进程'} description={confirmation?.force ? '强制终止不会等待清理，未保存的数据可能丢失。' : '停止前会重新验证进程身份。'}>
      {confirmation && <><div className="dialog-body services-confirm"><p>{confirmation.scope === 'listener' ? `仅停止 ${confirmation.service.name || '监听进程'}（PID ${confirmation.service.pid}）。构建监控等父进程会保留，可能重新启动服务，终端也可能继续运行。` : `停止已确认的服务根进程（PID ${confirmation.service.treeRoot?.pid ?? '未知'}）及已确认的子进程；仅在已识别启动链时同时停止启动器。可能影响该进程树中的其他服务，不会关闭终端或编辑器窗口。`}</p><code className="selectable-text">{confirmation.scope === 'tree' ? confirmation.service.treeRoot?.command : confirmation.service.command}</code>{confirmation.message && <p>{confirmation.message}</p>}{!known && <p className="services-warning">当前扫描状态未知，请先刷新成功后再操作。</p>}</div><div className="dialog-actions"><Button disabled={stoppingId !== null} onClick={() => setConfirmation(null)}>取消</Button><Button variant="danger" disabled={stoppingId !== null || !known} onClick={() => void confirmStop()}>{stoppingId ? '等待进程退出…' : confirmation.force ? '强制终止' : confirmation.scope === 'tree' ? confirmation.service.status === 'launcher-only' ? '停止启动器' : '停止服务' : '仅停止监听进程'}</Button></div></>}
    </Modal>
  </section>
}
