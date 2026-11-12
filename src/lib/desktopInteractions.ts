import type { MouseEvent } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { isTauri } from './backend'

const editor = 'input, textarea, [contenteditable="true"], [contenteditable=""]'
const selectable = '.log-viewer, .command-block pre, .script-entry code, .selectable-text'

export function installSelectionRules() {
  document.addEventListener('keydown', (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'a') return
    const focused = document.activeElement
    if (focused instanceof Element && focused.closest(editor)) return
    event.preventDefault()
    const selection = window.getSelection()
    const anchor = selection?.anchorNode
    const element = anchor instanceof Element ? anchor : anchor?.parentElement
    const region = element?.closest(selectable)
    selection?.removeAllRanges()
    if (region && selection) {
      const range = document.createRange()
      range.selectNodeContents(region)
      selection.addRange(range)
    }
  })
}

export function startTitlebarDrag(event: MouseEvent<HTMLElement>, onError: (message: string) => void) {
  if (event.button !== 0 || event.detail > 1) return
  const target = event.target
  if (target instanceof Element && target.closest('button, a, input, textarea, select, [role="button"], [data-no-drag]')) return
  event.preventDefault()
  if (isTauri) void getCurrentWindow().startDragging().catch((error) => onError(String(error)))
}

export function isWorkspaceBackgroundClick({ currentTarget, target, defaultPrevented }: MouseEvent<HTMLElement>) {
  return !defaultPrevented && target instanceof Element && currentTarget.contains(target)
    && !target.closest('.project-detail, .project-row, button, a, input, textarea, select, label, [contenteditable], [role="button"]')
}
