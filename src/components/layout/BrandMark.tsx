import { cn } from '../../lib/cn'

/** 与 macOS 应用图标共用轮廓，颜色随当前主题变化。 */
export function BrandMark({ small = false }: { small?: boolean }) {
  return <span className={cn('brand-mark', small && 'brand-mark-small')} aria-hidden="true" />
}
