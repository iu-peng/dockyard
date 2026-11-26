import { useCallback, useEffect, useRef, useState } from 'react'
import { backend as defaultBackend, isTauri, type AppBackend, type ProxyAppStatus, type ProxyTelemetry } from '../lib/backend'

export type ProxyAppBusyAction = 'launching' | 'quitting' | 'restarting'

const PREVIEW_APPS: ProxyAppStatus[] = [
  { id: 'antigravity', name: 'Antigravity', installed: true, running: false },
  { id: 'antigravity-ide', name: 'Antigravity IDE', installed: true, running: false },
]

export function proxyAppStatusText(app: ProxyAppStatus, busy?: ProxyAppBusyAction): string {
  if (busy === 'launching') return '正在启动…'
  if (busy === 'quitting') return '正在退出…'
  if (busy === 'restarting') return '正在重启…'
  if (!app.installed) return '未安装'
  return app.running ? '运行中' : '未运行'
}

export interface UseProxyAppsOptions {
  proxy: ProxyTelemetry
  refreshSignal: number
  onFeedback: (title: string, description?: string) => void
  backend?: AppBackend
}

/** 跨窗口复用的代理启动应用状态与操作 Hook（仅按 refreshSignal 与操作触发查询，不新增后台轮询）。 */
export function useProxyApps({ proxy, refreshSignal, onFeedback, backend }: UseProxyAppsOptions) {
  const activeBackend = backend ?? (isTauri ? defaultBackend : undefined)
  const [apps, setApps] = useState<ProxyAppStatus[]>(activeBackend ? [] : PREVIEW_APPS)
  const [busyById, setBusyById] = useState<Record<string, ProxyAppBusyAction | undefined>>({})
  const followUpTimers = useRef<number[]>([])

  const clearFollowUpTimers = useCallback(() => {
    followUpTimers.current.forEach((id) => window.clearTimeout(id))
    followUpTimers.current = []
  }, [])

  const load = useCallback(async () => {
    if (!activeBackend) return
    try {
      setApps(await activeBackend.getProxyAppsStatus())
    } catch (error) {
      onFeedback('读取应用状态失败', String(error))
    }
  }, [activeBackend, onFeedback])

  const scheduleRecheck = useCallback(() => {
    if (!activeBackend) return
    clearFollowUpTimers()
    followUpTimers.current = [600, 1800].map((delay) => window.setTimeout(() => {
      void load()
    }, delay))
  }, [activeBackend, clearFollowUpTimers, load])

  useEffect(() => {
    void load()
  }, [load, refreshSignal])

  useEffect(() => clearFollowUpTimers, [clearFollowUpTimers])

  const handleToggle = useCallback(async (app: ProxyAppStatus, nextChecked: boolean) => {
    if (!activeBackend) {
      onFeedback('仅桌面端可用', '请在 Dockyard 桌面端使用代理启动')
      return
    }
    if (nextChecked && !proxy.enabled) {
      onFeedback('系统代理未开启', '请先开启 Clash Party 系统代理')
      return
    }
    const action: ProxyAppBusyAction = nextChecked ? 'launching' : 'quitting'
    setBusyById((current) => ({ ...current, [app.id]: action }))
    try {
      const next = nextChecked
        ? await activeBackend.launchProxyApp(app.id)
        : await activeBackend.quitProxyApp(app.id)
      setApps(next)
      onFeedback(nextChecked ? `已代理启动 ${app.name}` : `已退出 ${app.name}`)
      const updated = next.find((item) => item.id === app.id)
      if (!updated || updated.running !== nextChecked) {
        scheduleRecheck()
      }
    } catch (error) {
      onFeedback(nextChecked ? `启动 ${app.name} 失败` : `退出 ${app.name} 失败`, String(error))
      void load()
      scheduleRecheck()
    } finally {
      setBusyById((current) => ({ ...current, [app.id]: undefined }))
    }
  }, [activeBackend, load, onFeedback, proxy.enabled, scheduleRecheck])

  const handleRestart = useCallback(async (app: ProxyAppStatus) => {
    if (!activeBackend) return
    if (!proxy.enabled) {
      onFeedback('系统代理未开启', '请先开启 Clash Party 系统代理')
      return
    }
    setBusyById((current) => ({ ...current, [app.id]: 'restarting' }))
    try {
      const next = await activeBackend.restartProxyApp(app.id)
      setApps(next)
      onFeedback(`已以代理重启 ${app.name}`)
      const updated = next.find((item) => item.id === app.id)
      if (!updated || !updated.running) {
        scheduleRecheck()
      }
    } catch (error) {
      onFeedback(`重启 ${app.name} 失败`, String(error))
      void load()
      scheduleRecheck()
    } finally {
      setBusyById((current) => ({ ...current, [app.id]: undefined }))
    }
  }, [activeBackend, load, onFeedback, proxy.enabled, scheduleRecheck])

  return {
    apps,
    busyById,
    available: Boolean(activeBackend),
    handleToggle,
    handleRestart,
  }
}
