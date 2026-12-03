import { useCallback, useEffect, useRef } from 'react'
import type { AppBackend, OverviewTelemetry } from '../lib/backend'

export function useTelemetryPolling(
  backend: AppBackend | undefined,
  interval: number,
  onSample: (data: OverviewTelemetry) => void,
  onError: (title: string, message: string) => void,
) {
  const runRef = useRef<() => Promise<void>>(async () => undefined)
  const refresh = useCallback(() => runRef.current(), [])

  useEffect(() => {
    if (!backend) return
    const sample = () => backend.getOverviewTelemetry()
    let active = true
    let timer: number | undefined
    let pending: Promise<void> | undefined
    let failureReported = false
    const visible = () => active && document.visibilityState === 'visible'

    function run() {
      if (!visible()) return Promise.resolve()
      if (pending) return pending
      window.clearTimeout(timer)
      pending = sample()
        .then((data) => {
          failureReported = false
          if (visible()) onSample(data)
        })
        .catch((error: unknown) => {
          if (!visible() || failureReported) return
          failureReported = true
          onError('读取系统状态失败', String(error))
        })
        .finally(() => {
          pending = undefined
          if (visible()) timer = window.setTimeout(() => void run(), interval)
        })
      return pending
    }

    function handleVisibility() {
      window.clearTimeout(timer)
      if (visible()) void run()
    }

    runRef.current = run
    document.addEventListener('visibilitychange', handleVisibility)
    void run()
    return () => {
      active = false
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', handleVisibility)
      runRef.current = async () => undefined
    }
  }, [backend, interval, onSample, onError])

  return refresh
}
