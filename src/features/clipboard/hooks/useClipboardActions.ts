import { useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type { AppBackend } from '../../../lib/backend'
import type { ClipboardItem, Notify } from '../../../types'

/** 最多可固定的条目数量。 */
const MAX_PINNED = 5

export interface ClipboardActions {
  clearAllOpen: boolean
  setClearAllOpen: (open: boolean) => void
  togglePin: (item: ClipboardItem) => Promise<void>
  copyItem: (item: ClipboardItem) => Promise<void>
  clear: (mode: 'recent' | 'all') => Promise<void>
  openInFinder: (item: ClipboardItem) => Promise<void>
}

/** 剪切板条目的固定、复制与清空操作。 */
export function useClipboardActions(
  items: ClipboardItem[],
  setItems: Dispatch<SetStateAction<ClipboardItem[]>>,
  notify: Notify,
  backend?: AppBackend,
): ClipboardActions {
  const [clearAllOpen, setClearAllOpen] = useState(false)
  const pinnedCount = items.filter((item) => item.pinned).length

  const togglePin = async (item: ClipboardItem) => {
    if (!item.pinned && pinnedCount >= MAX_PINNED) {
      notify('最多固定 5 条', '请先取消一条已有固定记录')
      return
    }
    if (backend) {
      try {
        setItems(await backend.pinClipboardItem(item.id, !item.pinned))
        notify(item.pinned ? '已取消固定' : '已固定记录', item.pinned ? '该记录已进入最近记录' : '固定记录不会被新内容挤掉')
      } catch (error) { notify('固定失败', String(error)) }
      return
    }
    setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, pinned: !entry.pinned } : entry))
    notify(item.pinned ? '已取消固定' : '已固定记录', item.pinned ? '该记录已进入最近记录' : '固定记录不会被新内容挤掉')
  }

  const copyItem = async (item: ClipboardItem) => {
    if (backend) {
      try {
        await backend.copyClipboardItem(item.id)
        notify('已复制', item.kind === 'file' ? '文件链接已写回系统剪切板' : '内容已写回系统剪切板')
      } catch (error) { notify('复制失败', String(error)) }
      return
    }
    if (item.kind !== 'image') navigator.clipboard?.writeText(item.path ?? item.content)
    notify(item.kind === 'file' ? '文件链接已复制' : '内容已复制', item.kind === 'image' ? '原型中仅展示复制反馈' : item.content.slice(0, 60))
  }

  const clear = async (mode: 'recent' | 'all') => {
    if (backend) {
      try {
        setItems(await backend.clearClipboard(mode))
        notify(mode === 'recent' ? '最近记录已清空' : '全部记录已清空', mode === 'recent' ? '固定记录仍然保留' : '原文件不受影响')
      } catch (error) { notify('清空失败', String(error)) }
      return
    }
    setItems((current) => mode === 'recent' ? current.filter((item) => item.pinned) : [])
    notify(mode === 'recent' ? '最近记录已清空' : '全部剪切板记录已清空')
  }

  const openInFinder = async (item: ClipboardItem) => {
    if (!backend || !item.path) return
    try { await backend.openFile(item.path) }
    catch (error) { notify('打开失败', String(error)) }
  }

  return { clearAllOpen, setClearAllOpen, togglePin, copyItem, clear, openInFinder }
}
