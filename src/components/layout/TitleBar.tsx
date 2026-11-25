import type { MouseEvent } from 'react'
import { Bell, Menu } from 'lucide-react'
import { motion } from 'motion/react'
import { cn } from '../../lib/cn'
import { isTauri } from '../../lib/backend'
import { startTitlebarDrag } from '../../lib/desktopInteractions'
import { IconButton } from '../ui'
import { LiveWaveBars, RollingNumber, SPRING_SNAPPY } from '../ui/MotionPrimitives'

export interface TitleBarProps {
  runningCount: number
  quickOpen: boolean
  onToggleQuickPanel: () => void
  onNotify: () => void
  onDragError: (message: string) => void
}

/** 极简 macOS 窗口标题栏：交通灯区域、居中标题与右侧活跃服务胶囊。 */
export function TitleBar({ runningCount, quickOpen, onToggleQuickPanel, onNotify, onDragError }: TitleBarProps) {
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
        <strong>Dockyard</strong>
      </div>
      <div className="titlebar-actions">
        <IconButton label="通知" onClick={onNotify}><Bell size={15} /></IconButton>
        <motion.button
          type="button"
          className={cn('menubar-button', quickOpen && 'active', runningCount > 0 && 'has-running')}
          onClick={onToggleQuickPanel}
          whileTap={{ scale: 0.96 }}
          transition={SPRING_SNAPPY}
        >
          {runningCount > 0 ? <LiveWaveBars /> : <Menu size={13} />}
          <span>{runningCount > 0 ? <><RollingNumber value={runningCount} /> 运行中</> : '菜单栏'}</span>
        </motion.button>
      </div>
    </header>
  )
}
