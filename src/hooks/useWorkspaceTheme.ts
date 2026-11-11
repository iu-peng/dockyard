import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { isTauri } from '../lib/backend'
import { applyTheme, getInitialTheme, isTheme, startupThemeError, themeStorageKey } from '../lib/theme'
import type { Theme } from '../types'

// Keep native saves in user selection order, including across hook remounts.
let nativeWrites: Promise<unknown> = Promise.resolve()

export default function useWorkspaceTheme(onError?: (message: string) => void) {
  const [theme, update] = useState<Theme>(getInitialTheme)
  const revision = useRef(0)
  const pendingWrites = useRef(0)
  const currentTheme = useRef(theme)
  const mounted = useRef(false)
  const errorHandler = useRef(onError)
  errorHandler.current = onError

  const reportError = useCallback((message: string) => {
    if (errorHandler.current) errorHandler.current(message)
    else console.error(message)
  }, [])

  const saveLocally = useCallback((next: Theme) => {
    currentTheme.current = next
    applyTheme(next)
    update(next)
    try {
      localStorage.setItem(themeStorageKey, next)
    } catch (error) {
      reportError(`保存本地主题失败：${String(error)}`)
    }
  }, [reportError])

  useEffect(() => {
    let active = true
    mounted.current = true
    if (startupThemeError) reportError(startupThemeError)
    const initialRevision = revision.current
    const onStorage = (event: StorageEvent) => {
      if (event.key !== themeStorageKey || !isTheme(event.newValue)) return
      revision.current += 1
      saveLocally(event.newValue)
    }
    window.addEventListener('storage', onStorage)
    // Subscribe before reading so a concurrent change cannot fall between them.
    const listener = isTauri ? listen<Theme>('theme-changed', ({ payload }) => {
      if (!active || !isTheme(payload)) return
      revision.current += 1
      // Earlier queued saves may echo while a newer selection is still pending.
      if (pendingWrites.current > 0 && payload !== currentTheme.current) return
      saveLocally(payload)
    }) : null
    if (listener) {
      void listener.then(async () => {
        if (!active) return
        try {
          const value = await invoke<unknown>('get_theme')
          if (active && revision.current === initialRevision && pendingWrites.current === 0 && isTheme(value)) saveLocally(value)
        } catch (error) {
          if (active) reportError(`读取主题设置失败：${String(error)}`)
        }
      }, (error) => {
        if (active) reportError(`监听主题变化失败：${String(error)}`)
      })
    }
    return () => {
      active = false
      mounted.current = false
      window.removeEventListener('storage', onStorage)
      if (listener) void listener.then((off) => off(), () => undefined)
    }
  }, [reportError, saveLocally])

  const setTheme = useCallback((next: Theme) => {
    if (!isTheme(next)) return
    revision.current += 1
    saveLocally(next)
    if (!isTauri) return
    pendingWrites.current += 1
    nativeWrites = nativeWrites.then(() => invoke('set_theme', { theme: next })).catch((error) => {
      if (mounted.current) reportError(`保存主题设置失败：${String(error)}`)
    }).finally(() => { pendingWrites.current -= 1 })
  }, [reportError, saveLocally])

  return [theme, setTheme] as const
}
