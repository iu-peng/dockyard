import type { QuotaEntry, QuotaWindow } from '../../lib/backend'

export interface GoogleBenefitLink {
  id: string
  title: string
  category: string
  statusText: string
  description: string
  url: string
}

/** 第一阶段暂未自动拉取的 Google AI Pro 福利，提供官方页面快捷入口。 */
export const GOOGLE_AI_PRO_BENEFIT_LINKS: readonly GoogleBenefitLink[] = [
  {
    id: 'google-one-storage',
    title: 'Google One 存储空间与家庭共享',
    category: '存储 · 2 TB',
    statusText: '第二阶段可选接入',
    description: '查看 Drive / Gmail / Photos 合计占用与家庭组成员共享池；官方未开放家庭成员明细 API。',
    url: 'https://one.google.com/storage',
  },
  {
    id: 'google-colab',
    title: 'Google Colab 计算单元',
    category: '算力 · Compute Units',
    statusText: '无公开 API',
    description: '打开 Colab 后在右上角或「代码执行程序 → 查看资源」中查看剩余算力单元。',
    url: 'https://colab.research.google.com/',
  },
  {
    id: 'gemini-web',
    title: 'Gemini 订阅与 AI Credits',
    category: '消费级订阅',
    statusText: '无公开 API',
    description: '查看 Gemini 网页版订阅状态与消费级 AI 积分（Flow / Whisk / Veo 等）。',
    url: 'https://gemini.google.com/',
  },
  {
    id: 'aistudio-billing',
    title: 'Google AI Studio 账单与 Credits',
    category: '开发者额度',
    statusText: '需 GCP 结算权限',
    description: '查看 Google AI Pro 附赠的开发者月度 Credits 领取状态与 API 账单。',
    url: 'https://aistudio.google.com/billing',
  },
] as const

export const DEFAULT_MAGPIE_ENDPOINT = 'http://127.0.0.1:3425'

const GOOGLE_PROVIDER_KEYWORDS = ['antigravity', 'gemini', 'google', 'vertex', 'colab']

export type ToolTone = 'mint' | 'blue' | 'amber' | 'violet' | 'rose' | 'slate'
export type WindowTone = 'healthy' | 'warning' | 'critical' | 'neutral'

export interface ComputedWindowMetrics {
  usedPercent: number
  leftPercent: number
  tone: WindowTone
  statusLabel: string
  primaryValue: string
  primaryTotal: string | null
  secondaryText: string | null
  resetRelative: string | null
  resetExact: string | null
}

export interface ProviderGroup {
  key: string
  provider: string
  label: string
  monogram: string
  tone: ToolTone
  isGoogle: boolean
  entries: QuotaEntry[]
  summaryText: string
  lowestTone: WindowTone
  attentionCount: number
}

export interface QuotasOverviewStats {
  toolCount: number
  accountCount: number
  healthyAccounts: number
  attentionAccounts: number
  hasGoogleEntry: boolean
}

export function isGoogleEcosystemEntry(entry: QuotaEntry): boolean {
  const haystack = `${entry.provider} ${entry.name ?? ''} ${entry.plan ?? ''} ${entry.user ?? ''}`.toLowerCase()
  return GOOGLE_PROVIDER_KEYWORDS.some((keyword) => haystack.includes(keyword))
}

export function providerTone(provider: string): ToolTone {
  const p = provider.trim().toLowerCase()
  if (p.includes('antigravity') || p.includes('gemini') || p.includes('google')) return 'mint'
  if (p.includes('codex') || p.includes('openai')) return 'blue'
  if (p.includes('kiro') || p.includes('claude')) return 'violet'
  if (p.includes('workbuddy') || p.includes('copilot')) return 'amber'
  if (p.includes('trae') || p.includes('muse')) return 'rose'
  if (p.includes('qoder')) return 'mint'
  const tones: ToolTone[] = ['blue', 'violet', 'amber', 'rose', 'mint', 'slate']
  let hash = 0
  for (let i = 0; i < p.length; i += 1) hash = (hash * 31 + p.charCodeAt(i)) >>> 0
  return tones[hash % tones.length]
}

export function formatProviderLabel(provider: string, displayName?: string | null): string {
  if (displayName && displayName.trim()) return displayName.trim()
  const normalized = provider.trim().toLowerCase()
  if (!normalized) return '未知渠道'
  if (normalized === 'antigravity') return 'Antigravity'
  if (normalized === 'gemini' || normalized === 'gemini-cli') return 'Gemini CLI'
  if (normalized === 'claude') return 'Claude'
  if (normalized === 'codex' || normalized === 'openai') return 'OpenAI / Codex'
  if (normalized === 'copilot' || normalized === 'github-copilot') return 'GitHub Copilot'
  return provider
}

export function formatKindLabel(kind?: string | null): string {
  switch ((kind ?? '').toLowerCase()) {
    case 'subscription': return '订阅'
    case 'plan': return '套餐'
    case 'key': return 'API Key'
    default: return kind?.trim() || ''
  }
}

export function entrySearchText(entry: QuotaEntry): string {
  const windowsText = entry.windows.map((w) => `${w.name} ${w.display ?? ''}`).join(' ')
  return `${entry.provider} ${entry.name ?? ''} ${entry.user ?? ''} ${entry.plan ?? ''} ${entry.kind ?? ''} ${entry.balance ?? ''} ${windowsText}`.toLowerCase()
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, value))
}

export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return '0'
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (Math.abs(value) >= 10_000) return `${(value / 1_000).toFixed(1)}K`
  const rounded = Math.round(value * 100) / 100
  if (Number.isInteger(rounded)) return rounded.toLocaleString('en-US')
  return rounded.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

export function formatPercent(value: number): string {
  const rounded = Math.round(value * 10) / 10
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`
}

export function formatResetTime(resetsAt?: string | null, nowMs: number = Date.now()): { relative: string | null; exact: string | null } {
  if (!resetsAt) return { relative: null, exact: null }
  const timestamp = Date.parse(resetsAt)
  if (Number.isNaN(timestamp)) return { relative: resetsAt, exact: resetsAt }
  const date = new Date(timestamp)
  const exact = date.toLocaleString('zh-CN', { hour12: false })
  const diffSec = Math.floor((timestamp - nowMs) / 1000)
  if (diffSec <= 0) return { relative: '即将重置', exact }
  const days = Math.floor(diffSec / 86400)
  const hours = Math.floor((diffSec % 86400) / 3600)
  const minutes = Math.floor((diffSec % 3600) / 60)
  if (days > 0) return { relative: `${days} 天 ${hours} 小时后重置`, exact }
  if (hours > 0) return { relative: `${hours} 小时 ${minutes} 分后重置`, exact }
  return { relative: `${Math.max(1, minutes)} 分钟后重置`, exact }
}

export function computeWindowMetrics(window: QuotaWindow, nowMs: number = Date.now()): ComputedWindowMetrics {
  const reset = formatResetTime(window.resetsAt ?? window.runsOutAt, nowMs)
  if (window.unlimited) {
    return {
      usedPercent: 0,
      leftPercent: 100,
      tone: 'healthy',
      statusLabel: '无限额',
      primaryValue: '无限',
      primaryTotal: null,
      secondaryText: window.display ?? null,
      resetRelative: reset.relative,
      resetExact: reset.exact,
    }
  }
  if (window.text && window.display) {
    return {
      usedPercent: 0,
      leftPercent: 100,
      tone: 'neutral',
      statusLabel: window.display,
      primaryValue: window.display,
      primaryTotal: null,
      secondaryText: null,
      resetRelative: reset.relative,
      resetExact: reset.exact,
    }
  }

  const usedPercent = clampPercent(window.used)
  const leftPercent = typeof window.remaining === 'number' && Number.isFinite(window.remaining)
    ? clampPercent(window.remaining)
    : clampPercent(100 - usedPercent)
  const tone: WindowTone = leftPercent <= 10 ? 'critical' : leftPercent <= 30 ? 'warning' : 'healthy'
  const statusLabel = leftPercent <= 0 ? '已耗尽' : leftPercent <= 10 ? '紧张' : leftPercent <= 30 ? '偏低' : '充足'

  if (typeof window.amount === 'number' && typeof window.limit === 'number' && window.limit > 0) {
    const remaining = Math.max(0, window.limit - window.amount)
    const unit = window.unit ? ` ${window.unit}` : ''
    return {
      usedPercent,
      leftPercent,
      tone,
      statusLabel,
      primaryValue: formatCompactNumber(remaining),
      primaryTotal: `/ ${formatCompactNumber(window.limit)}${unit}`,
      secondaryText: `已用 ${formatCompactNumber(window.amount)}${unit}`,
      resetRelative: reset.relative,
      resetExact: reset.exact,
    }
  }

  return {
    usedPercent,
    leftPercent,
    tone,
    statusLabel,
    primaryValue: formatPercent(leftPercent),
    primaryTotal: '剩余',
    secondaryText: `已用 ${formatPercent(usedPercent)}`,
    resetRelative: reset.relative,
    resetExact: reset.exact,
  }
}

export function entryLowestTone(entry: QuotaEntry): WindowTone {
  if (entry.error) return 'critical'
  let worst: WindowTone = 'healthy'
  let hasNumeric = false
  for (const w of entry.windows) {
    if (w.text || w.unlimited || w.aside) continue
    hasNumeric = true
    const m = computeWindowMetrics(w)
    if (m.tone === 'critical') return 'critical'
    if (m.tone === 'warning') worst = 'warning'
  }
  return hasNumeric ? worst : 'neutral'
}

export function isAttentionEntry(entry: QuotaEntry): boolean {
  const tone = entryLowestTone(entry)
  return tone === 'warning' || tone === 'critical'
}

function summarizeGroup(entries: QuotaEntry[]): { summaryText: string; lowestTone: WindowTone; attentionCount: number } {
  let attentionCount = 0
  let lowestTone: WindowTone = 'neutral'

  // 尝试汇总同一单位的绝对剩余量（排除 Total 重复统计，优先取 Total 或单窗口）
  let totalRemaining = 0
  let totalLimit = 0
  let sharedUnit: string | null = null
  let unitConsistent = true
  let countedAbsolute = 0

  const percentSamples: number[] = []

  for (const entry of entries) {
    const tone = entryLowestTone(entry)
    if (tone === 'critical' || tone === 'warning') attentionCount += 1
    if (tone === 'critical') lowestTone = 'critical'
    else if (tone === 'warning' && lowestTone !== 'critical') lowestTone = 'warning'
    else if (tone === 'healthy' && lowestTone === 'neutral') lowestTone = 'healthy'

    const numericWindows = entry.windows.filter((w) => !w.text && !w.unlimited && !w.aside)
    if (numericWindows.length === 0) continue

    const preferredAbsolute =
      numericWindows.find((w) => w.name.toLowerCase().includes('total') && typeof w.limit === 'number' && w.limit > 0)
      ?? (numericWindows.length === 1 && typeof numericWindows[0].limit === 'number' && numericWindows[0].limit > 0
        ? numericWindows[0]
        : null)

    if (preferredAbsolute && typeof preferredAbsolute.amount === 'number' && typeof preferredAbsolute.limit === 'number') {
      const unit = preferredAbsolute.unit ?? ''
      if (sharedUnit === null) sharedUnit = unit
      else if (sharedUnit !== unit) unitConsistent = false
      totalRemaining += Math.max(0, preferredAbsolute.limit - preferredAbsolute.amount)
      totalLimit += preferredAbsolute.limit
      countedAbsolute += 1
    }

    const minLeft = Math.min(...numericWindows.map((w) => computeWindowMetrics(w).leftPercent))
    percentSamples.push(minLeft)
  }

  if (countedAbsolute > 0 && countedAbsolute === entries.length && unitConsistent && totalLimit > 0) {
    const pct = Math.round((totalRemaining / totalLimit) * 1000) / 10
    const unit = sharedUnit ? ` ${sharedUnit}` : ''
    return {
      summaryText: `总剩余 ${formatCompactNumber(totalRemaining)} / ${formatCompactNumber(totalLimit)}${unit}（${formatPercent(pct)}）`,
      lowestTone,
      attentionCount,
    }
  }

  if (percentSamples.length > 0) {
    const avg = percentSamples.reduce((sum, v) => sum + v, 0) / percentSamples.length
    return {
      summaryText: entries.length > 1
        ? `各账号最低窗口均值 ${formatPercent(avg)}`
        : `当前最低窗口剩余 ${formatPercent(percentSamples[0])}`,
      lowestTone,
      attentionCount,
    }
  }

  return {
    summaryText: '暂无数值窗口',
    lowestTone,
    attentionCount,
  }
}

export function groupQuotaEntries(entries: QuotaEntry[]): ProviderGroup[] {
  const map = new Map<string, QuotaEntry[]>()
  for (const entry of entries) {
    const key = (entry.provider || entry.name || 'unknown').trim().toLowerCase()
    const bucket = map.get(key)
    if (bucket) bucket.push(entry)
    else map.set(key, [entry])
  }

  const groups: ProviderGroup[] = []
  for (const [key, groupEntries] of map.entries()) {
    const first = groupEntries[0]
    const label = formatProviderLabel(first.provider, first.name)
    const isGoogle = groupEntries.some(isGoogleEcosystemEntry)
    const { summaryText, lowestTone, attentionCount } = summarizeGroup(groupEntries)
    const sortedMembers = [...groupEntries].sort((a, b) => (a.user ?? '').localeCompare(b.user ?? ''))
    groups.push({
      key,
      provider: first.provider,
      label,
      monogram: label.slice(0, 1).toUpperCase(),
      tone: providerTone(first.provider || label),
      isGoogle,
      entries: sortedMembers,
      summaryText,
      lowestTone,
      attentionCount,
    })
  }

  return groups.sort((a, b) => {
    if (a.isGoogle !== b.isGoogle) return a.isGoogle ? -1 : 1
    const aAnti = a.key.includes('antigravity') ? 0 : 1
    const bAnti = b.key.includes('antigravity') ? 0 : 1
    if (aAnti !== bAnti) return aAnti - bAnti
    if (b.entries.length !== a.entries.length) return b.entries.length - a.entries.length
    return a.label.localeCompare(b.label)
  })
}

export function computeOverviewStats(entries: QuotaEntry[]): QuotasOverviewStats {
  const groups = groupQuotaEntries(entries)
  let attentionAccounts = 0
  let healthyAccounts = 0
  for (const entry of entries) {
    const tone = entryLowestTone(entry)
    if (tone === 'critical' || tone === 'warning') attentionAccounts += 1
    else if (tone === 'healthy') healthyAccounts += 1
  }
  return {
    toolCount: groups.length,
    accountCount: entries.length,
    healthyAccounts,
    attentionAccounts,
    hasGoogleEntry: entries.some(isGoogleEcosystemEntry),
  }
}
