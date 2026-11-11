import { cn } from '../../lib/cn'

/** 应用品牌图标，绘制在渐变色块上。 */
export function BrandMark({ small = false }: { small?: boolean }) {
  return (
    <span className={cn('brand-mark', small && 'brand-mark-small')} aria-hidden="true">
      <svg viewBox="24 37 210 196" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <path d="M128 53C135 53 140 57 147 61L207 96C217 102 217 113 207 119L147 155C135 162 121 162 109 155L49 119C39 113 39 102 49 96L109 61C116 57 121 53 128 53Z" fill="currentColor" stroke="none" />
        <path d="M51 158L110 195Q128 207 146 195L205 158" strokeWidth="20" />
      </svg>
    </span>
  )
}
