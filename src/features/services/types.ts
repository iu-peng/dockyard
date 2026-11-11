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
