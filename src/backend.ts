import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import type { ClipboardItem, Project, ScriptEntry } from './types'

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

export interface IgnoredProject {
  id: string
  name: string
  path: string
}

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
  restoreProject: (id: string) => Promise<Project[]>
  showMainWindow: (view?: string) => Promise<void>
  hideQuickWindow: () => Promise<void>
  openDataDir: () => Promise<void>
  saveMemoMarkdown: (title: string, content: string) => Promise<string>
}

export type ProjectBackend = AppBackend

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

interface ClipboardItemWire {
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

function fromWire(item: ClipboardItemWire): ClipboardItem {
  return {
    id: item.id,
    kind: item.kind,
    content: item.content,
    source: item.source,
    time: item.time,
    pinned: item.pinned,
    meta: item.meta ?? undefined,
    path: item.path ?? undefined,
    imagePath: item.imagePath ?? undefined,
  }
}

export function clipImageSrc(item: ClipboardItem): string | null {
  if (!isTauri && item.kind === 'image') return '/clipboard-preview.svg'
  if (!item.imagePath) return null
  return isTauri ? convertFileSrc(item.imagePath) : '/clipboard-preview.svg'
}

export const backend: AppBackend = {
  scanAll: () => invoke<Project[]>('scan_all_projects'),
  addScanRoot: async () => {
    const path = await open({ directory: true, multiple: false, title: '选择项目扫描目录' })
    return typeof path === 'string' ? invoke<Project[]>('add_scan_root', { path }) : null
  },
  addProject: async () => {
    const path = await open({ directory: true, multiple: false, title: '手动添加项目目录' })
    return typeof path === 'string' ? invoke<Project[]>('add_project', { path }) : null
  },
  renameProject: (id, name) => invoke<Project[]>('rename_project', { id, name }),
  pinProject: (id, pinned) => invoke<Project[]>('pin_project', { id, pinned }),
  saveCommand: (id, command) => invoke<Project[]>('save_run_command', { id, command }),
  removeProject: (id) => invoke<Project[]>('remove_project', { id }),
  getProjectScripts: (id) => invoke<ScriptEntry[]>('get_project_scripts', { id }),
  saveQuickCommand: (projectId, id, name, command) => invoke<Project[]>('save_quick_command', { projectId, id, name, command }),
  deleteQuickCommand: (projectId, id) => invoke<Project[]>('delete_quick_command', { projectId, id }),
  runQuickCommand: (projectId, id) => invoke<void>('run_quick_command', { projectId, id }),
  start: (id) => invoke<void>('start_project', { id }),
  stop: (id) => invoke<void>('stop_project', { id }),
  restart: (id) => invoke<void>('restart_project', { id }),
  openProject: (id, target) => invoke<void>('open_project', { id, target }),
  openUrl: (url) => invoke<void>('open_url', { url }),
  copyText: (text) => invoke<void>('copy_text', { text }),
  getLogs: (id) => invoke<ProjectLog[]>('get_project_logs', { id }),
  clearLogs: (id) => invoke<void>('clear_project_logs', { id }),
  quit: (mode) => invoke<void>('quit_app', { mode }),
  getClipboardItems: async () => (await invoke<ClipboardItemWire[]>('get_clipboard_items')).map(fromWire),
  getClipboardPaused: () => invoke<boolean>('get_clipboard_paused'),
  setClipboardPaused: (paused) => invoke<boolean>('set_clipboard_paused', { paused }),
  pinClipboardItem: async (id, pinned) =>
    (await invoke<ClipboardItemWire[]>('pin_clipboard_item', { id, pinned })).map(fromWire),
  clearClipboard: async (mode) =>
    (await invoke<ClipboardItemWire[]>('clear_clipboard', { mode })).map(fromWire),
  copyClipboardItem: (id) => invoke<void>('copy_clipboard_item', { id }),
  getClipboardPreview: (id) => invoke<ArrayBuffer>('get_clipboard_preview', { id }),
  openClipboardPreview: (id) => invoke<void>('open_clipboard_preview', { id }),
  openFile: (path) => invoke<void>('open_file', { path }),
  getIgnoredProjects: () => invoke<IgnoredProject[]>('get_ignored_projects'),
  restoreProject: (id) => invoke<Project[]>('restore_project', { id }),
  showMainWindow: (view) => invoke<void>('show_main_window', { view: view ?? null }),
  hideQuickWindow: () => invoke<void>('hide_quick_window'),
  openDataDir: () => invoke<void>('open_data_dir'),
  saveMemoMarkdown: (title, content) => invoke<string>('save_memo_markdown', { title, content }),
}

export async function bootstrapNative(): Promise<BootstrapData> {
  return invoke<BootstrapData>('get_bootstrap')
}

export function onProcessLog(callback: (event: ProcessLogEvent) => void) {
  return listen<ProcessLogEvent>('process-log', (event) => callback(event.payload))
}

export function onProcessState(callback: (event: ProcessStateEvent) => void) {
  return listen<ProcessStateEvent>('process-state', (event) => callback(event.payload))
}

export function onClipboardUpdated(callback: (items: ClipboardItem[]) => void) {
  return listen<ClipboardItemWire[]>('clipboard-updated', (event) =>
    callback(event.payload.map(fromWire)),
  )
}

export function onClipboardPauseChanged(callback: (paused: boolean) => void) {
  return listen<boolean>('clipboard-pause-changed', (event) => callback(event.payload))
}

export function onClipboardSkipped(callback: (message: string) => void) {
  return listen<string>('clipboard-skipped', (event) => callback(event.payload))
}

export function onQuitRequested(callback: () => void) {
  return listen('quit-requested', callback)
}

export function onNavigate(callback: (view: string) => void) {
  return listen<string>('navigate-to', (event) => callback(event.payload))
}
