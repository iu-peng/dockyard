import { invoke } from '@tauri-apps/api/core'
import { open, save } from '@tauri-apps/plugin-dialog'
import type { Project, ScriptEntry } from '../../types'
import type {
  AiSettings, AiSuggestion, AppBackend, ClipboardItemWire, IgnoredProject,
  MagpieConfig, OverviewTelemetry, PrinterCapabilities, PrinterInfo, PrintPdfOptions, ProjectLog, ProxyAppStatus, QuotaSnapshot,
} from './types'
import { fromWire } from './clipboard'

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

interface ToolLocalFileWire {
  name: string
  mime: string
  base64: string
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
  deleteIgnoredProject: (id) => invoke<IgnoredProject[]>('delete_ignored_project', { id }),
  restoreProject: (id) => invoke<Project[]>('restore_project', { id }),
  showMainWindow: (view) => invoke<void>('show_main_window', { view: view ?? null }),
  hideQuickWindow: () => invoke<void>('hide_quick_window'),
  resizeQuickWindow: (height) => invoke<void>('resize_quick_window', { height }),
  openDataDir: () => invoke<void>('open_data_dir'),
  saveMemoMarkdown: (title, content) => invoke<string>('save_memo_markdown', { title, content }),
  saveMergedImage: async (image) => {
    const path = await save({
      title: '保存合并图片',
      defaultPath: '合并图片.png',
      filters: [{ name: 'PNG 图片', extensions: ['png'] }],
    })
    if (!path) return null
    const bytes = new Uint8Array(await image.arrayBuffer())
    return invoke<string>('save_merged_image', { path, base64: bytesToBase64(bytes) })
  },
  savePdfFile: async (defaultFileName, bytes) => {
    const chosen = await save({
      title: '保存合并后的 PDF',
      defaultPath: defaultFileName,
      filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
    })
    if (!chosen) return null
    const path = chosen.toLowerCase().endsWith('.pdf') ? chosen : `${chosen}.pdf`
    return invoke<string>('save_pdf_file', { path, base64: bytesToBase64(bytes) })
  },
  ocrImageText: (bytes) => invoke<string>('ocr_image_text', { base64: bytesToBase64(bytes) }),
  readToolImage: async (path) => {
    const bytes = await invoke<ArrayBuffer | number[]>('read_tool_image', { path })
    return Array.isArray(bytes) ? new Uint8Array(bytes).buffer : bytes
  },
  readToolFiles: async (paths) => {
    const items = await invoke<ToolLocalFileWire[]>('read_tool_files', { paths })
    return items.map(({ name, mime, base64 }) => new File([base64ToBytes(base64)], name, { type: mime }))
  },
  listPrinters: () => invoke<PrinterInfo[]>('list_printers'),
  getPrinterCapabilities: (printer) => invoke<PrinterCapabilities>('get_printer_capabilities', { printer }),
  printPdf: (bytes: Uint8Array, options: PrintPdfOptions) =>
    invoke<string>('print_pdf_file', { base64: bytesToBase64(bytes), options }),
  getAiSettings: () => invoke<AiSettings>('get_ai_settings'),
  setAiApiKey: (key) => invoke<AiSettings>('set_ai_api_key', { key }),
  clearAiApiKey: () => invoke<AiSettings>('clear_ai_api_key'),
  aiSuggestCommands: (projectId, description) => invoke<AiSuggestion[]>('ai_suggest_commands', { id: projectId, description }),
  getOverviewTelemetry: () => invoke<OverviewTelemetry>('get_overview_telemetry'),
  getProxyAppsStatus: () => invoke<ProxyAppStatus[]>('get_proxy_apps_status'),
  launchProxyApp: (id) => invoke<ProxyAppStatus[]>('launch_proxy_app', { id }),
  quitProxyApp: (id) => invoke<ProxyAppStatus[]>('quit_proxy_app', { id }),
  restartProxyApp: (id) => invoke<ProxyAppStatus[]>('restart_proxy_app', { id }),
  getMagpieConfig: () => invoke<MagpieConfig>('get_magpie_config'),
  setMagpieConfig: (endpoint) => invoke<MagpieConfig>('set_magpie_config', { endpoint }),
  fetchMagpieQuotas: () => invoke<QuotaSnapshot>('fetch_magpie_quotas'),
}
