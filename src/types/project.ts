export type ProjectStatus = 'running' | 'starting' | 'stopping' | 'stopped' | 'unmanaged'
export type ProjectKind = 'Web' | 'H5' | 'API' | '小程序' | 'RN' | '文档' | '项目'

export interface Project {
  id: string
  name: string
  folderName?: string
  customName?: string | null
  path: string
  kind: ProjectKind
  initials: string
  tone: string
  command: string
  packageManager: string
  status: ProjectStatus
  runnable: boolean
  manual: boolean
  pinned?: boolean
  issue?: string
  port?: number
  updated: string
  quickCommands?: QuickCommand[]
}

export interface ScriptEntry {
  name: string
  command: string
  runCommand: string
}

export interface QuickCommand {
  id: string
  projectId: string
  name: string
  command: string
}
