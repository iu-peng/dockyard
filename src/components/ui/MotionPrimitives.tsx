import { useEffect, useRef } from 'react'
import { AnimatePresence, motion, useMotionValue, useSpring } from 'motion/react'
import { cn } from '../../lib/cn'

export const SPRING_SNAPPY = { type: 'spring', stiffness: 460, damping: 34, mass: 0.7 } as const
export const SPRING_SMOOTH = { type: 'spring', stiffness: 360, damping: 30, mass: 0.85 } as const
export const SPRING_BOUNCY = { type: 'spring', stiffness: 420, damping: 24, mass: 0.75 } as const

/** Bencho 风格光标追踪徽章：两个小眼睛随鼠标平滑追踪，使用 MotionValue 零重渲染。 */
export function EyeTrackerOrb({ running = false }: { running?: boolean }) {
  const orbRef = useRef<HTMLDivElement | null>(null)
  const rawX = useMotionValue(0)
  const rawY = useMotionValue(0)
  const x = useSpring(rawX, { stiffness: 340, damping: 26, mass: 0.45 })
  const y = useSpring(rawY, { stiffness: 340, damping: 26, mass: 0.45 })

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const rect = orbRef.current?.getBoundingClientRect()
      if (!rect) return
      const cx = rect.left + rect.width / 2
      const cy = rect.top + rect.height / 2
      const dx = event.clientX - cx
      const dy = event.clientY - cy
      const angle = Math.atan2(dy, dx)
      const dist = Math.min(3.4, Math.hypot(dx, dy) / 48)
      rawX.set(Math.cos(angle) * dist)
      rawY.set(Math.sin(angle) * dist)
    }
    const onLeave = () => { rawX.set(0); rawY.set(0) }
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerleave', onLeave)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerleave', onLeave)
    }
  }, [rawX, rawY])

  return (
    <motion.div
      ref={orbRef}
      className={cn('eye-orb', running && 'is-live')}
      whileHover={{ scale: 1.08 }}
      whileTap={{ scale: 0.92 }}
      transition={SPRING_BOUNCY}
      aria-hidden="true"
    >
      <motion.span className="eye-orb-pupil" style={{ x, y }} />
      <motion.span className="eye-orb-pupil" style={{ x, y }} />
    </motion.div>
  )
}

/** 滚动数字计数器（Bencho rolling-counter 风格）：数字变化时按位垂直弹性滚动。 */
export function RollingNumber({ value, className }: { value: number; className?: string }) {
  const digits = String(value).split('')
  return (
    <span className={cn('rolling-number', className)} aria-label={String(value)}>
      {digits.map((digit, index) => (
        <span className="rolling-digit-slot" key={`${digits.length}-${index}`}>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={digit}
              initial={{ y: '85%', opacity: 0 }}
              animate={{ y: '0%', opacity: 1 }}
              exit={{ y: '-85%', opacity: 0 }}
              transition={SPRING_SNAPPY}
              className="rolling-digit"
            >
              {digit}
            </motion.span>
          </AnimatePresence>
        </span>
      ))}
    </span>
  )
}

/** 运行中动态声波条：让活跃服务与项目状态一眼鲜活。 */
export function LiveWaveBars({ className }: { className?: string }) {
  return (
    <span className={cn('live-wave-bars', className)} aria-hidden="true">
      <motion.i
        animate={{ scaleY: [0.35, 1, 0.45, 0.85, 0.35] }}
        transition={{ duration: 1.35, repeat: Infinity, ease: 'easeInOut' }}
      />
      <motion.i
        animate={{ scaleY: [0.85, 0.35, 1, 0.4, 0.85] }}
        transition={{ duration: 1.15, repeat: Infinity, ease: 'easeInOut', delay: 0.15 }}
      />
      <motion.i
        animate={{ scaleY: [0.45, 0.9, 0.35, 1, 0.45] }}
        transition={{ duration: 1.45, repeat: Infinity, ease: 'easeInOut', delay: 0.3 }}
      />
    </span>
  )
}
