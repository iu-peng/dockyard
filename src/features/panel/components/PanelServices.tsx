import { useEffect, useMemo, useState } from 'react'
import { CircleStop, ExternalLink, Network, RotateCw } from 'lucide-react'
import { cn } from '../../../lib/cn'
import { EmptyState, IconButton } from '../../../components/ui'
import { backend } from '../../../lib/backend'
import { useServiceMonitor } from '../../services/hooks/useServiceMonitor'
import {
  browserUrl, endpointsOf, servicePorts, serviceSearchText, serviceStatusText, serviceTypeInfo, stopService,
} from '../../services/servicesModel'
import type { Service, StopScope } from '../../services/types'

export interface PanelServicesProps {
  /** 递增即触发一次重新扫描。 */
  refreshSignal: number
  query: string
  onFlash: (message: string, description?: string) => void
  /** 最近一次成功扫描的时间，上报给面板底部展示。 */
  onLastScanChange: (time: Date | null) => void
}

/**
 * 本地服务标签页：只在切到该标签时挂载，隐藏时不持续轮询本机端口。
 */
export function PanelServices({ refreshSignal, query, onFlash, onLastScanChange }: PanelServicesProps) {
  const monitor = useServiceMonitor()
  const refresh = monitor.refresh
  const [pendingForce, setPendingForce] = useState<string | null>(null)
  const known = monitor.lastUpdated !== null && !monitor.error
  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase().replace(/^:/, '')
    if (!keyword) return monitor.services
    return monitor.services.filter((service) => serviceSearchText(service).includes(keyword))
  }, [monitor.services, query])

  // 顶部刷新按钮通过递增信号触发一次重新扫描。
  useEffect(() => {
    if (refreshSignal > 0) refresh()
  }, [refreshSignal, refresh])

  // 把最近一次成功扫描时间上报给面板底部。
  useEffect(() => {
    onLastScanChange(monitor.lastUpdated)
  }, [monitor.lastUpdated, onLastScanChange])

  const stop = async (service: Service) => {
    const scope: StopScope = service.treeRoot ? 'tree' : 'listener'
    try {
      if (pendingForce === service.id) {
        const forced = await stopService(service.id, scope, true)
        setPendingForce(null)
        onFlash('停止结果', forced.message)
      } else {
        const result = await stopService(service.id, scope)
        if (result.requiresForce) {
          setPendingForce(service.id)
          onFlash('进程仍未退出', '再次点击停止按钮可强制结束')
        } else onFlash('停止结果', result.message)
      }
      monitor.refresh()
    } catch (error) { onFlash('停止失败', String(error)) }
  }

  if (!monitor.supported) {
    return <div className="panel-project-scroll"><EmptyState icon={<Network size={22} />} title="请在 Dockyard 桌面端查看服务" description="浏览器无法读取本机监听端口和进程信息。" /></div>
  }

  return (
    <div className="panel-project-scroll">
      <div className="panel-list-caption">
        <span>{visible.length} / {monitor.services.length} 个服务</span>
        <span>{known ? `${visible.filter((service) => service.status === 'running').length} 个监听中` : '状态未知'}</span>
      </div>
      {monitor.error && <div className="panel-notice">扫描失败，当前状态未知</div>}
      <div className="panel-card-list">
        {visible.map((service) => {
          const type = serviceTypeInfo(service)
          const launcherOnly = service.status === 'launcher-only'
          const ports = servicePorts(service)
          const url = endpointsOf(service).map(browserUrl).find((item) => item !== null)
          const stopping = pendingForce === service.id
          return (
            <article className={cn('panel-service-row', launcherOnly && 'is-launcher-only')} key={service.id}>
              <span className="panel-service-text">
                <span className="panel-service-name">
                  <span className={cn('status-dot', known && (launcherOnly ? 'is-launcher' : 'is-running'))} title={serviceStatusText(service, known)} aria-label={serviceStatusText(service, known)} />
                  <strong>{service.name || '未知服务'}</strong>
                  <span className="kind-chip">{type.label}</span>
                </span>
                <span className="panel-service-meta">
                  {launcherOnly ? '启动器 PID' : 'PID'} {service.pid}{ports.length ? ` · ${ports.map((port) => `:${port}`).join(' ')}` : ''}
                </span>
              </span>
              <span className="panel-service-actions">
                {url && (
                  <IconButton label={`在浏览器中打开 ${url}`} onClick={() => void backend.openUrl(url).catch((error) => onFlash(String(error)))}>
                    <ExternalLink size={13} />
                  </IconButton>
                )}
                <IconButton
                  label={stopping ? '强制停止' : '停止服务'}
                  className={cn('is-danger', stopping && 'is-force')}
                  disabled={!known || !service.canStop}
                  onClick={() => void stop(service)}
                >
                  {stopping ? <RotateCw size={13} /> : <CircleStop size={13} />}
                </IconButton>
              </span>
            </article>
          )
        })}
      </div>
      {!visible.length && !monitor.error && <div className="panel-empty-line">{monitor.lastUpdated ? '未发现监听服务' : '正在读取本机服务…'}</div>}
    </div>
  )
}
