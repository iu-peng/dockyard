import type { CSSProperties, ReactNode } from 'react'

const colors = ['#29352c', '#ff8888', '#b8ee83', '#efcb7b', '#85bbff', '#c7a1f3', '#87dace', '#e6eee8']

/** Render ANSI SGR colors as React text, without interpreting log output as HTML. */
export default function LogText({ text, tone }: { text: string; tone: string }) {
  const segments: ReactNode[] = []
  const sgr = /\u001b\[([0-9;]*)m/g
  let style: CSSProperties = {}
  let start = 0
  let index = 0
  const plain = text.replace(/\u001b\[[0-9;?]*[A-LN-Za-ln-z]/g, '')
  for (const match of plain.matchAll(sgr)) {
    if (match.index! > start) segments.push(<span key={index++} style={{ ...style }}>{plain.slice(start, match.index)}</span>)
    for (const code of (match[1] || '0').split(';').map(Number)) {
      if (code === 0) style = {}
      else if (code === 1) style.fontWeight = 700
      else if (code === 22) style.fontWeight = undefined
      else if (code === 39) style.color = undefined
      else if (code >= 30 && code <= 37) style.color = colors[code - 30]
      else if (code >= 90 && code <= 97) style.color = colors[code - 90]
    }
    start = match.index! + match[0].length
  }
  segments.push(<span key={index} style={{ ...style }}>{plain.slice(start)}</span>)
  const semantic = /\b(error|failed|exception)\b|command not found|错误|失败/i.test(plain) ? 'error'
    : /\b(warn|warning)\b|警告/i.test(plain) ? 'warning'
    : /https?:\/\/|\b(ready|listening|compiled successfully)\b/i.test(plain) ? 'success' : tone
  return <span className={`log-text log-text-${semantic}`}>{segments}</span>
}
