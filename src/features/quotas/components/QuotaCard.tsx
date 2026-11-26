import { memo } from 'react'
import { CircleAlert, Clock3, Infinity as InfinityIcon, User } from 'lucide-react'
import type { QuotaEntry, QuotaWindow } from '../../../lib/backend'
import { cn } from '../../../lib/cn'
import {
  computeWindowMetrics,
  formatKindLabel,
  type WindowTone,
} from '../quotasModel'

export interface QuotaCardProps {
  entry: QuotaEntry
  nowMs: number
}

const RING_SIZE = 48
const RING_STROKE = 4.5
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

function RadialRing({ percent, tone, label }: { percent: number; tone: WindowTone; label: string }) {
  const clamped = Math.max(0, Math.min(100, percent))
  const offset = RING_CIRCUMFERENCE * (1 - clamped / 100)
  const rounded = Math.round(clamped)

  return (
    <div
      className={cn('quota-ring', `is-${tone}`)}
      role="progressbar"
      aria-label={`${label} 剩余 ${rounded}%`}
      aria-valuenow={rounded}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <svg width={RING_SIZE} height={RING_SIZE} viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}>
        <circle
          className="quota-ring-track"
          cx={RING_SIZE / 2}
          cy={RING_SIZE / 2}
          r={RING_RADIUS}
          strokeWidth={RING_STROKE}
        />
        <circle
          className="quota-ring-fill"
          cx={RING_SIZE / 2}
          cy={RING_SIZE / 2}
          r={RING_RADIUS}
          strokeWidth={RING_STROKE}
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}
        />
      </svg>
      <span className="quota-ring-label">{rounded}%</span>
    </div>
  )
}

function WindowTile({ window, nowMs }: { window: QuotaWindow; nowMs: number }) {
  const metrics = computeWindowMetrics(window, nowMs)

  if (window.text && window.display) {
    return (
      <div className="quota-text-row">
        <span className="quota-text-row-name">{window.name || '附加项'}</span>
        <span className="quota-status-pill is-neutral">{window.display}</span>
      </div>
    )
  }

  return (
    <div className={cn('quota-metric-tile', `is-${metrics.tone}`, window.aside && 'is-aside')}>
      {window.unlimited ? (
        <div className="quota-ring is-healthy quota-ring-infinity" aria-label={`${window.name} 无限额`}>
          <InfinityIcon size={18} />
        </div>
      ) : (
        <RadialRing percent={metrics.leftPercent} tone={metrics.tone} label={window.name || '窗口'} />
      )}

      <div className="quota-metric-body">
        <div className="quota-metric-top">
          <span className="quota-metric-name" title={window.name}>{window.name || '默认窗口'}</span>
          <span className={cn('quota-status-pill', `is-${metrics.tone}`)}>{metrics.statusLabel}</span>
        </div>

        <div className="quota-metric-figure">
          <strong>{metrics.primaryValue}</strong>
          {metrics.primaryTotal && <span>{metrics.primaryTotal}</span>}
        </div>

        <div className="quota-metric-foot">
          {metrics.secondaryText && <span>{metrics.secondaryText}</span>}
          {metrics.resetRelative && (
            <span className="quota-reset-chip" title={metrics.resetExact ?? undefined}>
              <Clock3 size={10} />
              {metrics.resetRelative}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

export const QuotaCard = memo(function QuotaCard({ entry, nowMs }: QuotaCardProps) {
  const kindLabel = formatKindLabel(entry.kind)
  const numericWindows = entry.windows.filter((w) => !(w.text && w.display))
  const textWindows = entry.windows.filter((w) => w.text && w.display)

  return (
    <article className={cn('quota-account-card', entry.error && 'has-error')}>
      <header className="quota-account-head">
        <div className="quota-account-user">
          <User size={12} className="quota-user-icon" aria-hidden="true" />
          <strong title={entry.user ?? undefined}>{entry.user || '默认账号'}</strong>
        </div>
        <div className="quota-account-tags">
          {entry.plan && <span className="quota-badge is-plan" title={entry.plan}>{entry.plan}</span>}
          {kindLabel && <span className="quota-badge">{kindLabel}</span>}
          {entry.balance && <span className="quota-badge is-balance">余额 {entry.balance}</span>}
        </div>
      </header>

      {entry.error && (
        <div className="quota-entry-error" role="alert">
          <CircleAlert size={13} />
          <span>{entry.error}</span>
        </div>
      )}

      {numericWindows.length > 0 && (
        <div className={cn('quota-metrics-grid', numericWindows.length === 1 && 'is-single')}>
          {numericWindows.map((window, index) => (
            <WindowTile key={`${window.name}-${index}`} window={window} nowMs={nowMs} />
          ))}
        </div>
      )}

      {textWindows.length > 0 && (
        <div className="quota-text-rows">
          {textWindows.map((window, index) => (
            <WindowTile key={`text-${window.name}-${index}`} window={window} nowMs={nowMs} />
          ))}
        </div>
      )}

      {!entry.error && entry.windows.length === 0 && !entry.balance && (
        <p className="quota-empty-windows">该账号暂未返回用量窗口（可能处于休眠或尚未产生调用）。</p>
      )}
    </article>
  )
})
