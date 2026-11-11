import { useEffect, useRef } from 'react'

/**
 * 日志滚动行为：新日志到达时自动贴底，用户手动上滚后暂停贴底。
 */
export function useLogScroll(logs: unknown[], open: boolean) {
  const viewerRef = useRef<HTMLDivElement | null>(null)
  const pinnedRef = useRef(true)

  useEffect(() => {
    if (!open) return
    const viewer = viewerRef.current
    if (viewer && pinnedRef.current) viewer.scrollTop = viewer.scrollHeight
  }, [open, logs])

  /** 跳转到顶部或底部，并同步贴底状态。 */
  const scrollTo = (edge: 'top' | 'bottom') => {
    const viewer = viewerRef.current
    if (!viewer) return
    viewer.scrollTo({ top: edge === 'top' ? 0 : viewer.scrollHeight, behavior: 'smooth' })
    pinnedRef.current = edge === 'bottom'
  }

  /** 距离底部不足 48px 时恢复自动贴底。 */
  const handleScroll = () => {
    const viewer = viewerRef.current
    if (!viewer) return
    pinnedRef.current = viewer.scrollHeight - viewer.scrollTop - viewer.clientHeight < 48
  }

  return { viewerRef, scrollTo, handleScroll }
}
