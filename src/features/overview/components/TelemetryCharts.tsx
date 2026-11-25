import { useState } from 'react'
import { motion } from 'motion/react'
import type { DailyMetric } from '../../../lib/backend'
import { SPRING_SMOOTH, SPRING_SNAPPY } from '../../../components/ui/MotionPrimitives'

/** 1. 玫瑰粉棒棒糖点线图（复刻参考图左上 Lollipop Stem-and-Dot Chart） */
export function LollipopChart({ data, unit = '次' }: { data: DailyMetric[]; unit?: string }) {
  const [hovered, setHovered] = useState<number | null>(null)
  const max = Math.max(4, ...data.map((d) => d.value))
  const w = 220
  const h = 104
  const padL = 24
  const padR = 10
  const padT = 14
  const padB = 22
  const innerW = w - padL - padR
  const innerH = h - padT - padB
  const step = data.length > 1 ? innerW / (data.length - 1) : innerW

  return (
    <div className="micro-chart" onMouseLeave={() => setHovered(null)}>
      {hovered !== null && data[hovered] && (
        <div className="micro-chart-tip is-rose">
          <span>{data[hovered].date}</span>
          <strong>{data[hovered].value} {unit}</strong>
        </div>
      )}
      <svg viewBox={`0 0 ${w} ${h}`} className="micro-chart-svg" role="img" aria-label="近7天活跃度棒棒糖图">
        {[0, 0.5, 1].map((ratio) => {
          const y = padT + innerH * (1 - ratio)
          return (
            <g key={ratio}>
              <line x1={padL} x2={w - padR} y1={y} y2={y} className="chart-grid-line" />
              <text x={padL - 6} y={y + 3} textAnchor="end" className="chart-axis-text">
                {Math.round(max * ratio)}
              </text>
            </g>
          )
        })}
        {data.map((item, idx) => {
          const x = padL + idx * step
          const y = padT + innerH * (1 - item.value / max)
          const active = hovered === idx
          return (
            <g
              key={item.date}
              className="chart-hit-col"
              onMouseEnter={() => setHovered(idx)}
            >
              <rect x={x - step / 2} y={padT - 4} width={step} height={innerH + 24} fill="transparent" />
              <motion.line
                x1={x}
                x2={x}
                y1={padT + innerH}
                initial={{ y2: padT + innerH }}
                animate={{ y2: y }}
                transition={{ ...SPRING_SMOOTH, delay: idx * 0.04 }}
                className={active ? 'lollipop-stem is-active' : 'lollipop-stem'}
              />
              <motion.circle
                cx={x}
                initial={{ cy: padT + innerH, r: 0 }}
                animate={{ cy: y, r: active ? 4.8 : 3.6 }}
                transition={{ ...SPRING_SNAPPY, delay: idx * 0.04 }}
                className={active ? 'lollipop-dot is-active' : 'lollipop-dot'}
              />
              <text x={x} y={h - 5} textAnchor="middle" className={active ? 'chart-axis-text is-active' : 'chart-axis-text'}>
                {item.weekday}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

export interface CpuPoint {
  label: string
  value: number
}

/** 2. 蓝色渐变折线面积图（复刻参考图左中 Area Line Chart） */
export function AreaLineChart({ data }: { data: CpuPoint[] }) {
  const [hovered, setHovered] = useState<number | null>(null)
  const w = 220
  const h = 104
  const padL = 26
  const padR = 10
  const padT = 14
  const padB = 22
  const innerW = w - padL - padR
  const innerH = h - padT - padB
  const max = Math.max(20, Math.ceil(Math.max(...data.map((d) => d.value), 10) / 10) * 10)
  const step = data.length > 1 ? innerW / (data.length - 1) : innerW

  const points = data.map((item, idx) => ({
    x: padL + idx * step,
    y: padT + innerH * (1 - Math.min(item.value, max) / max),
    ...item,
  }))

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
  const areaPath = points.length
    ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(padT + innerH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padT + innerH).toFixed(1)} Z`
    : ''

  return (
    <div className="micro-chart" onMouseLeave={() => setHovered(null)}>
      {hovered !== null && points[hovered] && (
        <div className="micro-chart-tip is-blue">
          <span>{points[hovered].label}</span>
          <strong>{points[hovered].value.toFixed(1)}%</strong>
        </div>
      )}
      <svg viewBox={`0 0 ${w} ${h}`} className="micro-chart-svg" role="img" aria-label="CPU 负载实时趋势图">
        <defs>
          <linearGradient id="dockyard-cpu-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--blue)" stopOpacity="0.34" />
            <stop offset="100%" stopColor="var(--blue)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((ratio) => {
          const y = padT + innerH * (1 - ratio)
          return (
            <g key={ratio}>
              <line x1={padL} x2={w - padR} y1={y} y2={y} className="chart-grid-line" />
              <text x={padL - 5} y={y + 3} textAnchor="end" className="chart-axis-text">
                {Math.round(max * ratio)}
              </text>
            </g>
          )
        })}
        {areaPath && (
          <motion.path
            d={areaPath}
            fill="url(#dockyard-cpu-grad)"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.35 }}
          />
        )}
        {linePath && (
          <motion.path
            d={linePath}
            fill="none"
            className="area-line-stroke"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.5, ease: 'easeOut' }}
          />
        )}
        {points.map((pt, idx) => {
          const active = hovered === idx
          return (
            <g key={`${idx}-${pt.label}`} className="chart-hit-col" onMouseEnter={() => setHovered(idx)}>
              <rect x={pt.x - step / 2} y={padT - 4} width={step} height={innerH + 24} fill="transparent" />
              <motion.circle
                cx={pt.x}
                cy={pt.y}
                animate={{ r: active ? 4.4 : 2.6 }}
                transition={SPRING_SNAPPY}
                className={active ? 'area-line-dot is-active' : 'area-line-dot'}
              />
              {(idx === 0 || idx === points.length - 1 || idx === Math.floor(points.length / 2)) && (
                <text x={pt.x} y={h - 5} textAnchor="middle" className={active ? 'chart-axis-text is-active' : 'chart-axis-text'}>
                  {pt.label}
                </text>
              )}
            </g>
          )
        })}
      </svg>
    </div>
  )
}

/** 3. 暖橙圆角柱状图（复刻参考图左下 Rounded Vertical Bar Chart） */
export function RoundedBarChart({ data, unit = '分钟' }: { data: DailyMetric[]; unit?: string }) {
  const [hovered, setHovered] = useState<number | null>(null)
  const max = Math.max(10, ...data.map((d) => d.value))
  const w = 220
  const h = 104
  const padL = 26
  const padR = 8
  const padT = 14
  const padB = 22
  const innerW = w - padL - padR
  const innerH = h - padT - padB
  const colW = data.length ? innerW / data.length : innerW
  const barW = Math.min(13, colW * 0.56)

  return (
    <div className="micro-chart" onMouseLeave={() => setHovered(null)}>
      {hovered !== null && data[hovered] && (
        <div className="micro-chart-tip is-amber">
          <span>{data[hovered].date}</span>
          <strong>{data[hovered].value} {unit}</strong>
        </div>
      )}
      <svg viewBox={`0 0 ${w} ${h}`} className="micro-chart-svg" role="img" aria-label="近7天项目运行时长柱状图">
        {[0, 0.5, 1].map((ratio) => {
          const y = padT + innerH * (1 - ratio)
          return (
            <g key={ratio}>
              <line x1={padL} x2={w - padR} y1={y} y2={y} className="chart-grid-line" />
              <text x={padL - 5} y={y + 3} textAnchor="end" className="chart-axis-text">
                {Math.round(max * ratio)}
              </text>
            </g>
          )
        })}
        {data.map((item, idx) => {
          const cx = padL + colW * idx + colW / 2
          const barH = item.value > 0 ? Math.max(4, (item.value / max) * innerH) : 2
          const y = padT + innerH - barH
          const active = hovered === idx
          return (
            <g key={item.date} className="chart-hit-col" onMouseEnter={() => setHovered(idx)}>
              <rect x={cx - colW / 2} y={padT - 4} width={colW} height={innerH + 24} fill="transparent" />
              <motion.rect
                x={cx - barW / 2}
                width={barW}
                rx={3.5}
                initial={{ y: padT + innerH, height: 0 }}
                animate={{ y, height: barH }}
                transition={{ ...SPRING_SMOOTH, delay: idx * 0.04 }}
                className={item.value === 0 ? 'rounded-bar is-zero' : active ? 'rounded-bar is-active' : 'rounded-bar'}
              />
              <text x={cx} y={h - 5} textAnchor="middle" className={active ? 'chart-axis-text is-active' : 'chart-axis-text'}>
                {item.weekday}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

export interface StackedSegment {
  id: string
  label: string
  valueLabel: string
  percent: number
  tone: 'rose' | 'blue' | 'amber' | 'mint' | 'muted'
}

/** 4. 多段彩色堆叠条（复刻参考图右上 Multi-Segment Stacked Bar） */
export function MultiSegmentBar({
  title, summary, segments,
}: {
  title: string
  summary: string
  segments: StackedSegment[]
}) {
  return (
    <div className="stacked-bar-block">
      <div className="stacked-bar-head">
        <span>{title}</span>
        <strong>{summary}</strong>
      </div>
      <div className="stacked-bar-track" role="img" aria-label={`${title} ${summary}`}>
        {segments.map((seg, idx) => (
          <motion.div
            key={seg.id}
            className={`stacked-bar-seg is-${seg.tone}`}
            initial={{ width: 0 }}
            animate={{ width: `${Math.max(seg.percent, seg.percent > 0 ? 1.5 : 0)}%` }}
            transition={{ ...SPRING_SMOOTH, delay: idx * 0.05 }}
            title={`${seg.label}: ${seg.valueLabel}`}
          />
        ))}
      </div>
      <div className="stacked-bar-legend">
        {segments.map((seg) => (
          <span key={seg.id} className="stacked-legend-item">
            <i className={`is-${seg.tone}`} />
            <span>{seg.label}</span>
            <strong>{seg.valueLabel}</strong>
          </span>
        ))}
      </div>
    </div>
  )
}
