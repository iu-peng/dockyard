import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import type { Project, ScriptEntry } from '../../types'
import type {
  AiSettings, AiSuggestion, AppBackend, ClipboardItemWire, IgnoredProject,
  MagpieConfig, OverviewTelemetry, ProjectLog, ProxyAppStatus, QuotaSnapshot,
} from './types'
import { fromWire } from './clipboard'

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
  openDataDir: () => invoke<void>('open_data_dir'),
  saveMemoMarkdown: (title, content) => invoke<string>('save_memo_markdown', { title, content }),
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
