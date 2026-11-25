import { useMemo, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import * as Switch from '@radix-ui/react-switch'
import * as Tabs from '@radix-ui/react-tabs'
import { ChevronDown, Clipboard, Clock3, MoreHorizontal, Pause, Pin, Search, ShieldCheck, Trash2, X } from 'lucide-react'
import { Button, ConfirmDialog, EmptyState } from '../../components/ui'
import type { AppBackend } from '../../lib/backend'
import type { ClipboardItem, ClipboardKind, Notify } from '../../types'
import ClipboardImagePreview, { canPreviewImage } from './components/ClipboardImagePreview'
import { ClipboardItemCard } from './components/ClipboardItemCard'
import { useClipboardActions } from './hooks/useClipboardActions'

const kindFilters: { id: 'all' | ClipboardKind; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'text', label: '文本' },
  { id: 'image', label: '图片' },
  { id: 'file', label: '文件' },
]

export interface ClipboardPageProps {
  items: ClipboardItem[]
  setItems: Dispatch<SetStateAction<ClipboardItem[]>>
  paused: boolean
  setPaused: (paused: boolean) => void
  notify: Notify
  backend?: AppBackend
}

/** 剪切板页：搜索与类型筛选、固定记录与最近记录，可预览图片与写入系统剪切板。 */
export default function ClipboardPage({ items, setItems, paused, setPaused, notify, backend }: ClipboardPageProps) {
  const [previewItem, setPreviewItem] = useState<ClipboardItem | null>(null)
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<'all' | ClipboardKind>('all')

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return items.filter((item) => {
      if (kind !== 'all' && item.kind !== kind) return false
      if (!keyword) return true
      return `${item.content} ${item.path ?? ''} ${item.source} ${item.meta}`.toLowerCase().includes(keyword)
    })
  }, [items, query, kind])

  const pinned = filtered.filter((item) => item.pinned)
  const recent = filtered.filter((item) => !item.pinned)
  const totalPinned = items.filter((item) => item.pinned).length
  const totalRecent = items.filter((item) => !item.pinned).length
  const { clearAllOpen, setClearAllOpen, togglePin, copyItem, clear, openInFinder } = useClipboardActions(items, setItems, notify, backend)

  const renderItem = (item: ClipboardItem) => (
    <ClipboardItemCard
      key={item.id}
      item={item}
      previewable={canPreviewImage(item)}
      canOpenInFinder={Boolean(backend)}
      onCopy={(entry) => void copyItem(entry)}
      onPreview={setPreviewItem}
      onOpenInFinder={(entry) => void openInFinder(entry)}
      onTogglePin={(entry) => void togglePin(entry)}
    />
  )

  return (
    <section className="view clipboard-view">
      <header className="view-header">
        <div><span className="eyebrow">LOCAL CLIPBOARD</span><h1>剪切板</h1><p>刚刚复制的，随时再回到手边。</p></div>
        <div className="clipboard-header-controls">
          <div className={`record-control${paused ? ' is-paused' : ''}`}>
            {paused ? <Pause size={14} /> : <span className="record-dot" />}
            <span>{paused ? '已暂停' : '记录中'}</span>
            <Switch.Root className="switch-root" checked={!paused} onCheckedChange={(checked) => setPaused(!checked)} aria-label="剪切板记录开关">
              <Switch.Thumb className="switch-thumb" />
            </Switch.Root>
          </div>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild><Button variant="danger-soft"><Trash2 size={14} />清空<ChevronDown size={12} /></Button></DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className="dropdown-content" align="end">
                <DropdownMenu.Item onSelect={() => void clear('recent')}><Trash2 size={14} />清空最近记录</DropdownMenu.Item>
                <DropdownMenu.Item className="danger-item" onSelect={() => setClearAllOpen(true)}><Trash2 size={14} />清空全部（含固定）</DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </header>
      <div className="clipboard-toolbar">
        <div className="search-field">
          <Search size={14} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索剪切板内容、来源应用或路径…" aria-label="搜索剪切板" />
          {query && <button onClick={() => setQuery('')} aria-label="清除搜索"><X size={13} /></button>}
        </div>
        <Tabs.Root value={kind} onValueChange={(value) => setKind(value as 'all' | ClipboardKind)}>
          <Tabs.List className="filter-tabs" aria-label="按类型筛选剪切板">
            {kindFilters.map((item) => (
              <Tabs.Trigger key={item.id} value={item.id}>{item.label}</Tabs.Trigger>
            ))}
          </Tabs.List>
        </Tabs.Root>
      </div>
      <div className="clipboard-policy">
        <ShieldCheck size={14} />
        <span>{backend && !paused ? '正在监听系统剪切板' : '仅保存在此 Mac'}</span>
        <i />最多 5 条固定 + 10 条最近<i />单张图片上限 2 MiB
      </div>
      {paused && (
        <div className="paused-banner">
          <Pause size={15} />
          <div><strong>剪切板采集已暂停</strong><span>新复制的内容不会被记录，已有内容仍可查看和复制。</span></div>
          <Button size="sm" onClick={() => setPaused(false)}>恢复记录</Button>
        </div>
      )}
      <div className="clipboard-scroll">
        {pinned.length > 0 && (
          <>
            <div className="clipboard-section-heading">
              <div><Pin size={13} /><h2>已固定</h2><span>{totalPinned}/5</span></div>
              <p>常用内容，不被最近记录挤掉</p>
            </div>
            <div className="clipboard-list pinned-list">
              {pinned.map(renderItem)}
            </div>
          </>
        )}
        <div className="clipboard-section-heading recent-heading">
          <div><Clock3 size={13} /><h2>最近记录</h2><span>{totalRecent}/10</span></div>
          <p>重复内容只保留最新的一次</p>
        </div>
        <div className="clipboard-list">
          {recent.length ? recent.map(renderItem) : (
            <EmptyState
              icon={<Clipboard size={22} />}
              title={query || kind !== 'all' ? '没有匹配的剪切板记录' : '还没有最近记录'}
              description={query || kind !== 'all' ? '试试其他关键词或切换类型筛选。' : paused ? '恢复记录后，新复制的内容会显示在这里。' : '复制文本、图片或文件链接后会显示在这里。'}
            />
          )}
        </div>
        <div className="clipboard-footer-note"><MoreHorizontal size={14} /><span>文件记录仅保存本机路径，清空历史不会删除原文件。</span></div>
      </div>
      <ClipboardImagePreview item={previewItem} backend={backend} onClose={() => setPreviewItem(null)} notify={notify} />
      <ConfirmDialog
        open={clearAllOpen}
        onOpenChange={setClearAllOpen}
        title="清空全部剪切板记录？"
        description="将删除所有固定和最近记录，以及应用生成的图片缓存。文件链接指向的原始文件不会受到影响。"
        confirmLabel="清空全部记录"
        onConfirm={() => void clear('all')}
      />
    </section>
  )
}
