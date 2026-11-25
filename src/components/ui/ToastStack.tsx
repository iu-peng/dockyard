import { AnimatePresence, motion } from 'motion/react'
import type { ToastMessage } from '../../types'
import { SPRING_BOUNCY } from './MotionPrimitives'

/** 右下角 Bencho 风格弹性通知堆栈：弹簧弹入、自动重排、平滑退场。 */
export function ToastStack({ toasts }: { toasts: ToastMessage[] }) {
  return (
    <div className="toast-stack" aria-live="polite">
      <AnimatePresence mode="popLayout">
        {toasts.map((toast) => (
          <motion.div
            layout
            className="toast"
            key={toast.id}
            initial={{ opacity: 0, y: 18, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.94 }}
            transition={SPRING_BOUNCY}
          >
            <span className="toast-indicator" />
            <div><strong>{toast.title}</strong>{toast.description && <p>{toast.description}</p>}</div>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}
