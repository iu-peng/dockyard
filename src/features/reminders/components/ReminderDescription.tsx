import { useLayoutEffect, useRef, useState } from 'react'

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function middleEllipsis(text: string, width: number, measure: (text: string) => number) {
  if (measure(text) <= width) return text
  const chars = Array.from(segmenter.segment(text), ({ segment }) => segment)
  const shorten = (count: number) => {
    const front = Math.ceil(count / 2)
    const back = Math.floor(count / 2)
    return `${chars.slice(0, front).join('')}…${back ? chars.slice(-back).join('') : ''}`
  }
  let low = 0
  let high = chars.length - 1
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (measure(shorten(mid)) <= width) low = mid
    else high = mid - 1
  }
  return shorten(low)
}

export function ReminderDescription({ description }: { description: string }) {
  const text = description.replace(/\s+/g, ' ').trim()
  const [display, setDisplay] = useState(text)
  const line = useRef<HTMLParagraphElement>(null)

  useLayoutEffect(() => {
    const element = line.current
    const context = document.createElement('canvas').getContext('2d')
    if (!element || !context) return
    const update = () => {
      const { fontWeight, fontSize, fontFamily } = getComputedStyle(element)
      context.font = `${fontWeight} ${fontSize} ${fontFamily}`
      setDisplay(middleEllipsis(text, element.clientWidth, (value) => context.measureText(value).width))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [text])

  return <p className="reminder-description" ref={line}>
    {display === text ? text : <><span aria-hidden="true">{display}</span><span className="sr-only">{text}</span></>}
  </p>
}
