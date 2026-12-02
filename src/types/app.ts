export const VIEW_IDS = [
  'overview',
  'projects',
  'services',
  'quotas',
  'clipboard',
  'memos',
  'reminders',
  'tools',
  'settings',
] as const

export type ViewId = (typeof VIEW_IDS)[number]

export function isViewId(value: string): value is ViewId {
  return (VIEW_IDS as readonly string[]).includes(value)
}

export type Theme = 'light' | 'dark' | 'system'

export interface ToastMessage {
  id: number
  title: string
  description?: string
}

/** 统一的轻量通知回调签名，贯穿所有页面。 */
export type Notify = (title: string, description?: string) => void
