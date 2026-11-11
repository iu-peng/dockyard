import { Pin, Search, X } from 'lucide-react'
import { cn } from '../../../lib/cn'
import type { Memo } from '../../../types'
import type { MemoFilter } from '../hooks/useMemos'
import { memoSnippet } from '../hooks/useMemos'

export interface MemoListProps {
  memos: Memo[]
  /** 全部备忘录数量，用于底部统计。 */
  totalCount: number
  selectedId: string
  query: string
  filter: MemoFilter
  searchRef: React.RefObject<HTMLInputElement | null>
  onQueryChange: (query: string) => void
  onFilterChange: (filter: MemoFilter) => void
  onSelect: (id: string) => void
  onTogglePin: (memo: Memo) => void
}

/** 备忘录列表：搜索、筛选与条目列表。 */
export function MemoList({
  memos, totalCount, selectedId, query, filter, searchRef, onQueryChange, onFilterChange, onSelect, onTogglePin,
}: MemoListProps) {
  return (
    <aside className="memo-list-panel">
      <div className="memo-list-tools">
        <div className="search-field">
          <Search size={13} />
          <input ref={searchRef} value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder="搜索备忘录…" aria-label="搜索备忘录" />
          {query && <button onClick={() => onQueryChange('')} aria-label="清除搜索"><X size={12} /></button>}
        </div>
        <div className="memo-filters">
          <button className={cn(filter === 'all' && 'active')} onClick={() => onFilterChange('all')}>全部</button>
          <button className={cn(filter === 'pinned' && 'active')} onClick={() => onFilterChange('pinned')}><Pin size={10} />置顶</button>
        </div>
      </div>
      <div className="memo-list">
        {memos.map((memo) => (
          <div className={cn('memo-row', selectedId === memo.id && 'active')} key={memo.id}>
            <button className="memo-list-item" onClick={() => onSelect(memo.id)}>
              <span className="memo-item-title"><span className="memo-item-name">{memo.title || '未命名备忘录'}</span></span>
              <span className="memo-item-sub">
                <span className="memo-item-snippet">{memoSnippet(memo)}</span>
                <time>{memo.updated}</time>
              </span>
            </button>
            <button
              className={cn('memo-row-pin', memo.pinned && 'is-pinned')}
              aria-label={memo.pinned ? `取消置顶 ${memo.title}` : `置顶 ${memo.title}`}
              title={memo.pinned ? '取消置顶' : '置顶'}
              onClick={() => onTogglePin(memo)}
            >
              <Pin size={11} />
            </button>
          </div>
        ))}
        {!memos.length && (
          <div className="small-empty">
            {query ? '没有匹配的备忘录' : filter === 'pinned' ? '还没有置顶的备忘录' : '还没有备忘录'}
          </div>
        )}
      </div>
      <div className="memo-list-footer">
        <span>{totalCount} 条本地备忘录</span>
        <span className="memo-footer-keys"><kbd>⌘N</kbd>新建<kbd>⌘P</kbd>置顶<kbd>⌘F</kbd>搜索</span>
      </div>
    </aside>
  )
}
