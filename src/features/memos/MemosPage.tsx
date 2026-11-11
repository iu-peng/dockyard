import { useEffect, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { Plus } from 'lucide-react'
import { Button, ConfirmDialog } from '../../components/ui'
import type { AppBackend } from '../../lib/backend'
import type { Memo, Notify } from '../../types'
import { MemoEditor } from './components/MemoEditor'
import { MemoList } from './components/MemoList'
import { memoFullText, timeStamp, useMemos } from './hooks/useMemos'

export interface MemosPageProps {
  memos: Memo[]
  setMemos: Dispatch<SetStateAction<Memo[]>>
  notify: Notify
  backend?: AppBackend
}

/** 备忘录页：左侧列表 + 右侧编辑区。 */
export default function MemosPage({ memos, setMemos, notify, backend }: MemosPageProps) {
  const [deleteOpen, setDeleteOpen] = useState(false)
  const {
    ordered, selected, saved, query, setQuery, filter, setFilter, selectMemo,
    searchRef, titleRef, editorRef, edit, addMemo, togglePin, copyText, insertSnippet, exportMarkdown, removeMemo,
  } = useMemos(memos, setMemos, notify, backend)
  const pinnedCount = memos.filter((memo) => memo.pinned).length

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
        if (memo) { event.preventDefault(); selectMemo(memo.id) }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [query, selected, ordered, addMemo, togglePin, copyText, insertSnippet, searchRef, selectMemo, setQuery])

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
        <MemoList
          memos={ordered}
          totalCount={memos.length}
          selectedId={selected?.id ?? ''}
          query={query}
          filter={filter}
          searchRef={searchRef}
          onQueryChange={setQuery}
          onFilterChange={setFilter}
          onSelect={selectMemo}
          onTogglePin={togglePin}
        />
        <MemoEditor
          memo={selected}
          saved={saved}
          titleRef={titleRef}
          editorRef={editorRef}
          onEdit={edit}
          onTogglePin={togglePin}
          onCopyText={copyText}
          onInsertSnippet={insertSnippet}
          onExportMarkdown={exportMarkdown}
          onOpenDataDir={() => {
            if (backend) void backend.openDataDir().catch((error) => notify('打开失败', String(error)))
          }}
          onCreate={addMemo}
          onRequestDelete={() => setDeleteOpen(true)}
        />
      </div>
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="删除这条备忘录？"
        description="此操作会删除本地备忘录内容，正式版本中可纳入数据备份恢复。"
        confirmLabel="删除备忘录"
        onConfirm={removeMemo}
      />
    </section>
  )
}
