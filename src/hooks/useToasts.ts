import { useCallback, useEffect, useRef, useState } from 'react'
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
  const timers = useRef<Set<number>>(new Set())

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id))
  }, [])

  const notify = useCallback((title: string, description?: string) => {
    const id = Date.now() + Math.random()
    setToasts((current) => [...current.slice(-(MAX_TOASTS - 1)), { id, title, description }])
    const timer = window.setTimeout(() => {
      timers.current.delete(timer)
      dismiss(id)
    }, TOAST_TTL)
    timers.current.add(timer)
  }, [dismiss])

  // 卸载后不再触发到期的 dismiss，避免对已卸载组件 setState。
  useEffect(() => () => {
    timers.current.forEach((timer) => window.clearTimeout(timer))
    timers.current.clear()
  }, [])

  return { toasts, notify, dismiss }
}
