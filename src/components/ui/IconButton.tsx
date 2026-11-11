import type { ReactNode } from 'react'
import * as Tooltip from '@radix-ui/react-tooltip'
import { cn } from '../../lib/cn'

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** 无障碍名称，同时作为悬浮提示文案。 */
  label: string
  children: ReactNode
}

/** 仅图标的按钮；必须提供 `label` 以保证读屏可用。 */
export function IconButton({ label, children, className, ...props }: IconButtonProps) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <button type="button" aria-label={label} className={cn('icon-button', className)} {...props}>{children}</button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="tooltip" sideOffset={7}>{label}<Tooltip.Arrow /></Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}
