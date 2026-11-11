import * as Switch from '@radix-ui/react-switch'
import type { ReactNode } from 'react'

export interface SettingRowProps {
  title: string
  description: string
  /** 右侧控件；开关类传入 `checked` 与 `onCheckedChange`。 */
  control?: ReactNode
  checked?: boolean
  onCheckedChange?: (checked: boolean) => void
}

/** 设置项行：标题 + 说明 + 右侧控件。 */
export function SettingRow({ title, description, control, checked, onCheckedChange }: SettingRowProps) {
  return (
    <div className="setting-row">
      <div><strong>{title}</strong><p>{description}</p></div>
      {control ?? (
        <Switch.Root className="switch-root" aria-label={title} checked={checked} onCheckedChange={onCheckedChange}>
          <Switch.Thumb className="switch-thumb" />
        </Switch.Root>
      )}
    </div>
  )
}
