import { useCallback, useEffect, useMemo, useState } from 'react'
import * as Switch from '@radix-ui/react-switch'
import {
  Activity, ArrowRight, Battery, BatteryCharging, Bell, Check, Clipboard, Clock3, Copy, Cpu, FolderKanban, Globe, HardDrive, Laptop, LoaderCircle, NotebookPen, RefreshCw, RotateCw, Shield, Sparkles, Wifi,
} from 'lucide-react'
import { motion } from 'motion/react'
import { Button, IconButton } from '../../components/ui'
import { LiveWaveBars, RollingNumber, SPRING_SMOOTH } from '../../components/ui/MotionPrimitives'
import { proxyAppStatusText, useProxyApps } from '../../hooks/useProxyApps'
import type { AppBackend, OverviewTelemetry } from '../../lib/backend'
import type { ClipboardItem, Memo, Notify, Project, ViewId } from '../../types'
import { AreaLineChart, LollipopChart, MultiSegmentBar, RoundedBarChart, type CpuPoint } from './components/TelemetryCharts'

export interface OverviewPageProps {
  backend?: AppBackend
  projects: Project[]
  clipboardItems: ClipboardItem[]
  memos: Memo[]
  clipboardPaused: boolean
  notify: Notify
  onNavigate: (view: ViewId) => void
}

export function formatUptime(seconds: number): string {
  if (seconds <= 0) return '读取中…'
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days > 0) return `${days}天 ${hours}小时 ${minutes}分`
  if (hours > 0) return `${hours}小时 ${minutes}分`
  return `${minutes} 分钟`
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 4) return `${(bytes / 1024 ** 4).toFixed(2)} TB`
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}

/** macOS Finder 磁盘容量采用十进制 SI 单位（1 TB = 1000^4 B，1 GB = 1000^3 B）。 */
export function formatDiskBytes(bytes: number): string {
  if (bytes >= 1000 ** 4) return `${(bytes / 1000 ** 4).toFixed(2)} TB`
  if (bytes >= 1000 ** 3) return `${(bytes / 1000 ** 3).toFixed(1)} GB`
  if (bytes >= 1000 ** 2) return `${(bytes / 1000 ** 2).toFixed(1)} MB`
  if (bytes >= 1000) return `${(bytes / 1000).toFixed(1)} KB`
  return `${bytes} B`
}

export function batteryStateText(state: string): string {
  if (state === 'charging') return '充电中'
  if (state === 'charged') return '已充满'
  if (state === 'discharging') return '使用电池'
  return '交流电源'
}

export function demoTelemetry(projects: Project[], clipboardItems: ClipboardItem[]): OverviewTelemetry {
  const days = ['四', '五', '六', '日', '一', '二', '三']
  const dates = ['11-19', '11-20', '11-21', '11-22', '11-23', '11-24', '11-25']
  return {
    chipModel: 'Apple M1',
    osVersion: 'macOS 15.6.1',
    hostName: 'MacBook-Pro.local',
    uptimeSeconds: 3 * 86400 + 14 * 3600 + 28 * 60,
    cpuLoad1m: 2.42,
    cpuLoad5m: 1.96,
    cpuLoad15m: 1.74,
    cpuCores: 8,
    cpuPercent: 27.0,
    cpuUserPercent: 16.0,
    cpuSysPercent: 11.0,
    memory: {
      totalBytes: 16 * 1024 ** 3,
      activeBytes: 6.2 * 1024 ** 3,
      wiredBytes: 2.8 * 1024 ** 3,
      compressedBytes: 1.9 * 1024 ** 3,
      freeBytes: 5.1 * 1024 ** 3,
      usedPercent: 68.1,
    },
    disk: {
      totalBytes: 1000 * 1024 ** 3,
      usedBytes: 342 * 1024 ** 3,
      availableBytes: 658 * 1024 ** 3,
      usedPercent: 34.2,
    },
    battery: {
      percent: 94,
      state: 'charging',
      powerSource: '交流电源',
      remaining: '0:25',
      healthPercent: 89,
      cycleCount: 170,
    },
    network: {
      localIp: '192.168.1.66',
      wifiName: 'Studio-5G',
      interfaceName: 'en0',
      proxy: {
        enabled: true,
        httpProxy: 'http://127.0.0.1:7890',
        httpsProxy: 'http://127.0.0.1:7890',
        socksProxy: 'socks5://127.0.0.1:7890',
        summary: '127.0.0.1:7890',
        exportCommand: 'export https_proxy=http://127.0.0.1:7890 http_proxy=http://127.0.0.1:7890 all_proxy=socks5://127.0.0.1:7890',
      },
    },
    dailyActivity: [18, 26, 14, 22, 31, 29, 24].map((value, i) => ({ date: dates[i], weekday: days[i], value })),
    dailyRuntimeMinutes: [45, 110, 62, 85, 140, 128, 96].map((value, i) => ({ date: dates[i], weekday: days[i], value })),
    storage: {
      dbBytes: 184 * 1024,
      clipboardBytes: 3.8 * 1024 ** 2,
      memosBytes: 42 * 1024,
      totalBytes: 4.02 * 1024 ** 2,
    },
    workspaceCounts: {
      totalProjects: projects.length,
      runnableProjects: projects.filter((p) => p.runnable).length,
      attentionProjects: projects.filter((p) => !p.runnable).length,
      ignoredProjects: 0,
      pinnedClipboard: clipboardItems.filter((c) => c.pinned).length,
      recentClipboard: clipboardItems.filter((c) => !c.pinned).length,
      remindersEnabled: 2,
      remindersTotal: 3,
      exportedMemos: 4,
    },
  }
}

/** 概览仪表盘：上方「本机硬件与系统」，下方「Dockyard 工作台与项目」，清晰分层。 */
export default function OverviewPage({
  backend, projects, clipboardItems, memos, clipboardPaused, notify, onNavigate,
}: OverviewPageProps) {
  const [telemetry, setTelemetry] = useState<OverviewTelemetry | null>(() => (backend ? null : demoTelemetry(projects, clipboardItems)))
  const [refreshing, setRefreshing] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [proxyRefresh, setProxyRefresh] = useState(0)
  const [cpuSeries, setCpuSeries] = useState<CpuPoint[]>(() =>
    backend
      ? []
      : [
          { label: '-18s', value: 22.5 },
          { label: '-15s', value: 26.0 },
          { label: '-12s', value: 24.2 },
          { label: '-9s', value: 33.4 },
          { label: '-6s', value: 28.1 },
          { label: '-3s', value: 31.8 },
          { label: '现在', value: 30.3 },
        ],
  )

  const sampleNow = useCallback(async () => {
    if (!backend) return
    try {
      const next = await backend.getOverviewTelemetry()
      setTelemetry(next)
      const timeLabel = new Date().toLocaleTimeString('zh-CN', { hour12: false, minute: '2-digit', second: '2-digit' })
      setCpuSeries((prev) => {
        const seed = prev.length === 0
          ? [
              { label: '15m', value: Math.min(100, Number(((next.cpuLoad15m / next.cpuCores) * 100).toFixed(1))) },
              { label: '5m', value: Math.min(100, Number(((next.cpuLoad5m / next.cpuCores) * 100).toFixed(1))) },
            ]
          : prev
        return [...seed, { label: timeLabel, value: next.cpuPercent }].slice(-8)
      })
    } catch (error) {
      notify('读取系统状态失败', String(error))
    }
  }, [backend, notify])

  useEffect(() => {
    if (!backend) return
    let active = true
    const run = async () => { if (active) await sampleNow() }
    void run()
    const timer = window.setInterval(() => {
      if (active && document.visibilityState === 'visible') {
        void sampleNow()
        setProxyRefresh((value) => value + 1)
      }
    }, 3000)
    return () => { active = false; window.clearInterval(timer) }
  }, [backend, sampleNow])

  const handleRefresh = async () => {
    if (!backend) return
    setRefreshing(true)
    setProxyRefresh((value) => value + 1)
    try { await sampleNow() } finally { setRefreshing(false) }
  }

  const copyQuick = async (key: string, value: string, label: string) => {
    try {
      if (backend) await backend.copyText(value)
      else await navigator.clipboard?.writeText(value)
      setCopiedKey(key)
      notify(`已复制${label}`, value)
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1400)
    } catch (error) {
      notify('复制失败', String(error))
    }
  }

  const runningCount = useMemo(
    () => projects.filter((p) => ['running', 'starting', 'stopping'].includes(p.status)).length,
    [projects],
  )

  const data = telemetry ?? demoTelemetry(projects, clipboardItems)
  const proxyApps = useProxyApps({
    proxy: data.network.proxy,
    refreshSignal: proxyRefresh,
    onFeedback: notify,
    backend,
  })
  const totalActivity = data.dailyActivity.reduce((sum, item) => sum + item.value, 0)
  const avgActivity = Math.round(totalActivity / Math.max(1, data.dailyActivity.length))
  const totalRuntimeMins = data.dailyRuntimeMinutes.reduce((sum, item) => sum + item.value, 0)

  const memTotal = Math.max(1, data.memory.totalBytes)
  const memSegments = [
    { id: 'active', label: '活跃', valueLabel: formatBytes(data.memory.activeBytes), percent: (data.memory.activeBytes / memTotal) * 100, tone: 'rose' as const },
    { id: 'wired', label: '系统联动', valueLabel: formatBytes(data.memory.wiredBytes), percent: (data.memory.wiredBytes / memTotal) * 100, tone: 'blue' as const },
    { id: 'compressed', label: '已压缩', valueLabel: formatBytes(data.memory.compressedBytes), percent: (data.memory.compressedBytes / memTotal) * 100, tone: 'amber' as const },
    { id: 'free', label: '可用', valueLabel: formatBytes(data.memory.freeBytes), percent: (data.memory.freeBytes / memTotal) * 100, tone: 'muted' as const },
  ]

  const diskTotal = Math.max(1, data.disk.totalBytes)
  const diskLow = data.disk.usedPercent >= 85
  const diskSegments = [
    { id: 'used', label: '已用空间', valueLabel: formatDiskBytes(data.disk.usedBytes), percent: (data.disk.usedBytes / diskTotal) * 100, tone: diskLow ? 'rose' as const : 'blue' as const },
    { id: 'avail', label: '可用空间', valueLabel: formatDiskBytes(data.disk.availableBytes), percent: (data.disk.availableBytes / diskTotal) * 100, tone: 'muted' as const },
  ]

  const storageTotal = Math.max(1, data.storage.totalBytes)
  const storageSegments = [
    { id: 'db', label: '数据库', valueLabel: formatBytes(data.storage.dbBytes), percent: (data.storage.dbBytes / storageTotal) * 100, tone: 'blue' as const },
    { id: 'clip', label: '剪切板缓存', valueLabel: formatBytes(data.storage.clipboardBytes), percent: (data.storage.clipboardBytes / storageTotal) * 100, tone: 'mint' as const },
    { id: 'memos', label: '备忘录导出', valueLabel: formatBytes(data.storage.memosBytes), percent: (data.storage.memosBytes / storageTotal) * 100, tone: 'amber' as const },
  ]

  return (
    <section className="view overview-view">
      <header className="view-header">
        <div><h1>概览</h1></div>
        <div className="header-actions">
          {!backend && <span className="overview-demo-pill">浏览器预览 · 示例数据</span>}
          <Button variant="secondary" disabled={!backend || refreshing} onClick={() => void handleRefresh()}>
            <RefreshCw size={14} className={refreshing ? 'spin' : ''} />刷新状态
          </Button>
        </div>
      </header>

      <div className="overview-scroll">
        {/* ================= 区块 1：本机硬件与系统 ================= */}
        <section className="overview-section">
          <div className="overview-section-head">
            <div className="overview-section-title">
              <Laptop size={15} />
              <h2>本机硬件与系统</h2>
              <span className="device-spec-pill">{data.chipModel} · {data.osVersion}</span>
            </div>
            <div className="overview-quick-pills">
              <span className="hardware-chip"><Clock3 size={12} /><span>运行 {formatUptime(data.uptimeSeconds)}</span></span>
              <span className="hardware-chip">
                <Wifi size={12} />
                <span>{data.network.wifiName ? data.network.wifiName : data.network.localIp ? `网络已连 (${data.network.interfaceName ?? 'en0'})` : '未联网'}</span>
              </span>
              {data.network.localIp && (
                <button
                  type="button"
                  className="hardware-chip is-copyable"
                  onClick={() => void copyQuick('ip', data.network.localIp!, '局域网 IP')}
                  title="点击复制局域网 IP"
                >
                  <Globe size={12} />
                  <code>{data.network.localIp}</code>
                  {copiedKey === 'ip' ? <Check size={11} className="is-copied-ok" /> : <Copy size={11} />}
                </button>
              )}
              <button
                type="button"
                className="hardware-chip is-copyable"
                onClick={() => void copyQuick('host', data.hostName, '局域网主机名')}
                title="点击复制局域网主机名"
              >
                <code>{data.hostName}</code>
                {copiedKey === 'host' ? <Check size={11} className="is-copied-ok" /> : <Copy size={11} />}
              </button>
              {data.network.proxy.enabled && data.network.proxy.exportCommand ? (
                <button
                  type="button"
                  className="hardware-chip is-copyable is-proxy-on"
                  onClick={() => void copyQuick('proxy', data.network.proxy.exportCommand!, '终端代理命令')}
                  title={`系统代理已开启 (${data.network.proxy.summary})，点击复制终端 export 命令`}
                >
                  <span>代理</span>
                  <code>{data.network.proxy.summary}</code>
                  {copiedKey === 'proxy' ? <Check size={11} className="is-copied-ok" /> : <Copy size={11} />}
                </button>
              ) : (
                <span className="hardware-chip"><span>代理未开启</span></span>
              )}
            </div>
          </div>

          <div className="overview-bento">
            <div className="overview-charts-col">
              <motion.article className="bento-chart-card bento-card-cpu" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING_SMOOTH, delay: 0.02 }}>
                <div className="bento-chart-meta">
                  <div className="bento-chart-tag is-blue"><Cpu size={13} /><span>CPU 实时负载</span></div>
                  <div className="bento-chart-number">
                    <span>{data.cpuPercent.toFixed(1)}</span>
                    <small>%</small>
                  </div>
                  <p>用户 {data.cpuUserPercent.toFixed(0)}% · 系统 {data.cpuSysPercent.toFixed(0)}% · Load {data.cpuLoad1m.toFixed(2)}</p>
                </div>
                <AreaLineChart data={cpuSeries.length ? cpuSeries : [{ label: '现在', value: data.cpuPercent }]} />
              </motion.article>

              <motion.article className="bento-battery-card bento-card-battery" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING_SMOOTH, delay: 0.06 }}>
                <div className="battery-card-left">
                  <div className="bento-chart-tag is-mint">
                    {data.battery?.state === 'charging' ? <BatteryCharging size={14} /> : <Battery size={14} />}
                    <span>电池与电源</span>
                  </div>
                  {data.battery ? (
                    <>
                      <div className="bento-chart-number">
                        <RollingNumber value={data.battery.percent} />
                        <small>%</small>
                      </div>
                      <p>
                        {data.battery.powerSource} · {batteryStateText(data.battery.state)}
                        {data.battery.remaining ? ` · 剩余 ${data.battery.remaining}` : ''}
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="bento-chart-number"><span>AC</span><small>直连</small></div>
                      <p>当前设备使用交流电源供电</p>
                    </>
                  )}
                </div>
                {data.battery && (
                  <div className="battery-health-box">
                    <div className="battery-health-metric">
                      <span>电池健康度</span>
                      <strong>{data.battery.healthPercent != null ? `${data.battery.healthPercent}%` : '—'}</strong>
                    </div>
                    <div className="battery-health-metric">
                      <span>循环次数</span>
                      <strong>{data.battery.cycleCount != null ? `${data.battery.cycleCount} 次` : '—'}</strong>
                    </div>
                  </div>
                )}
              </motion.article>
            </div>

            <div className="overview-charts-col">
              <motion.section className="bento-panel bento-proxy-card" aria-label="代理启动" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING_SMOOTH, delay: 0.04 }}>
                <div className="bento-proxy-head">
                  <div className="bento-chart-tag is-mint">
                    <Shield size={13} />
                    <span>代理启动</span>
                  </div>
                  <span className={`bento-proxy-badge ${data.network.proxy.enabled ? 'is-on' : 'is-off'}`}>
                    <span className="bento-proxy-dot" aria-hidden="true" />
                    {data.network.proxy.enabled ? `系统代理 ${data.network.proxy.summary}` : '系统代理未开启'}
                  </span>
                </div>
                <div className="bento-proxy-list">
                  {proxyApps.apps.map((app) => {
                    const busy = proxyApps.busyById[app.id]
                    const switchDisabled = !proxyApps.available || !app.installed || Boolean(busy) || (!app.running && !data.network.proxy.enabled)
                    const switchTitle = !proxyApps.available
                      ? '仅 Dockyard 桌面端支持'
                      : !app.installed
                        ? `未在 /Applications 中找到 ${app.name}`
                        : !app.running && !data.network.proxy.enabled
                          ? '请先开启系统代理后再启动'
                          : app.running
                            ? `关闭以优雅退出 ${app.name}`
                            : `开启以代理启动 ${app.name}`
                    return (
                      <div key={app.id} className="bento-proxy-row">
                        <div className="bento-proxy-info">
                          <span
                            className={`status-dot ${busy ? 'is-busy' : app.running ? 'is-running' : 'is-idle'}`}
                            aria-hidden="true"
                          />
                          <strong>{app.name}</strong>
                          <span>{proxyAppStatusText(app, busy)}</span>
                        </div>
                        <div className="bento-proxy-controls">
                          {busy === 'restarting' || (app.running && !busy) ? (
                            <IconButton
                              label={`以代理重启 ${app.name}`}
                              disabled={!proxyApps.available || !data.network.proxy.enabled || Boolean(busy)}
                              onClick={() => void proxyApps.handleRestart(app)}
                              title={data.network.proxy.enabled ? `以当前系统代理重启 ${app.name}` : '请先开启系统代理'}
                            >
                              <RotateCw size={13} className={busy === 'restarting' ? 'spin bento-proxy-spin-icon' : undefined} />
                            </IconButton>
                          ) : busy ? (
                            <span className="bento-proxy-spinner-slot" aria-hidden="true">
                              <LoaderCircle size={13} className="spin bento-proxy-spin-icon" />
                            </span>
                          ) : null}
                          <Switch.Root
                            className="switch-root bento-proxy-switch"
                            checked={app.running}
                            disabled={switchDisabled}
                            onCheckedChange={(checked) => void proxyApps.handleToggle(app, checked)}
                            aria-label={`${app.name} 运行开关`}
                            title={switchTitle}
                          >
                            <Switch.Thumb className="switch-thumb" />
                          </Switch.Root>
                        </div>
                      </div>
                    )
                  })}
                </div>
                {!proxyApps.available && (
                  <p className="bento-proxy-note">浏览器预览模式仅展示状态，请在 Dockyard 桌面端使用代理启动。</p>
                )}
              </motion.section>

              <motion.section className="bento-panel bento-card-memory" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING_SMOOTH, delay: 0.07 }}>
                <MultiSegmentBar
                  title={`物理内存（${data.memory.usedPercent.toFixed(0)}% 已用）`}
                  summary={`${formatBytes(data.memory.totalBytes - data.memory.freeBytes)} / ${formatBytes(data.memory.totalBytes)}`}
                  segments={memSegments}
                />
                <div className="bento-divider" />
                <MultiSegmentBar
                  title={`本机磁盘存储（${data.disk.usedPercent.toFixed(0)}% 已用${diskLow ? ' · 空间偏紧' : ''}）`}
                  summary={`${formatDiskBytes(data.disk.usedBytes)} / ${formatDiskBytes(data.disk.totalBytes)}`}
                  segments={diskSegments}
                />
              </motion.section>
            </div>
          </div>
        </section>

        {/* ================= 区块 2：Dockyard 工作台与项目 ================= */}
        <section className="overview-section">
          <div className="overview-section-head">
            <div className="overview-section-title">
              <Sparkles size={15} />
              <h2>Dockyard 工作台与项目</h2>
              <span className="device-spec-pill">{runningCount > 0 ? `${runningCount} 个托管服务运行中` : '本地优先 · 数据仅存此 Mac'}</span>
            </div>
          </div>

          <div className="overview-bento">
            <div className="overview-charts-col">
              <motion.article className="bento-chart-card bento-card-activity" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING_SMOOTH, delay: 0.1 }}>
                <div className="bento-chart-meta">
                  <div className="bento-chart-tag is-rose"><Activity size={13} /><span>工作台活跃</span></div>
                  <div className="bento-chart-number">
                    <RollingNumber value={totalActivity} />
                    <small>次</small>
                  </div>
                  <p>近 7 天日均 {avgActivity} 次 · 启动与剪贴板</p>
                </div>
                <LollipopChart data={data.dailyActivity} unit="次" />
              </motion.article>

              <motion.article className="bento-chart-card bento-card-runtime" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING_SMOOTH, delay: 0.14 }}>
                <div className="bento-chart-meta">
                  <div className="bento-chart-tag is-amber"><Clock3 size={13} /><span>项目运行</span></div>
                  <div className="bento-chart-number">
                    <RollingNumber value={totalRuntimeMins} />
                    <small>分钟</small>
                  </div>
                  <p>近 7 天托管服务累计运行时长</p>
                </div>
                <RoundedBarChart data={data.dailyRuntimeMinutes} unit="分钟" />
              </motion.article>
            </div>

            <motion.section className="bento-panel bento-card-workspace" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING_SMOOTH, delay: 0.12 }}>
              <MultiSegmentBar
                title="应用数据目录占用"
                summary={formatBytes(data.storage.totalBytes)}
                segments={storageSegments}
              />

              <div className="workspace-status-list">
                <button type="button" className="workspace-status-row" onClick={() => onNavigate('projects')}>
                  <span className="status-row-icon is-mint"><FolderKanban size={15} /></span>
                  <div className="status-row-copy">
                    <strong>本地项目</strong>
                    <span>{data.workspaceCounts.runnableProjects} 个可运行 · {data.workspaceCounts.attentionProjects} 个待配置</span>
                  </div>
                  <div className="status-row-metric">
                    {runningCount > 0 && <LiveWaveBars />}
                    <strong>{data.workspaceCounts.totalProjects}</strong>
                    <ArrowRight size={13} />
                  </div>
                </button>

                <button type="button" className="workspace-status-row" onClick={() => onNavigate('clipboard')}>
                  <span className="status-row-icon is-blue"><Clipboard size={15} /></span>
                  <div className="status-row-copy">
                    <strong>剪切板历史</strong>
                    <span>{data.workspaceCounts.pinnedClipboard} 固定 · {data.workspaceCounts.recentClipboard} 最近 · {clipboardPaused ? '已暂停' : '正在监听'}</span>
                  </div>
                  <div className="status-row-metric">
                    <strong>{data.workspaceCounts.pinnedClipboard + data.workspaceCounts.recentClipboard}</strong>
                    <ArrowRight size={13} />
                  </div>
                </button>

                <button type="button" className="workspace-status-row" onClick={() => onNavigate('reminders')}>
                  <span className="status-row-icon is-amber"><Bell size={15} /></span>
                  <div className="status-row-copy">
                    <strong>备忘录与提醒</strong>
                    <span>{memos.length} 条备忘录（已导出 {data.workspaceCounts.exportedMemos}）· {data.workspaceCounts.remindersEnabled}/{data.workspaceCounts.remindersTotal} 活跃提醒</span>
                  </div>
                  <div className="status-row-metric">
                    <NotebookPen size={13} className="muted-inline-icon" />
                    <ArrowRight size={13} />
                  </div>
                </button>
              </div>

              <div className="bento-panel-footer">
                <Button size="sm" variant="secondary" onClick={() => backend ? void backend.openDataDir().catch((e) => notify('打开失败', String(e))) : notify('本地数据目录', '~/Library/Application Support/com.dockyard.dev')}>
                  <HardDrive size={13} />打开数据目录
                </Button>
                <Button size="sm" variant="primary" onClick={() => onNavigate('projects')}>
                  进入项目管理<ArrowRight size={13} />
                </Button>
              </div>
            </motion.section>
          </div>
        </section>
      </div>
    </section>
  )
}
