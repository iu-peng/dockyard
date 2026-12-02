import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { cn } from '../../../lib/cn'

export interface ToolDrawerProps {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  wide?: boolean
  compactHeader?: boolean
  bodyClassName?: string
  headerExtra?: ReactNode
  footer?: ReactNode
  children: ReactNode
}

const DRAWER_TRANSITION = { duration: 0.22, ease: [0.22, 1, 0.36, 1] as const }

/** 右侧滑出抽屉：用于承载预览、导出设置等次级面板，支持 Esc 与遮罩点击关闭。 */
export function ToolDrawer({
  open,
  onClose,
  title,
  subtitle,
  wide,
  compactHeader,
  bodyClassName,
  headerExtra,
  footer,
  children,
}: ToolDrawerProps) {
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="tool-drawer-root">
          <motion.div
            className="tool-drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            aria-hidden="true"
          />
          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className={cn('tool-drawer-panel', wide && 'is-wide')}
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={DRAWER_TRANSITION}
          >
            <header className={cn('tool-drawer-head', compactHeader && 'is-compact')}>
              <div className="tool-drawer-title">
                <h2>{title}</h2>
                {subtitle && !compactHeader && <p>{subtitle}</p>}
              </div>
              <div className="tool-drawer-head-right">
                {headerExtra}
                <button
                  type="button"
                  className="icon-button"
                  aria-label="关闭抽屉"
                  title="关闭"
                  onClick={onClose}
                >
                  <X size={15} />
                </button>
              </div>
            </header>
            <div className={cn('tool-drawer-body', bodyClassName)}>{children}</div>
            {footer && <footer className="tool-drawer-footer">{footer}</footer>}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  )
}
