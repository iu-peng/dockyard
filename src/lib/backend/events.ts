import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { ClipboardItem } from '../../types'
import { fromWire } from './clipboard'
import type {
  BootstrapData,
  ClipboardItemWire,
  ProcessLogEvent,
  ProcessStateEvent,
} from './types'

/** 启动时一次性读取项目、扫描根目录与数据目录。 */
export async function bootstrapNative(): Promise<BootstrapData> {
  return invoke<BootstrapData>('get_bootstrap')
}

export function onProjectsUpdated(callback: () => void) {
  return listen('projects-updated', callback)
}

export function onProjectsScanFailed(callback: (message: string) => void) {
  return listen<string>('projects-scan-failed', (event) => callback(event.payload))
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

export function onClipboardSaveFailed(callback: (message: string) => void) {
  return listen<string>('clipboard-save-failed', (event) => callback(event.payload))
}

export function onQuitRequested(callback: () => void) {
  return listen('quit-requested', callback)
}

export async function onNavigate(callback: (view: string) => void) {
  let received = false
  let active = true
  const unlisten = await listen<string>('navigate-to', ({ payload }) => {
    received = true
    if (active) callback(payload)
  })
  // Recover requests that arrived before the webview subscribed; newer live events win.
  void invoke<string | null>('get_requested_main_view').then((view) => {
    if (active && !received && view) callback(view)
  }).catch((error) => console.error('读取主窗口打开位置失败', error))
  return () => { active = false; unlisten() }
}
