import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, CheckSquare, Clock3, Code2, Copy, FileDown, FolderOpen, Hash, MoreHorizontal, NotebookPen, Pin, Plus, Search, Trash2, X } from 'lucide-react'
import type { Memo } from '../types'
import type { AppBackend } from '../backend'
import { Button, ConfirmDialog, EmptyState, IconButton, cn } from './ui'

function timeStamp(date = new Date()) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function memoSnippet(memo: Memo) {
  return memo.body.split('\n').map((line) => line.trim()).find(Boolean) ?? '暂无内容'
}

function memoFullText(memo: Memo) {
  return [memo.title.trim(), memo.body].filter(Boolean).join('\n')
}

export default function MemosView({ memos, setMemos, notify, backend }: {
  memos: Memo[]
  setMemos: Dispatch<SetStateAction<Memo[]>>
  notify: (title: string, description?: string) => void
  backend?: AppBackend
}) {
  const [selectedId, setSelectedId] = useState(memos[0]?.id ?? '')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'pinned'>('all')
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [saved, setSaved] = useState(true)
  const searchRef = useRef<HTMLInputElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const editorRef = useRef<HTMLTextAreaElement>(null)

  const pinnedCount = memos.filter((memo) => memo.pinned).length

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
    window.setTimeout(() => setSaved(true), 450)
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
    notify('已创建备忘录', '标题与正文都会自动保存')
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

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && query && !document.querySelector('[role="dialog"]')) {
        setQuery('')
        return
      }
      if (!event.metaKey && !event.ctrlKey) return
      const key = event.key.toLowerCase()
      if (key === 'n') { event.preventDefault(); addMemo() }
      else if (key === 'p' && selected) { event.preventDefault(); togglePin(selected) }
      else if (key === 'f') { event.preventDefault(); searchRef.current?.focus(); searchRef.current?.select() }
      else if (key === 'c' && event.shiftKey && selected) { event.preventDefault(); void copyText(memoFullText(selected), '已复制全文') }
      else if (key === 't' && event.shiftKey && selected) { event.preventDefault(); insertSnippet(`[${timeStamp()}]`) }
      else if (key === 'backspace' && selected) { event.preventDefault(); setDeleteOpen(true) }
      else if (/^[1-9]$/.test(key)) {
        const memo = ordered[Number(key) - 1]
        if (memo) { event.preventDefault(); setSelectedId(memo.id) }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [query, selected, ordered, addMemo, togglePin, copyText, insertSnippet])

  return (
    <section className="view memos-view">
      <header className="view-header">
        <div><span className="eyebrow">PLAIN & LOCAL</span><h1>备忘录</h1><p>不必排版，先把想法留下来。</p></div>
        <div className="memo-header-actions">
          <span className="memo-count">{memos.length} 条<i />置顶 {pinnedCount}</span>
          <Button variant="primary" onClick={addMemo}><Plus size={15} />新建备忘录<kbd>⌘N</kbd></Button>
        </div>
      </header>
      <div className="memo-workspace">
        <aside className="memo-list-panel">
          <div className="memo-list-tools">
            <div className="search-field"><Search size={13} /><input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索备忘录…" aria-label="搜索备忘录" />{query && <button onClick={() => setQuery('')} aria-label="清除搜索"><X size={12} /></button>}</div>
            <div className="memo-filters">
              <button className={cn(filter === 'all' && 'active')} onClick={() => setFilter('all')}>全部</button>
              <button className={cn(filter === 'pinned' && 'active')} onClick={() => setFilter('pinned')}><Pin size={10} />置顶</button>
            </div>
          </div>
          <div className="memo-list">
            {ordered.map((memo) => (
              <div className={cn('memo-row', selected?.id === memo.id && 'active')} key={memo.id}>
                <button className="memo-list-item" onClick={() => setSelectedId(memo.id)}>
                  <span className="memo-item-title"><span className="memo-item-name">{memo.title || '未命名备忘录'}</span></span>
                  <span className="memo-item-sub"><span className="memo-item-snippet">{memoSnippet(memo)}</span><time>{memo.updated}</time></span>
                </button>
                <button className={cn('memo-row-pin', memo.pinned && 'is-pinned')} aria-label={memo.pinned ? `取消置顶 ${memo.title}` : `置顶 ${memo.title}`} title={memo.pinned ? '取消置顶' : '置顶'} onClick={() => togglePin(memo)}><Pin size={11} /></button>
              </div>
            ))}
            {!ordered.length && <div className="small-empty">{query ? '没有匹配的备忘录' : filter === 'pinned' ? '还没有置顶的备忘录' : '还没有备忘录'}</div>}
          </div>
          <div className="memo-list-footer"><span>{memos.length} 条本地备忘录</span><span className="memo-footer-keys"><kbd>⌘N</kbd>新建<kbd>⌘P</kbd>置顶<kbd>⌘F</kbd>搜索</span></div>
        </aside>
        <div className="memo-editor-panel">
          {selected ? <>
            <div className="memo-editor-toolbar">
              <input className="memo-title-input" ref={titleRef} value={selected.title} onChange={(event) => edit({ title: event.target.value })} onKeyDown={(event) => { if (event.key === 'Tab') { event.preventDefault(); editorRef.current?.focus() } }} placeholder="未命名备忘录" aria-label="备忘录标题" spellCheck={false} />
              <div className="memo-toolbar-actions">
                <IconButton label={selected.pinned ? '取消置顶' : '置顶'} className={cn(selected.pinned && 'is-pinned')} onClick={() => togglePin(selected)}><Pin size={15} /></IconButton>
                <IconButton label="复制全文" onClick={() => void copyText(memoFullText(selected), '已复制全文', `${memoFullText(selected).length} 个字符已写回系统剪切板`)}><Copy size={15} /></IconButton>
                <IconButton label="插入时间戳" onClick={() => insertSnippet(`[${timeStamp()}]`)}><Clock3 size={15} /></IconButton>
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger asChild><IconButton label="更多操作"><MoreHorizontal size={15} /></IconButton></DropdownMenu.Trigger>
                  <DropdownMenu.Portal><DropdownMenu.Content className="dropdown-content" align="end">
                    <DropdownMenu.Item onSelect={() => void copyText(selected.title, '已复制标题')}><Hash size={14} />复制标题</DropdownMenu.Item>
                    <DropdownMenu.Item onSelect={() => void copyText(memoFullText(selected), '已复制全文')}><Copy size={14} />复制全文</DropdownMenu.Item>
                    <DropdownMenu.Separator />
                    <DropdownMenu.Item onSelect={() => insertSnippet('```\n\n```')}><Code2 size={14} />插入代码块</DropdownMenu.Item>
                    <DropdownMenu.Item onSelect={() => insertSnippet('- [ ] ')}><CheckSquare size={14} />插入待办项</DropdownMenu.Item>
                    <DropdownMenu.Item onSelect={() => insertSnippet(`[${timeStamp()}]`)}><Clock3 size={14} />插入时间戳</DropdownMenu.Item>
                    <DropdownMenu.Separator />
                    <DropdownMenu.Item onSelect={() => void exportMarkdown()}><FileDown size={14} />导出为 Markdown</DropdownMenu.Item>
                    {backend && <DropdownMenu.Item onSelect={() => void backend.openDataDir().catch((error) => notify('打开失败', String(error)))}><FolderOpen size={14} />打开备忘录目录</DropdownMenu.Item>}
                    <DropdownMenu.Separator />
                    <DropdownMenu.Item className="danger-item" onSelect={() => setDeleteOpen(true)}><Trash2 size={14} />删除备忘录</DropdownMenu.Item>
                  </DropdownMenu.Content></DropdownMenu.Portal>
                </DropdownMenu.Root>
              </div>
            </div>
            <textarea className="memo-editor" ref={editorRef} value={selected.body} onChange={(event) => edit({ body: event.target.value })} placeholder="开始输入…" aria-label="备忘录正文" spellCheck={false} />
            <footer className="memo-editor-footer">
              <span className={cn('save-state', !saved && 'saving')}>{saved ? <Check size={11} /> : <span className="mini-loader" />}{saved ? '已自动保存' : '保存中'}</span>
              <span>{selected.body.length} 字符</span>
              <span>{selected.body ? selected.body.split('\n').length : 0} 行</span>
              <span className="memo-footer-hint"><kbd>⌘⇧C</kbd>复制全文<kbd>⌘⇧T</kbd>时间戳</span>
            </footer>
          </> : <EmptyState icon={<NotebookPen size={26} />} title="写点什么" description="创建一条备忘录，记录命令、想法或调试信息。" action={<Button variant="primary" onClick={addMemo}><Plus size={15} />新建备忘录</Button>} />}
        </div>
      </div>
      <ConfirmDialog open={deleteOpen} onOpenChange={setDeleteOpen} title="删除这条备忘录？" description="此操作会删除本地备忘录内容，正式版本中可纳入数据备份恢复。" confirmLabel="删除备忘录" onConfirm={removeMemo} />
    </section>
  )
}
