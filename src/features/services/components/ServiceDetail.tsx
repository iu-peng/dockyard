import { CircleAlert, CircleStop, Copy, ExternalLink, FolderOpen, X } from 'lucide-react'
import { cn } from '../../../lib/cn'
import { Button, IconButton } from '../../../components/ui'
import type { Service, StopScope } from '../types'
import { browserUrl, endpointKey, endpointsOf, serviceStatusText, serviceTypeInfo } from '../servicesModel'
import { absoluteDirectory } from './ServiceCard'
import { ServiceMark } from './ServiceMark'

const sourceLabel = { app: 'Dockyard 托管', external: '外部启动', unknown: '来源未知' }

export interface ServiceDetailProps {
  service: Service
  known: boolean
  stopDisabled: boolean
  stopLabel: string
  onClose: () => void
  onStop: (service: Service, scope?: StopScope) => void
  onCopy: (value: string, label: string) => void
  onOpenDirectory: (directory: string) => void
  onOpenUrl: (url: string) => void
}

/** 右侧服务详情面板：端口、进程信息、父进程链与停止目标。 */
export function ServiceDetail({
  service, known, stopDisabled, stopLabel, onClose, onStop, onCopy, onOpenDirectory, onOpenUrl,
}: ServiceDetailProps) {
  const statusText = serviceStatusText(service, known)
  return (
    <aside className="project-detail services-detail" aria-label="服务详情">
      <div className="detail-topbar">
        <span>服务详情</span>
        <IconButton label="关闭服务详情" onClick={onClose}><X size={16} /></IconButton>
      </div>
      <div className="detail-project-heading">
        <ServiceMark service={service} large />
        <div>
          <h2>{service.name || '未知服务'}</h2>
          <span className={cn('status-label', known && (service.status === 'launcher-only' ? 'status-attention' : 'status-running'))}><span />{statusText}</span>
        </div>
      </div>
      <div className="detail-path">
        <span className="selectable-text" title={service.directory ?? undefined}>{service.directory || '项目目录未知'}</span>
        {absoluteDirectory(service.directory) && (
          <>
            <IconButton label="复制项目路径" onClick={() => onCopy(service.directory!, '路径')}><Copy size={13} /></IconButton>
            <IconButton label="在 Finder 中显示项目" onClick={() => onOpenDirectory(service.directory!)}><FolderOpen size={13} /></IconButton>
          </>
        )}
      </div>
      <div className="services-detail-actions">
        <Button size="sm" variant="danger-soft" disabled={stopDisabled} onClick={() => onStop(service)}><CircleStop size={13} />{stopLabel}</Button>
      </div>
      {service.status === 'launcher-only' && <p className="services-warning"><CircleAlert size={13} />监听已停止，终端中的启动器尚未退出。</p>}
      <div className="services-detail-section">
        <h3>监听端口</h3>
        <div className="services-endpoints">
          {endpointsOf(service).map((endpoint) => {
            const url = browserUrl(endpoint)
            return (
              <div className="services-endpoint" key={endpointKey(endpoint)}>
                <code className="selectable-text">{endpoint.address.includes(':') ? `[${endpoint.address}]` : endpoint.address}:{endpoint.port}</code>
                <small>{endpoint.family}</small>
                <IconButton label={`复制端口 ${endpoint.port}`} onClick={() => onCopy(String(endpoint.port), '端口')}><Copy size={12} /></IconButton>
                {url && <IconButton label={`在浏览器中打开 ${url}`} onClick={() => onOpenUrl(url)}><ExternalLink size={12} /></IconButton>}
              </div>
            )
          })}
          {!endpointsOf(service).length && <span className="services-muted">{service.status === 'launcher-only' ? '当前没有监听端口' : '未返回监听端点'}</span>}
        </div>
      </div>
      <dl className="services-detail-facts">
        <dt>服务类型</dt><dd>{serviceTypeInfo(service).label}</dd>
        <dt>启动来源</dt><dd>{sourceLabel[service.source]}</dd>
        <dt>{service.status === 'launcher-only' ? '启动器 PID' : '监听 PID'}</dt>
        <dd>
          <span className="selectable-text">{service.pid}</span>
          <IconButton label={`复制 PID ${service.pid}`} onClick={() => onCopy(String(service.pid), 'PID')}><Copy size={11} /></IconButton>
        </dd>
        <dt>父进程 / 用户</dt><dd className="selectable-text">{service.ppid} / UID {service.uid}</dd>
        <dt>启动标识</dt><dd className="selectable-text">{service.startTime || '未知'}</dd>
        <dt>可执行文件</dt><dd className="selectable-text">{service.executable || '未知'}</dd>
      </dl>
      <div className="command-block"><div><span>启动命令</span></div><pre className="selectable-text">{service.command || '未知 · 无法读取命令'}</pre></div>
      <div className="services-detail-section">
        <h3>父进程链</h3>
        {service.ancestors.length ? (
          <ol className="services-ancestors">
            {service.ancestors.map((ancestor) => (
              <li className="selectable-text" key={`${ancestor.pid}:${ancestor.startTime}`}>
                <code>PID {ancestor.pid} · {ancestor.command || '命令未知'}</code>
                <small>启动标识：{ancestor.startTime || '未知'}</small>
              </li>
            ))}
          </ol>
        ) : <p className="services-muted">未返回可验证的父进程信息</p>}
      </div>
      <div className="services-detail-section">
        <h3>已确认的停止目标</h3>
        <p className="services-target selectable-text">{service.treeRoot ? `PID ${service.treeRoot.pid} · ${service.treeRoot.command || '命令未知'}` : `监听进程 PID ${service.pid}`}</p>
      </div>
      {service.warning && <p className="services-warning"><CircleAlert size={13} />{service.warning}</p>}
      {!service.canStop && <p className="services-help">此服务只读或无法安全确认权限，停止操作不可用。</p>}
      {service.status === 'running' && (
        <div className="services-listener-action">
          <p>仅停止监听进程会保留构建监控等启动器，服务可能被重新启动。</p>
          <Button size="sm" variant="ghost" disabled={stopDisabled} onClick={() => onStop(service, 'listener')}>仅停止监听进程</Button>
        </div>
      )}
    </aside>
  )
}
