import type { PointerEvent } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { CircleAlert, CircleStop, Copy, FolderOpen, Info, MoreHorizontal } from 'lucide-react'
import { motion } from 'motion/react'
import { cn } from '../../../lib/cn'
import { Button, IconButton } from '../../../components/ui'
import { LiveWaveBars, SPRING_SMOOTH } from '../../../components/ui/MotionPrimitives'
import type { Service } from '../types'
import { endpointsOf, serviceStatusText, serviceTypeInfo } from '../servicesModel'
import { ServiceMark } from './ServiceMark'

const sourceLabel = { app: 'Dockyard 托管', external: '外部启动', unknown: '来源未知' }

/** 判断目录是否为可交给 Finder 打开的绝对路径。 */
export function absoluteDirectory(directory: string | null): directory is string {
  return Boolean(directory && directory.startsWith('/'))
}

function updateSpotlight(event: PointerEvent<HTMLElement>) {
  const rect = event.currentTarget.getBoundingClientRect()
  event.currentTarget.style.setProperty('--mx', `${event.clientX - rect.left}px`)
  event.currentTarget.style.setProperty('--my', `${event.clientY - rect.top}px`)
}

export interface ServiceCardProps {
  service: Service
  selected: boolean
  known: boolean
  stopDisabled: boolean
  stopLabel: string
  onSelect: (service: Service) => void
  onStop: (service: Service) => void
  onOpenDirectory: (service: Service) => void
  onCopy: (value: string, label: string) => void
}

/** 服务列表卡片：弹簧空间重排 + 光标光斑 + 监听中动态声波条。 */
export function ServiceCard({
  service, selected, known, stopDisabled, stopLabel, onSelect, onStop, onOpenDirectory, onCopy,
}: ServiceCardProps) {
  const type = serviceTypeInfo(service)
  const launcherOnly = service.status === 'launcher-only'
  const ports = [...new Set(endpointsOf(service).map((endpoint) => endpoint.port))]
  const statusText = serviceStatusText(service, known)
  const isListening = known && !launcherOnly

  return (
    <motion.article
      layout="position"
      transition={SPRING_SMOOTH}
      whileHover={{ y: -2 }}
      onPointerMove={updateSpotlight}
      className={cn('project-row services-row spotlight-card', selected && 'selected', launcherOnly && 'services-row-launcher', isListening && 'is-live-card')}
    >
      <button className="project-select services-select" aria-label={`查看 ${service.name} · PID ${service.pid}`} aria-pressed={selected} onClick={() => onSelect(service)}>
        <ServiceMark service={service} />
        <span className="project-copy">
          <span className="project-name-line">
            <strong>{service.name || '未知服务'}</strong>
            {isListening ? (
              <span className="live-wave-wrap" title={statusText} aria-label={statusText}><LiveWaveBars /></span>
            ) : (
              <span className={cn('status-dot', known && 'is-launcher')} title={statusText} aria-label={statusText} />
            )}
          </span>
          <span className="project-path" title={service.directory ?? undefined}>{service.directory || '项目目录未知'}</span>
        </span>
      </button>
      <div className="services-card-meta">
        <span className="kind-chip" title={type.label}>{type.label}</span>
        <span className="services-pid">{launcherOnly ? '启动器 PID' : 'PID'} {service.pid}</span>
        <span className="services-card-ports">
          {ports.slice(0, 3).map((port) => <code key={port}>:{port}</code>)}
          {ports.length > 3 && <small>+{ports.length - 3}</small>}
        </span>
      </div>
      {launcherOnly && <div className="services-launcher-status"><CircleAlert size={11} /><span>{statusText}</span></div>}
      <div className="project-actions services-card-actions">
        <Button size="sm" variant="danger-soft" disabled={stopDisabled} onClick={() => onStop(service)}><CircleStop size={12} />{stopLabel}</Button>
        {absoluteDirectory(service.directory) && (
          <IconButton label={`在 Finder 中显示 ${service.name}`} onClick={() => onOpenDirectory(service)}><FolderOpen size={14} /></IconButton>
        )}
        <span className="services-origin">{sourceLabel[service.source]}</span>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild><IconButton label={`${service.name} 更多操作`} className="row-more"><MoreHorizontal size={16} /></IconButton></DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className="dropdown-content" align="end" sideOffset={5}>
              <DropdownMenu.Item onSelect={() => onSelect(service)}><Info size={14} />查看服务详情</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => onCopy(String(service.pid), 'PID')}><Copy size={14} />复制 PID</DropdownMenu.Item>
              {absoluteDirectory(service.directory) && <DropdownMenu.Item onSelect={() => onCopy(service.directory!, '路径')}><FolderOpen size={14} />复制项目路径</DropdownMenu.Item>}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </motion.article>
  )
}
