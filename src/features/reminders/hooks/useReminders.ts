import { useCallback, useEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { isTauri } from '../../../lib/backend'
import { reminders } from '../reminders'
import type { Reminder } from '../reminders'

export function useReminders(active = true) {
  const [items, setItems] = useState<Reminder[]>([])
  const [loading, setLoading] = useState(isTauri)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const revision = useRef(0)

  const refresh = useCallback(async () => {
    const request = ++revision.current
    try {
      const result = await reminders.list()
      if (request === revision.current) { setItems(result); setError('') }
    } catch (failure) {
      if (request === revision.current) setError(String(failure))
    } finally {
      if (request === revision.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!isTauri || !active) return
    let mounted = true
    const subscription = listen('reminders-changed', () => { if (mounted) void refresh() })
    void subscription.then(() => { if (mounted) void refresh() }).catch(() => { if (mounted) void refresh() })
    return () => {
      mounted = false
      ++revision.current
      void subscription.then((unlisten) => unlisten()).catch(() => undefined)
    }
  }, [active, refresh])

  const update = async (action: () => Promise<Reminder[]>) => {
    setBusy(true)
    const request = ++revision.current
    try {
      const result = await action()
      if (revision.current === request) { setItems(result); setError('') }
      else await refresh()
    } finally {
      setBusy(false)
    }
  }

  return { items, loading, error, busy, refresh, update }
}
