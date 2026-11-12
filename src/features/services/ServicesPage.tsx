import { useMemo, useRef, useState } from 'react'
import * as Tabs from '@radix-ui/react-tabs'
import { CircleAlert, FolderOpen, Network, RefreshCw, Search, X } from 'lucide-react'
import { Button, EmptyState, Modal } from '../../components/ui'
import { backend } from '../../lib/backend'
import { isWorkspaceBackgroundClick } from '../../lib/desktopInteractions'
import type { Notify } from '../../types'
import { ServiceCard } from './components/ServiceCard'
import { ServiceDetail } from './components/ServiceDetail'
import { useServiceMonitor } from './hooks/useServiceMonitor'
import { serviceCategories, serviceSearchText, serviceTypeInfo, stopService } from './servicesModel'
import type { Service, ServiceCategory, StopScope } from './types'

const statusFilters = [
  { id: 'all', label: '全部' },
  { id: 'running', label: '监听中' },
  { id: 'launcher-only', label: '启动器' },
] as const

type StatusFilter = (typeof statusFilters)[number]['id']

type Confirmation = {
  service: Service
  scope: StopScope
  force: boolean
  message?: string
}

/** 本地服务页：扫描本机监听端口与进程，并提供受控的停止操作。 */
export default function ServicesPage({ notify }: { notify: Notify }) {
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
    const keyword = query.trim().toLowerCase()
    return monitor.services.filter((service) => (!keyword || serviceSearchText(service).includes(keyword))
      && (filter === 'all' || service.status === filter)
      && (category === 'all' || serviceTypeInfo(service).category === category))
      .sort((a, b) => (a.directory ?? '').localeCompare(b.directory ?? '') || a.pid - b.pid)
  }, [monitor.services, query, filter, category])

  const groups = useMemo(() => {
    const grouped = new Map<string, Service[]>()
    for (const service of visibleServices) {
      const key = service.directory ?? 'unknown'
      grouped.set(key, [...(grouped.get(key) ?? []), service])
    }
    return [...grouped.entries()]
  }, [visibleServices])

  const action = async (title: string, operation: () => Promise<void>) => {
    try { await operation() } catch (failure) { notify(title, String(failure)) }
  }

  const copy = (value: string, label: string) => void action('复制失败', async () => {
    await backend.copyText(value)
    notify(`已复制${label}`)
  })

  const openDirectory = (directory: string) => void action('无法打开 Finder', () => backend.openFile(directory))
  const requestStop = (service: Service, scope: StopScope = service.treeRoot ? 'tree' : 'listener') => setConfirmation({ service, scope, force: false })
  const stopDisabled = (service: Service) => !known || !service.canStop || (service.status === 'launcher-only' && !service.treeRoot) || stoppingId !== null
  const stopLabel = (service: Service) => stoppingId === service.id ? '停止中…' : service.status === 'launcher-only' ? '停止启动器' : '停止服务'

  const confirmStop = async () => {
    if (!confirmation || stopping.current || !known) return
    const { service, scope, force } = confirmation
    const current = monitor.services.find((item) => item.id === service.id)
    // 保留行的原始 ID 可能与实际存活进程不同，强制终止只允许作用于后端记录的原始集合。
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

  const cardProps = {
    known,
    onSelect: (service: Service) => setSelectedId(service.id),
    onStop: (service: Service) => requestStop(service),
    onOpenDirectory: (service: Service) => openDirectory(service.directory!),
    onCopy: copy,
  }

  return (
    <section className="view services-view detail-overlay-view"
      onClick={(event) => { if (selected && isWorkspaceBackgroundClick(event)) setSelectedId(null) }}>
      <header className="view-header">
        <div><h1>本地服务</h1></div>
        <div className="header-actions">
          <Button variant="primary" disabled={!monitor.supported} onClick={monitor.refresh}>
            <RefreshCw size={15} className={monitor.scanning ? 'spin' : ''} />
            {monitor.scanning ? '扫描中' : '刷新'}
          </Button>
        </div>
      </header>
      {!monitor.supported ? (
        <EmptyState icon={<Network size={22} />} title="请在 Dockyard 桌面端查看服务" description="浏览器无法读取本机监听端口和进程信息。此页面仅显示桌面端的真实扫描结果。" />
      ) : (
        <div className="project-workspace services-workspace">
          <div className="project-browser services-browser">
            <div className="project-toolbar services-toolbar">
              <div className="search-field">
                <Search size={14} />
                <input aria-label="搜索端口或项目" placeholder="搜索名称、端口、路径或 PID…" value={query} onChange={(event) => setQuery(event.target.value)} />
                {query && <button onClick={() => setQuery('')} aria-label="清除服务搜索"><X size={13} /></button>}
              </div>
              <Tabs.Root value={filter} onValueChange={(value) => setFilter(value as StatusFilter)}>
                <Tabs.List className="filter-tabs" aria-label="筛选服务状态">
                  {statusFilters.map((item) => (
                    <Tabs.Trigger value={item.id} key={item.id}>
                      {item.label}
                      {item.id === 'running' && <span>{counts.processes}</span>}
                    </Tabs.Trigger>
                  ))}
                </Tabs.List>
              </Tabs.Root>
              <select className="services-type-filter" aria-label="筛选服务类型" value={category} onChange={(event) => setCategory(event.target.value as ServiceCategory)}>
                {serviceCategories.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
              <span className="project-count services-match-count">{visibleServices.length} / {monitor.services.length} 个服务</span>
            </div>
            <div className="list-meta-row services-list-meta">
              <span className="status-legend">
                <span><i className="status-dot is-running" />监听中</span>
                <span><i className="status-dot is-launcher" />启动器仍运行</span>
              </span>
              <span className="services-counts" aria-live="polite">
                {known ? (
                  <>
                    {counts.processes} 个监听进程 · {counts.ports} 个监听端口
                    {counts.launchers > 0 && <span className="services-launcher-count"> · {counts.launchers} 组启动器</span>}
                  </>
                ) : '运行状态未知'}
              </span>
            </div>
            <div className="services-scroll" aria-busy={monitor.scanning}>
              {monitor.error && (
                <div className="services-notice" role="alert">
                  <CircleAlert size={15} />
                  <div><strong>扫描失败，当前状态未知</strong><p>{monitor.error}</p>{monitor.lastUpdated && <p>保留上次结果，停止操作暂不可用。</p>}</div>
                </div>
              )}
              {monitor.warnings.map((warning) => <div className="services-notice" key={warning}><CircleAlert size={14} /><span>{warning}</span></div>)}
              {!monitor.lastUpdated && !monitor.error && <div className="inline-empty"><RefreshCw className="spin" size={20} /><span>正在读取本机服务…</span></div>}
              {monitor.lastUpdated && !visibleServices.length && (
                <EmptyState
                  icon={<Network size={22} />}
                  title={query || filter !== 'all' || category !== 'all' ? '没有匹配的服务' : monitor.error ? '暂无可显示的扫描结果' : '未发现监听服务'}
                  description={query || filter !== 'all' || category !== 'all' ? '试试其他关键词或筛选条件。' : '新的本地服务开始监听后会自动显示。'}
                />
              )}
              <div className="services-card-list">
                {groups.map(([key, services]) => (
                  <section className={services.length > 1 ? 'services-group services-project-group' : 'services-single-group'} key={key}>
                    {services.length > 1 && (
                      <div className="services-group-heading">
                        <FolderOpen size={11} />
                        <span>{services[0].directory || '未知目录'}</span>
                        <small>{services.length} 个进程</small>
                      </div>
                    )}
                    <div className="services-grid">
                      {services.map((service) => (
                        <ServiceCard
                          key={service.id}
                          service={service}
                          selected={selectedId === service.id}
                          stopDisabled={stopDisabled(service)}
                          stopLabel={stopLabel(service)}
                          {...cardProps}
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            </div>
            <footer className="project-list-footer services-footer">
              <span>{monitor.scanning ? '正在扫描…' : monitor.lastUpdated ? `上次扫描 ${monitor.lastUpdated.toLocaleTimeString()}` : '等待扫描'}{monitor.error && ' · 状态未知'}</span>
              <span title="只展示真实监听服务，以及本会话停止监听后仍存活的已确认启动器。">{monitor.foreground ? '前台每 3 秒刷新' : '后台每 10 秒刷新'}</span>
            </footer>
          </div>
        </div>
      )}
      {selected && (
        <ServiceDetail
          service={selected}
          known={known}
          stopDisabled={stopDisabled(selected)}
          stopLabel={stopLabel(selected)}
          onClose={() => setSelectedId(null)}
          onStop={(service, scope) => requestStop(service, scope)}
          onCopy={copy}
          onOpenDirectory={openDirectory}
          onOpenUrl={(url) => void action('无法打开浏览器', () => backend.openUrl(url))}
        />
      )}
      <Modal
        open={confirmation !== null}
        onOpenChange={(open) => { if (!open && !stopping.current) setConfirmation(null) }}
        title={confirmation?.force ? '进程未退出 · 确认强制终止' : confirmation?.scope === 'tree' ? confirmation.service.status === 'launcher-only' ? '确认停止启动器' : '确认停止服务' : '确认仅停止监听进程'}
        description={confirmation?.force ? '强制终止不会等待清理，未保存的数据可能丢失。' : '停止前会重新验证进程身份。'}
      >
        {confirmation && (
          <>
            <div className="dialog-body services-confirm">
              <p>{confirmation.scope === 'listener'
                ? `仅停止 ${confirmation.service.name || '监听进程'}（PID ${confirmation.service.pid}）。构建监控等父进程会保留，可能重新启动服务，终端也可能继续运行。`
                : `停止已确认的服务根进程（PID ${confirmation.service.treeRoot?.pid ?? '未知'}）及已确认的子进程；仅在已识别启动链时同时停止启动器。可能影响该进程树中的其他服务，不会关闭终端或编辑器窗口。`}</p>
              <code className="selectable-text">{confirmation.scope === 'tree' ? confirmation.service.treeRoot?.command : confirmation.service.command}</code>
              {confirmation.message && <p>{confirmation.message}</p>}
              {!known && <p className="services-warning">当前扫描状态未知，请先刷新成功后再操作。</p>}
            </div>
            <div className="dialog-actions">
              <Button disabled={stoppingId !== null} onClick={() => setConfirmation(null)}>取消</Button>
              <Button variant="danger" disabled={stoppingId !== null || !known} onClick={() => void confirmStop()}>
                {stoppingId ? '等待进程退出…' : confirmation.force ? '强制终止' : confirmation.scope === 'tree' ? confirmation.service.status === 'launcher-only' ? '停止启动器' : '停止服务' : '仅停止监听进程'}
              </Button>
            </div>
          </>
        )}
      </Modal>
    </section>
  )
}
