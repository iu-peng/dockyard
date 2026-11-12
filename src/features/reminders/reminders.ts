import { invoke } from '@tauri-apps/api/core'

export type Schedule =
  | { kind: 'once'; start: string }
  | { kind: 'minutely'; start: string; minutes: number }
  | { kind: 'hourly'; start: string; hours: number }
  | { kind: 'daily'; time: string }
  | { kind: 'weekly'; time: string; weekday: number }
  | { kind: 'monthly'; time: string; edge: 'first' | 'last' }

export type Delivery = 'both' | 'system' | 'popup'
export type NotificationStatus = 'enabled' | 'notDetermined' | 'denied' | 'unavailable'

export const deliveryLabels: Record<Delivery, string> = {
  both: '系统通知和置顶弹窗',
  system: '仅系统通知',
  popup: '仅置顶弹窗',
}

export interface ReminderDraft {
  title: string
  description: string
  enabled: boolean
  schedule: Schedule
  delivery: Delivery
}

export interface Reminder extends ReminderDraft {
  id: string
  nextAt: number | null
}

export const reminders = {
  list: () => invoke<Reminder[]>('get_reminders'),
  preview: (schedule: Schedule) => invoke<number | null>('preview_reminder', { schedule }),
  save: (id: string | null, draft: ReminderDraft) => invoke<Reminder[]>('save_reminder', { id, draft }),
  remove: (id: string) => invoke<Reminder[]>('delete_reminder', { id }),
  test: (id: string) => invoke<{ notificationError: string | null }>('test_reminder', { id }),
  notificationStatus: (request = false) => invoke<NotificationStatus>('reminder_notification_status', { request }),
}

export const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

export const calendarNote = '已内置中国大陆 2026–2027 年放假和调休安排。其他年份暂按周末计算。'

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export function formatTime(timestamp: number) {
  return dateFormat.format(new Date(timestamp * 1000))
}

export function describeSchedule(schedule: Schedule) {
  switch (schedule.kind) {
    case 'once': return '仅提醒一次'
    case 'minutely': return `每 ${schedule.minutes} 分钟`
    case 'hourly': return `每 ${schedule.hours} 小时`
    case 'daily': return `每天 ${schedule.time}`
    case 'weekly': return `每${weekdays[schedule.weekday - 1]} ${schedule.time}`
    case 'monthly': return `${schedule.edge === 'first' ? '月初首个工作日' : '月末最后一个工作日'} ${schedule.time}`
  }
}

export function newSchedule(kind: Schedule['kind'], previous?: Schedule): Schedule {
  const date = new Date(Date.now() + (kind === 'minutely' ? 1 : 5) * 60_000)
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  const start = kind !== 'minutely' && previous && 'start' in previous ? previous.start : local.toISOString().slice(0, 16)
  const time = previous && 'time' in previous ? previous.time : '09:00'
  switch (kind) {
    case 'once': return { kind, start }
    case 'minutely': return { kind, start, minutes: 1 }
    case 'hourly': return { kind, start, hours: 2 }
    case 'daily': return { kind, time }
    case 'weekly': return { kind, time, weekday: 1 }
    case 'monthly': return { kind, time, edge: 'first' }
  }
}
