export type ViewId = 'projects' | 'services' | 'clipboard' | 'memos' | 'settings'
export type Theme = 'light' | 'dark' | 'system'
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

export type ClipboardKind = 'text' | 'image' | 'file'

export interface ClipboardItem {
  id: string
  kind: ClipboardKind
  content: string
  source: string
  time: string
  pinned: boolean
  meta?: string
  path?: string
  imagePath?: string
}

export interface Memo {
  id: string
  title: string
  body: string
  updated: string
  updatedAt?: number
  pinned?: boolean
  pinnedAt?: number
}

export interface ToastMessage {
  id: number
  title: string
  description?: string
}

export interface ScriptEntry { name: string; command: string; runCommand: string }
export interface QuickCommand { id: string; projectId: string; name: string; command: string }
