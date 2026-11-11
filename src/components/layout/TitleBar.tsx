import type { MouseEvent } from 'react'
import { Bell, Menu } from 'lucide-react'
import { IconButton } from '../ui'
import { startTitlebarDrag } from '../../lib/desktopInteractions'
import { isTauri } from '../../lib/backend'
import { BrandMark } from './BrandMark'

export interface TitleBarProps {
  quickOpen: boolean
  onToggleQuickPanel: () => void
  onNotify: () => void
  onDragError: (message: string) => void
}

/** 原生窗口标题栏：交通灯区域、品牌标题与右侧操作。 */
export function TitleBar({ quickOpen, onToggleQuickPanel, onNotify, onDragError }: TitleBarProps) {
  return (
    <header
      className={isTauri ? 'titlebar titlebar-native' : 'titlebar'}
      onMouseDown={(event: MouseEvent<HTMLElement>) => startTitlebarDrag(event, onDragError)}
    >
      {!isTauri && (
        <div className="traffic-lights" aria-hidden="true">
          <span className="traffic-red" /><span className="traffic-yellow" /><span className="traffic-green" />
        </div>
      )}
      {isTauri && <div className="titlebar-native-buttons" aria-hidden="true" />}
      <div className="titlebar-title">
        <span className="titlebar-dock-icon"><BrandMark small /></span>
        <strong>Dockyard</strong><span>—</span><span>本地开发工作台</span>
      </div>
      <div className="titlebar-actions">
        <span className="local-status"><span />本地工作区</span>
        <IconButton label="通知" onClick={onNotify}><Bell size={15} /></IconButton>
        <button className={quickOpen ? 'menubar-button active' : 'menubar-button'} onClick={onToggleQuickPanel}>
          <Menu size={14} /><span>菜单栏</span>
        </button>
      </div>
    </header>
  )
}
