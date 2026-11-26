import { useCallback, useEffect, useState } from 'react'
import type { AppBackend, QuotaSnapshot } from '../../../lib/backend'
import { DEFAULT_MAGPIE_ENDPOINT } from '../quotasModel'

export interface UseQuotasResult {
  supported: boolean
  endpoint: string
  snapshot: QuotaSnapshot | null
  loading: boolean
  savingEndpoint: boolean
  error: string | null
  refresh: () => Promise<void>
  saveEndpoint: (nextEndpoint: string) => Promise<boolean>
}

/** 读取本机 Magpie 额度快照与网关配置；浏览器模式下明确降级，不伪造数据。 */
export function useQuotas(backend?: AppBackend): UseQuotasResult {
  const supported = Boolean(backend)
  const [endpoint, setEndpoint] = useState(DEFAULT_MAGPIE_ENDPOINT)
  const [snapshot, setSnapshot] = useState<QuotaSnapshot | null>(null)
  const [loading, setLoading] = useState(false)
  const [savingEndpoint, setSavingEndpoint] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!backend) return
    setLoading(true)
    try {
      const next = await backend.fetchMagpieQuotas()
      setSnapshot(next)
      setEndpoint(next.endpoint)
      setError(null)
    } catch (failure) {
      setError(String(failure))
    } finally {
      setLoading(false)
    }
  }, [backend])

  useEffect(() => {
    if (!backend) return
    let active = true
    setLoading(true)
    void backend.getMagpieConfig()
      .then((config) => {
        if (active) setEndpoint(config.endpoint)
      })
      .catch(() => undefined)
      .then(() => backend.fetchMagpieQuotas())
      .then((next) => {
        if (!active) return
        setSnapshot(next)
        setEndpoint(next.endpoint)
        setError(null)
      })
      .catch((failure) => {
        if (active) setError(String(failure))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [backend])

  const saveEndpoint = useCallback(async (nextEndpoint: string): Promise<boolean> => {
    if (!backend) return false
    setSavingEndpoint(true)
    try {
      const saved = await backend.setMagpieConfig(nextEndpoint)
      setEndpoint(saved.endpoint)
      setError(null)
      const next = await backend.fetchMagpieQuotas()
      setSnapshot(next)
      return true
    } catch (failure) {
      setError(String(failure))
      return false
    } finally {
      setSavingEndpoint(false)
    }
  }, [backend])

  return {
    supported,
    endpoint,
    snapshot,
    loading,
    savingEndpoint,
    error,
    refresh,
    saveEndpoint,
  }
}
