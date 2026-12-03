import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

type Point = { x: number; y: number }
type ZoomAnchor = { fraction: Point; client: Point }

const FRAME_PADDING = 12

// WKWebView exposes the magnification gesture as a cumulative scale.
interface MagnifyEvent extends MouseEvent {
  scale: number
}

export function useImagePreviewZoom(width: number, height: number, enabled: boolean) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const [fit, setFit] = useState(1)
  const [zoom, setZoom] = useState<number | null>(null)
  const scale = zoom ?? fit
  const currentScale = useRef(1)
  const fitScale = useRef(1)
  const anchor = useRef<ZoomAnchor | null>(null)

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport || !enabled) return
    const update = () => setFit(Math.min(
      1,
      Math.max(1, viewport.clientWidth - FRAME_PADDING * 2) / width,
      Math.max(1, viewport.clientHeight - FRAME_PADDING * 2) / height,
    ))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [width, height, enabled])

  useLayoutEffect(() => {
    currentScale.current = scale
    fitScale.current = fit
    const viewport = viewportRef.current
    const image = imageRef.current
    const point = anchor.current
    anchor.current = null
    if (!viewport || !image || !point) return
    const bounds = image.getBoundingClientRect()
    viewport.scrollLeft += bounds.left + bounds.width * point.fraction.x - point.client.x
    viewport.scrollTop += bounds.top + bounds.height * point.fraction.y - point.client.y
  }, [scale, fit])

  const changeZoom = useCallback((requested: number | null, client?: Point) => {
    const viewport = viewportRef.current
    const image = imageRef.current
    if (!viewport || !image) return
    const fitted = fitScale.current
    const next = requested === null ? fitted : Math.max(Math.min(fitted, 0.1), Math.min(4, requested))
    if (next !== currentScale.current) {
      const bounds = image.getBoundingClientRect()
      const frame = viewport.getBoundingClientRect()
      const point = client ?? { x: frame.left + viewport.clientWidth / 2, y: frame.top + viewport.clientHeight / 2 }
      anchor.current = {
        fraction: { x: (point.x - bounds.left) / bounds.width, y: (point.y - bounds.top) / bounds.height },
        client: point,
      }
      currentScale.current = next
    }
    setZoom(requested === null ? null : next)
  }, [])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport || !enabled) return
    let nativeStart: number | undefined
    let touchStart: { distance: number; scale: number } | undefined
    let frame: number | undefined
    let pending: { scale: number; client?: Point } | undefined

    function scheduleZoom(scale: number, client?: Point) {
      pending = { scale, client }
      if (frame !== undefined) return
      frame = requestAnimationFrame(() => {
        const next = pending
        frame = undefined
        pending = undefined
        if (next) changeZoom(next.scale, next.client)
      })
    }


    function handleWheel(event: WheelEvent) {
      if (!event.ctrlKey) return
      event.preventDefault()
      if (nativeStart !== undefined) return
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 160 : 1)
      scheduleZoom((pending?.scale ?? currentScale.current) * Math.exp(-delta * 0.01), { x: event.clientX, y: event.clientY })
    }

    function handleNativeStart(event: Event) {
      event.preventDefault()
      if (!touchStart) nativeStart = pending?.scale ?? currentScale.current
    }

    function handleNativeChange(event: Event) {
      event.preventDefault()
      if (nativeStart === undefined) return
      const { scale, clientX, clientY } = event as MagnifyEvent
      if (!Number.isFinite(scale) || scale <= 0) return
      const point = Number.isFinite(clientX) && Number.isFinite(clientY) ? { x: clientX, y: clientY } : undefined
      scheduleZoom(nativeStart * scale, point)
    }

    function handleNativeEnd(event: Event) {
      event.preventDefault()
      nativeStart = undefined
    }

    function handleTouch(event: TouchEvent) {
      const [first, second] = Array.from(event.touches)
      if (!first || !second) return
      event.preventDefault()
      if (nativeStart !== undefined) return
      const distance = Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY)
      if (!distance) return
      touchStart ??= { distance, scale: pending?.scale ?? currentScale.current }
      scheduleZoom(touchStart.scale * distance / touchStart.distance, {
        x: (first.clientX + second.clientX) / 2,
        y: (first.clientY + second.clientY) / 2,
      })
    }

    function handleTouchEnd(event: TouchEvent) {
      if (event.touches.length < 2) touchStart = undefined
    }

    viewport.addEventListener('wheel', handleWheel, { passive: false })
    viewport.addEventListener('gesturestart', handleNativeStart, { passive: false })
    viewport.addEventListener('gesturechange', handleNativeChange, { passive: false })
    viewport.addEventListener('gestureend', handleNativeEnd, { passive: false })
    viewport.addEventListener('touchstart', handleTouch, { passive: false })
    viewport.addEventListener('touchmove', handleTouch, { passive: false })
    viewport.addEventListener('touchend', handleTouchEnd)
    viewport.addEventListener('touchcancel', handleTouchEnd)
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      viewport.removeEventListener('wheel', handleWheel)
      viewport.removeEventListener('gesturestart', handleNativeStart)
      viewport.removeEventListener('gesturechange', handleNativeChange)
      viewport.removeEventListener('gestureend', handleNativeEnd)
      viewport.removeEventListener('touchstart', handleTouch)
      viewport.removeEventListener('touchmove', handleTouch)
      viewport.removeEventListener('touchend', handleTouchEnd)
      viewport.removeEventListener('touchcancel', handleTouchEnd)
    }
  }, [changeZoom, enabled])

  return { viewportRef, imageRef, scale, zoom, changeZoom }
}
