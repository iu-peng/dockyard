import { cn } from '../../../lib/cn'
import type { Service } from '../types'
import { serviceTypeInfo } from '../servicesModel'

/** 服务类型首字母色块，色调与项目卡片保持同一套变量。 */
export function ServiceMark({ service, large = false }: { service: Service; large?: boolean }) {
  const type = serviceTypeInfo(service)
  const initials = service.name && !service.name.startsWith('未知')
    ? service.name.replace(/^@/, '').split(/[\s/_-]+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join('').toUpperCase()
    : type.mark
  return <span className={cn('project-mark', `tone-${type.tone}`, large && 'project-mark-large')}>{initials || type.mark}</span>
}
