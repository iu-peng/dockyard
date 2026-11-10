import { invoke } from '@tauri-apps/api/core'

export interface ServiceEndpoint {
  address: string
  port: number
  family: string
  url: string | null
}

export interface ServiceProcess {
  pid: number
  startTime: string
  command: string
}

export type ServiceRuntime = 'node' | 'bun' | 'deno' | 'python' | 'java' | 'dotnet' | 'php' | 'ruby' | 'redis' | 'postgresql' | 'mysql' | 'mongodb' | 'nginx' | 'caddy' | 'docker' | 'ssh' | 'other'
export type ServiceCategory = 'all' | 'javascript' | 'python' | 'managed' | 'web' | 'database' | 'infrastructure' | 'other'

export const serviceCategories: { id: ServiceCategory; label: string }[] = [
  { id: 'all', label: '所有类型' },
  { id: 'javascript', label: 'Node / Bun / Deno' },
  { id: 'python', label: 'Python' },
  { id: 'managed', label: 'Java / .NET' },
  { id: 'web', label: 'PHP / Ruby' },
  { id: 'database', label: '数据库' },
  { id: 'infrastructure', label: '代理 / 容器' },
  { id: 'other', label: '其他' },
]

const runtimeTypes: Record<ServiceRuntime, { label: string; category: ServiceCategory; mark: string; tone: string }> = {
  node: { label: 'Node.js', category: 'javascript', mark: 'JS', tone: 'mint' },
  bun: { label: 'Bun', category: 'javascript', mark: 'BN', tone: 'mint' },
  deno: { label: 'Deno', category: 'javascript', mark: 'DN', tone: 'mint' },
  python: { label: 'Python', category: 'python', mark: 'PY', tone: 'blue' },
  java: { label: 'Java', category: 'managed', mark: 'JV', tone: 'amber' },
  dotnet: { label: '.NET', category: 'managed', mark: 'NET', tone: 'blue' },
  php: { label: 'PHP', category: 'web', mark: 'PHP', tone: 'violet' },
  ruby: { label: 'Ruby', category: 'web', mark: 'RB', tone: 'rose' },
  redis: { label: 'Redis', category: 'database', mark: 'RD', tone: 'rose' },
  postgresql: { label: 'PostgreSQL', category: 'database', mark: 'PG', tone: 'blue' },
  mysql: { label: 'MySQL', category: 'database', mark: 'MY', tone: 'blue' },
  mongodb: { label: 'MongoDB', category: 'database', mark: 'MG', tone: 'mint' },
  nginx: { label: 'Nginx', category: 'infrastructure', mark: 'NX', tone: 'mint' },
  caddy: { label: 'Caddy', category: 'infrastructure', mark: 'CD', tone: 'mint' },
  docker: { label: 'Docker', category: 'infrastructure', mark: 'DK', tone: 'blue' },
  ssh: { label: 'SSH', category: 'infrastructure', mark: 'SH', tone: 'slate' },
  other: { label: '其他', category: 'other', mark: 'SV', tone: 'slate' },
}

export function serviceTypeInfo(service: Pick<Service, 'runtime' | 'executable'>) {
  const type = runtimeTypes[service.runtime] ?? runtimeTypes.other
  const executable = service.executable?.split('/').filter(Boolean).at(-1)
  return { ...type, label: type.category === 'other' && executable ? `其他 · ${executable}` : type.label }
}

export function serviceSearchText(service: Service) {
  const type = serviceTypeInfo(service)
  const category = serviceCategories.find((item) => item.id === type.category)?.label ?? ''
  return `${service.name} ${service.directory ?? ''} ${service.pid} ${service.runtime} ${type.label} ${category} ${service.executable ?? ''} ${service.command} ${service.endpoints.map((endpoint) => endpoint.port).join(' ')}`.toLowerCase()
}

// 以下辅助函数供主窗口与菜单栏悬浮面板共用，保证两处展示口径一致。
export const endpointKey = (endpoint: ServiceEndpoint) => JSON.stringify([endpoint.family, endpoint.address, endpoint.port])

export function endpointsOf(service: Service) {
  return service.status === 'launcher-only' ? [] : [...new Map(service.endpoints.map((endpoint) => [endpointKey(endpoint), endpoint])).values()]
}

export function browserUrl(endpoint: ServiceEndpoint): string | null {
  if (!endpoint.url) return null
  try {
    const url = new URL(endpoint.url)
    const local = url.hostname === 'localhost' || url.hostname === '[::1]' || /^127\.(\d{1,3}\.){2}\d{1,3}$/.test(url.hostname)
    return url.protocol === 'http:' && local && !url.username && !url.password ? endpoint.url : null
  } catch { return null }
}

export function serviceStatusText(service: Service, known: boolean) {
  return !known ? '状态未知' : service.status === 'launcher-only' ? '监听已停止 · 启动器仍运行' : '监听中'
}

export function servicePorts(service: Service) {
  return [...new Set(endpointsOf(service).map((endpoint) => endpoint.port))]
}

export interface Service {
  id: string
  pid: number
  ppid: number
  uid: number
  startTime: string
  name: string
  directory: string | null
  command: string
  runtime: ServiceRuntime
  executable?: string
  source: 'app' | 'external' | 'unknown'
  status: 'running' | 'launcher-only'
  endpoints: ServiceEndpoint[]
  ancestors: ServiceProcess[]
  treeRoot: ServiceProcess | null
  canStop: boolean
  warning: string | null
}

export interface ScanResult {
  services: Service[]
  warnings: string[]
}

export type StopScope = 'listener' | 'tree'

export interface StopResult {
  message: string
  requiresForce: boolean
  serviceId: string
}

export function scanServices() {
  return invoke<ScanResult>('scan_services')
}

export function stopService(id: string, scope: StopScope = 'listener', force = false) {
  return invoke<StopResult>('stop_service', { request: { id, scope, force } })
}
