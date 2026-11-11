import { useCallback, useEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { isTauri } from '../../../lib/backend'
import { scanServices } from '../servicesModel'
import type { ScanResult } from '../types'

// Serialize IPC even when navigation unmounts and remounts the whole view.
let scanTail: Promise<void> = Promise.resolve()
function serializedScan() {
  const next = scanTail.then(() => scanServices())
  scanTail = next.then(() => undefined, () => undefined)
  return next
}

export function useServiceMonitor() {
  const [result, setResult] = useState<ScanResult>({ services: [], warnings: [] })
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [foreground, setForeground] = useState(false)
  const requestRef = useRef<(() => void) | null>(null)
  const refresh = useCallback(() => requestRef.current?.(), [])

  useEffect(() => {
    if (!isTauri) return
    let disposed = false
    let running = false
    let queued = false
    let focused = false
    let visible = false
    let focusRevision = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const unlisteners: Array<() => void> = []
    const nativeWindow = getCurrentWindow()
    const active = () => document.visibilityState === 'visible' && focused && visible
    const register = (registration: Promise<() => void>) => {
      void registration.then((unlisten) => {
        if (disposed) unlisten()
        else unlisteners.push(unlisten)
      }).catch(() => { /* Polling remains available if events are unavailable. */ })
    }
    const run = async () => {
      if (disposed || running) return
      running = true
      queued = false
      clearTimeout(timer)
      setScanning(true)
      try {
        const revision = focusRevision
        const [nativeFocus, nativeVisible] = await Promise.all([
          nativeWindow.isFocused().catch(() => false),
          nativeWindow.isVisible().catch(() => false),
        ])
        if (disposed) return
        if (revision === focusRevision) focused = nativeFocus
        visible = nativeVisible
        setForeground(active())
        const next = await serializedScan()
        // A stop/event/manual refresh supersedes any scan already in progress.
        if (!disposed && !queued) {
          setResult(next)
          setLastUpdated(new Date())
          setError(null)
        }
      } catch (failure) {
        if (!disposed && !queued) setError(String(failure))
      } finally {
        running = false
        if (!disposed) {
          setScanning(false)
          timer = setTimeout(() => void run(), queued ? 0 : active() ? 3000 : 10000)
        }
      }
    }
    const request = () => {
      if (disposed) return
      if (running) { queued = true; return }
      void run()
    }
    requestRef.current = request
    const onVisibility = () => {
      setForeground(active())
      request()
    }
    document.addEventListener('visibilitychange', onVisibility)
    register(nativeWindow.onFocusChanged(({ payload }) => {
      if (disposed) return
      focusRevision += 1
      focused = payload
      setForeground(active())
      request()
    }))
    register(listen('process-state', request))
    register(listen('services-changed', request))
    request()
    return () => {
      disposed = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      unlisteners.forEach((unlisten) => unlisten())
      if (requestRef.current === request) requestRef.current = null
    }
  }, [])

  return { ...result, supported: isTauri, scanning, error, lastUpdated, foreground, refresh }
}
