import { useCallback, useState } from 'react'
import type { ToastMessage } from '../types'

/** 通知条目的展示时长（毫秒）。 */
const TOAST_TTL = 3600
/** 同时保留的通知数量上限。 */
const MAX_TOASTS = 3

export interface ToastApi {
  toasts: ToastMessage[]
  notify: (title: string, description?: string) => void
  dismiss: (id: number) => void
}

/** 全局轻量通知的状态管理。 */
export function useToasts(): ToastApi {
  const [toasts, setToasts] = useState<ToastMessage[]>([])

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id))
  }, [])

  const notify = useCallback((title: string, description?: string) => {
    const id = Date.now() + Math.random()
    setToasts((current) => [...current.slice(-(MAX_TOASTS - 1)), { id, title, description }])
    window.setTimeout(() => dismiss(id), TOAST_TTL)
  }, [dismiss])

  return { toasts, notify, dismiss }
}
