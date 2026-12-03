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

export interface MemoryTelemetry {
  totalBytes: number
  activeBytes: number
  wiredBytes: number
  compressedBytes: number
  freeBytes: number
  usedPercent: number
}

export interface DailyMetric {
  date: string
  weekday: string
  value: number
}

export interface StorageTelemetry {
  dbBytes: number
  clipboardBytes: number
  memosBytes: number
  totalBytes: number
}

export interface WorkspaceCounts {
  totalProjects: number
  runnableProjects: number
  attentionProjects: number
  ignoredProjects: number
  pinnedClipboard: number
  recentClipboard: number
  remindersEnabled: number
  remindersTotal: number
  exportedMemos: number
}

export interface DiskTelemetry {
  totalBytes: number
  usedBytes: number
  availableBytes: number
  usedPercent: number
}

export interface BatteryTelemetry {
  percent: number
  state: 'charging' | 'charged' | 'discharging' | 'ac'
  powerSource: string
  remaining?: string | null
  healthPercent?: number | null
  cycleCount?: number | null
}

export interface ProxyTelemetry {
  enabled: boolean
  httpProxy?: string | null
  httpsProxy?: string | null
  socksProxy?: string | null
  summary: string
  exportCommand?: string | null
}

export interface ProxyAppStatus {
  id: string
  name: string
  installed: boolean
  running: boolean
}

export interface NetworkTelemetry {
  localIp?: string | null
  wifiName?: string | null
  interfaceName?: string | null
  proxy: ProxyTelemetry
}

export interface OverviewTelemetry {
  chipModel: string
  osVersion: string
  hostName: string
  uptimeSeconds: number
  cpuLoad1m: number
  cpuLoad5m: number
  cpuLoad15m: number
  cpuCores: number
  cpuPercent: number
  cpuUserPercent: number
  cpuSysPercent: number
  memory: MemoryTelemetry
  disk: DiskTelemetry
  battery?: BatteryTelemetry | null
  network: NetworkTelemetry
  dailyActivity: DailyMetric[]
  dailyRuntimeMinutes: DailyMetric[]
  storage: StorageTelemetry
  workspaceCounts: WorkspaceCounts
}

export interface MagpieConfig {
  endpoint: string
}

export interface QuotaWindow {
  name: string
  used: number
  remaining?: number | null
  limit?: number | null
  amount?: number | null
  unit?: string | null
  span?: number | null
  resetsAt?: string | null
  runsOutAt?: string | null
  text: boolean
  display?: string | null
  unlimited: boolean
  aside: boolean
  barUsed: boolean
}

export interface QuotaEntry {
  provider: string
  name?: string | null
  user?: string | null
  kind?: string | null
  plan?: string | null
  balance?: string | null
  error?: string | null
  readAt?: string | null
  windows: QuotaWindow[]
}

export interface QuotaSnapshot {
  source: 'http' | 'cli' | string
  endpoint: string
  fetchedAt: string
  entries: QuotaEntry[]
}

export interface PrinterInfo {
  name: string
  displayName?: string
  isDefault: boolean
  status: 'idle' | 'printing' | 'disabled' | 'unknown' | string
}

export interface PrinterCapabilities {
  printer: string
  mediaSizes: string[]
  defaultMedia: string
  supportsColor: boolean
  supportsDuplex: boolean
  defaultDuplex: 'one-sided' | 'two-sided-long-edge' | 'two-sided-short-edge'
}

export type PrintMediaSize = 'A4' | 'Letter' | 'A5' | 'B5' | 'Legal' | 'A6' | 'Executive'

export interface PrintPdfOptions {
  printer?: string | null
  copies: number
  pageRange?: string | null
  sides: 'one-sided' | 'two-sided-long-edge' | 'two-sided-short-edge'
  colorMode: 'color' | 'grayscale'
  media: PrintMediaSize
  fitToPage: boolean
  orientation: 'auto' | 'portrait' | 'landscape'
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
  resizeQuickWindow: (height: number) => Promise<void>
  openDataDir: () => Promise<void>
  saveMemoMarkdown: (title: string, content: string) => Promise<string>
  saveMergedImage: (image: Blob) => Promise<string | null>
  savePdfFile: (defaultFileName: string, bytes: Uint8Array) => Promise<string | null>
  ocrImageText: (bytes: Uint8Array) => Promise<string>
  readToolImage: (path: string) => Promise<ArrayBuffer>
  readToolFiles: (paths: string[]) => Promise<File[]>
  listPrinters: () => Promise<PrinterInfo[]>
  getPrinterCapabilities: (printer: string) => Promise<PrinterCapabilities>
  printPdf: (bytes: Uint8Array, options: PrintPdfOptions) => Promise<string>
  getAiSettings: () => Promise<AiSettings>
  setAiApiKey: (key: string) => Promise<AiSettings>
  clearAiApiKey: () => Promise<AiSettings>
  aiSuggestCommands: (projectId: string, description: string) => Promise<AiSuggestion[]>
  getOverviewTelemetry: () => Promise<OverviewTelemetry>
  getProxyAppsStatus: () => Promise<ProxyAppStatus[]>
  launchProxyApp: (id: string) => Promise<ProxyAppStatus[]>
  quitProxyApp: (id: string) => Promise<ProxyAppStatus[]>
  restartProxyApp: (id: string) => Promise<ProxyAppStatus[]>
  getMagpieConfig: () => Promise<MagpieConfig>
  setMagpieConfig: (endpoint: string) => Promise<MagpieConfig>
  fetchMagpieQuotas: () => Promise<QuotaSnapshot>
}

export type ProjectBackend = AppBackend
