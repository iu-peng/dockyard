import type { ClipboardItem, Project, ScriptEntry } from '../../types'

export interface ProjectLog {
  time: string
  text: string
  tone: string
}

export interface BootstrapData {
  projects: Project[]
  scanRoots: string[]
  dataDir: string
}

export interface ProcessLogEvent extends ProjectLog {
  projectId: string
}

export interface ProcessStateEvent {
  projectId: string
  status: Project['status']
  port?: number
  exitCode?: number
}

export interface AiSettings {
  configured: boolean
  model: string
}

export interface AiSuggestion {
  label: string
  command: string
  reason: string
}

export interface IgnoredProject {
  id: string
  name: string
  path: string
}

/** Rust 侧序列化后的剪切板条目，可空字段在转换层折叠为 undefined。 */
export interface ClipboardItemWire {
  id: string
  kind: ClipboardItem['kind']
  content: string
  source: string
  time: string
  pinned: boolean
  meta?: string | null
  path?: string | null
  imagePath?: string | null
}

/**
 * 与 Rust 后端通信的统一契约。
 * 浏览器原型下所有方法均不可用，调用方通过 `isTauri` 判断是否传入本接口。
 */
export interface AppBackend {
  scanAll: () => Promise<Project[]>
  addScanRoot: () => Promise<Project[] | null>
  addProject: () => Promise<Project[] | null>
  renameProject: (id: string, name: string) => Promise<Project[]>
  pinProject: (id: string, pinned: boolean) => Promise<Project[]>
  saveCommand: (id: string, command: string) => Promise<Project[]>
  removeProject: (id: string) => Promise<Project[]>
  getProjectScripts: (id: string) => Promise<ScriptEntry[]>
  saveQuickCommand: (projectId: string, id: string | null, name: string, command: string) => Promise<Project[]>
  deleteQuickCommand: (projectId: string, id: string) => Promise<Project[]>
  runQuickCommand: (projectId: string, id: string) => Promise<void>
  start: (id: string) => Promise<void>
  stop: (id: string) => Promise<void>
  restart: (id: string) => Promise<void>
  openProject: (id: string, target: string) => Promise<void>
  openUrl: (url: string) => Promise<void>
  copyText: (text: string) => Promise<void>
  getLogs: (id: string) => Promise<ProjectLog[]>
  clearLogs: (id: string) => Promise<void>
  quit: (mode: 'stopped' | 'left') => Promise<void>
  getClipboardItems: () => Promise<ClipboardItem[]>
  getClipboardPaused: () => Promise<boolean>
  setClipboardPaused: (paused: boolean) => Promise<boolean>
  pinClipboardItem: (id: string, pinned: boolean) => Promise<ClipboardItem[]>
  clearClipboard: (mode: 'recent' | 'all') => Promise<ClipboardItem[]>
  copyClipboardItem: (id: string) => Promise<void>
  getClipboardPreview: (id: string) => Promise<ArrayBuffer>
  openClipboardPreview: (id: string) => Promise<void>
  openFile: (path: string) => Promise<void>
  getIgnoredProjects: () => Promise<IgnoredProject[]>
  deleteIgnoredProject: (id: string) => Promise<IgnoredProject[]>
  restoreProject: (id: string) => Promise<Project[]>
  showMainWindow: (view?: string) => Promise<void>
  hideQuickWindow: () => Promise<void>
  openDataDir: () => Promise<void>
  saveMemoMarkdown: (title: string, content: string) => Promise<string>
  getAiSettings: () => Promise<AiSettings>
  setAiApiKey: (key: string) => Promise<AiSettings>
  clearAiApiKey: () => Promise<AiSettings>
  aiSuggestCommands: (projectId: string, description: string) => Promise<AiSuggestion[]>
}

export type ProjectBackend = AppBackend
