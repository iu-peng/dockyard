import type { Theme } from '../types'

declare global {
  interface Window {
    __DOCKYARD_THEME__?: unknown
  }
}

export const themeStorageKey = 'dockyard-theme'
export const isTheme = (value: unknown): value is Theme => value === 'light' || value === 'dark' || value === 'system'
export let startupThemeError: string | undefined

export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme
  document.documentElement.style.colorScheme = theme === 'system' ? 'light dark' : theme
}

export function applyStartupTheme(): Theme {
  let theme: Theme = 'system'
  if (isTheme(window.__DOCKYARD_THEME__)) {
    theme = window.__DOCKYARD_THEME__
  } else {
    try {
      const saved = localStorage.getItem(themeStorageKey)
      if (isTheme(saved)) theme = saved
    } catch (error) {
      startupThemeError = `读取本地主题失败：${String(error)}`
    }
  }
  applyTheme(theme)
  return theme
}

export function getInitialTheme(): Theme {
  const theme = document.documentElement.dataset.theme
  return isTheme(theme) ? theme : applyStartupTheme()
}
