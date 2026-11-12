import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type { AppBackend } from '../../../lib/backend'
import type { Memo, Notify } from '../../../types'

/** 备忘录的时间戳格式，用于插入正文。 */
export function timeStamp(date = new Date()) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** 取正文首个非空行作为列表摘要。 */
export function memoSnippet(memo: Memo) {
  return memo.body.split('\n').map((line) => line.trim()).find(Boolean) ?? '暂无内容'
}

/** 标题与正文拼接，供“复制全文”使用。 */
export function memoFullText(memo: Memo) {
  return [memo.title.trim(), memo.body].filter(Boolean).join('\n')
}

export type MemoFilter = 'all' | 'pinned'

export interface MemoActions {
  ordered: Memo[]
  selected: Memo | undefined
  saved: boolean
  query: string
  setQuery: (query: string) => void
  filter: MemoFilter
  setFilter: (filter: MemoFilter) => void
  selectMemo: (id: string) => void
  searchRef: React.RefObject<HTMLInputElement | null>
  titleRef: React.RefObject<HTMLInputElement | null>
  editorRef: React.RefObject<HTMLTextAreaElement | null>
  edit: (changes: Partial<Memo>) => void
  addMemo: () => void
  togglePin: (memo: Memo) => void
  copyText: (text: string, title: string, description?: string) => Promise<void>
  insertSnippet: (snippet: string) => void
  exportMarkdown: () => Promise<void>
  removeMemo: () => void
}

/** 备忘录的排序、增删改、搜索筛选与编辑状态。 */
export function useMemos(
  memos: Memo[],
  setMemos: Dispatch<SetStateAction<Memo[]>>,
  notify: Notify,
  backend?: AppBackend,
): MemoActions {
  const [selectedId, setSelectedId] = useState(memos[0]?.id ?? '')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<MemoFilter>('all')
  const [saved, setSaved] = useState(true)
  const searchRef = useRef<HTMLInputElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const editorRef = useRef<HTMLTextAreaElement>(null)
  const savedTimer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(savedTimer.current), [])

  // 置顶优先；置顶组内按置顶时间倒序，刚置顶的会跳到最前；其余按最后编辑时间倒序。
  const ordered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return [...memos]
      .filter((memo) => filter === 'all' || memo.pinned)
      .filter((memo) => !keyword || `${memo.title} ${memo.body}`.toLowerCase().includes(keyword))
      .sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
        if (a.pinned) {
          const pinnedDelta = (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0)
          if (pinnedDelta !== 0) return pinnedDelta
        }
        return (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
      })
  }, [memos, query, filter])

  const selected = memos.find((memo) => memo.id === selectedId) ?? memos[0]

  const patch = useCallback((id: string, changes: Partial<Memo>) => {
    setMemos((current) => current.map((memo) => memo.id === id ? { ...memo, ...changes } : memo))
  }, [setMemos])

  const markDirty = useCallback(() => {
    setSaved(false)
    // 用单个可清除的 timer 实现 debounce：连续输入时不会闪烁“已保存”，卸载后也不再 setState。
    window.clearTimeout(savedTimer.current)
    savedTimer.current = window.setTimeout(() => setSaved(true), 450)
  }, [])

  const edit = useCallback((changes: Partial<Memo>) => {
    if (!selected) return
    patch(selected.id, { ...changes, updated: '刚刚', updatedAt: Date.now() })
    markDirty()
  }, [selected, patch, markDirty])

  const addMemo = useCallback(() => {
    const id = `m-${Date.now()}`
    setMemos((current) => [{ id, title: '未命名备忘录', body: '', updated: '刚刚', updatedAt: Date.now() }, ...current])
    setSelectedId(id)
    setQuery('')
    setFilter('all')
    notify('已创建备忘录', '内容在本次会话中更新，重启前请导出留存')
    window.setTimeout(() => titleRef.current?.focus(), 40)
  }, [setMemos, notify])

  const togglePin = useCallback((memo: Memo) => {
    patch(memo.id, memo.pinned ? { pinned: false, pinnedAt: undefined } : { pinned: true, pinnedAt: Date.now() })
    notify(memo.pinned ? '已取消置顶' : '已置顶', memo.pinned ? undefined : '置顶的备忘录始终排在最前')
  }, [patch, notify])

  const copyText = useCallback(async (text: string, title: string, description?: string) => {
    if (!text.trim()) {
      notify('没有可复制的内容')
      return
    }
    try {
      if (backend) await backend.copyText(text)
      else await navigator.clipboard?.writeText(text)
      notify(title, description)
    } catch (error) { notify('复制失败', String(error)) }
  }, [backend, notify])

  // 在光标位置插入片段，便于插入代码块、待办项这类结构化内容。
  const insertSnippet = useCallback((snippet: string) => {
    if (!selected) return
    const field = editorRef.current
    const start = field?.selectionStart ?? selected.body.length
    const end = field?.selectionEnd ?? start
    const next = `${selected.body.slice(0, start)}${snippet}${selected.body.slice(end)}`
    edit({ body: next })
    window.setTimeout(() => {
      field?.focus()
      const cursor = start + snippet.length
      field?.setSelectionRange(cursor, cursor)
    }, 0)
  }, [selected, edit])

  const exportMarkdown = useCallback(async () => {
    if (!selected) return
    const content = `# ${selected.title.trim() || '未命名备忘录'}\n\n${selected.body}\n`
    if (!backend) {
      await copyText(content, '已复制 Markdown', '浏览器原型中以复制代替导出')
      return
    }
    try {
      const path = await backend.saveMemoMarkdown(selected.title, content)
      notify('已导出 Markdown', path)
    } catch (error) { notify('导出失败', String(error)) }
  }, [selected, backend, copyText, notify])

  const removeMemo = useCallback(() => {
    if (!selected) return
    const remaining = memos.filter((memo) => memo.id !== selected.id)
    setMemos(remaining)
    setSelectedId(ordered.find((memo) => memo.id !== selected.id)?.id ?? remaining[0]?.id ?? '')
    notify('备忘录已删除')
  }, [selected, memos, ordered, setMemos, notify])

  return {
    ordered, selected, saved, query, setQuery, filter, setFilter,
    selectMemo: setSelectedId, searchRef, titleRef, editorRef,
    edit, addMemo, togglePin, copyText, insertSnippet, exportMarkdown, removeMemo,
  }
}
