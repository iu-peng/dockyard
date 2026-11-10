import { useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import * as Switch from '@radix-ui/react-switch'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { AppWindow, ChevronDown, Clipboard, Clock3, Copy, Eye, ExternalLink, File, FileText, Image, Link2, MoreHorizontal, Pause, Pin, PinOff, ShieldCheck, Trash2 } from 'lucide-react'
import type { ClipboardItem } from '../types'
import type { AppBackend } from '../backend'
import { clipImageSrc } from '../backend'
import ClipboardImagePreview, { canPreviewImage } from './ClipboardImagePreview'
import { Button, ConfirmDialog, EmptyState, IconButton, cn } from './ui'

function ClipboardIcon({ kind }: { kind: ClipboardItem['kind'] }) {
  if (kind === 'image') return <Image size={18} />
  if (kind === 'file') return <File size={18} />
  return <FileText size={18} />
}

export default function ClipboardView({ items, setItems, paused, setPaused, notify, backend }: {
  items: ClipboardItem[]
  setItems: Dispatch<SetStateAction<ClipboardItem[]>>
  paused: boolean
  setPaused: (paused: boolean) => void
  notify: (title: string, description?: string) => void
  backend?: AppBackend
}) {
  const [clearAllOpen, setClearAllOpen] = useState(false)
  const [previewItem, setPreviewItem] = useState<ClipboardItem | null>(null)
  const pinned = items.filter((item) => item.pinned)
  const recent = items.filter((item) => !item.pinned)

  const togglePin = async (item: ClipboardItem) => {
    if (!item.pinned && pinned.length >= 5) {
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

  const renderItem = (item: ClipboardItem) => {
    const image = item.kind === 'image' ? clipImageSrc(item) : null
    const previewable = canPreviewImage(item)
    return (
      <article className={cn('clipboard-item', `clipboard-${item.kind}`)} key={item.id}>
        {previewable && <button type="button" className="clipboard-preview-thumb" aria-label={`预览 ${item.content}`} title="预览图片" onClick={() => setPreviewItem(item)}>{image ? <img className="clipboard-thumbnail" src={image} alt="剪切板图片缩略图" /> : <span className="clipboard-kind-icon"><Image size={18} /></span>}<span className="clipboard-preview-badge"><Eye size={11} /></span></button>}
        <button className="clipboard-copy-area" onClick={() => void copyItem(item)} aria-label={`复制 ${item.content}`}>
          {!previewable && <span className="clipboard-kind-icon"><ClipboardIcon kind={item.kind} /></span>}
          <span className="clipboard-content"><strong>{item.content}</strong>{item.path && <span className="clipboard-path"><Link2 size={11} />{item.path}</span>}<span className="clipboard-meta"><span><AppWindow size={11} />{item.source}</span><span><Clock3 size={11} />{item.time}</span><span>{item.meta}</span></span></span>
        </button>
        <div className="clipboard-actions">
          {previewable && <IconButton label="预览图片" onClick={() => setPreviewItem(item)}><Eye size={15} /></IconButton>}
          {item.kind === 'file' && item.path && backend && <IconButton label="在 Finder 中显示" onClick={() => void backend.openFile(item.path!).catch((error) => notify('打开失败', String(error)))}><ExternalLink size={15} /></IconButton>}
          <IconButton label={item.pinned ? '取消固定' : '固定记录'} onClick={() => void togglePin(item)}>{item.pinned ? <PinOff size={15} /> : <Pin size={15} />}</IconButton>
          <IconButton label="复制" onClick={() => void copyItem(item)}><Copy size={15} /></IconButton>
        </div>
      </article>
    )
  }

  return (
    <section className="view clipboard-view">
      <header className="view-header">
        <div><span className="eyebrow">LOCAL CLIPBOARD</span><h1>剪切板</h1><p>刚刚复制的，随时再回到手边。</p></div>
        <div className="clipboard-header-controls">
          <div className={cn('record-control', paused && 'is-paused')}>{paused ? <Pause size={15} /> : <span className="record-dot" />}<span>{paused ? '已暂停' : '记录中'}</span><Switch.Root className="switch-root" checked={!paused} onCheckedChange={(checked) => setPaused(!checked)} aria-label="剪切板记录开关"><Switch.Thumb className="switch-thumb" /></Switch.Root></div>
          <DropdownMenu.Root><DropdownMenu.Trigger asChild><Button variant="danger-soft"><Trash2 size={15} />清空<ChevronDown size={12} /></Button></DropdownMenu.Trigger><DropdownMenu.Portal><DropdownMenu.Content className="dropdown-content" align="end">
            <DropdownMenu.Item onSelect={() => void clear('recent')}><Trash2 size={15} />清空最近记录</DropdownMenu.Item>
            <DropdownMenu.Item className="danger-item" onSelect={() => setClearAllOpen(true)}><Trash2 size={15} />清空全部（含固定）</DropdownMenu.Item>
          </DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>
        </div>
      </header>
      <div className="clipboard-policy"><ShieldCheck size={15} /><span>仅保存在此 Mac</span><i />最多 5 条固定 + 10 条最近记录<i />图片与二进制内容不超过 2 MiB</div>
      {backend && !paused && <div className="clipboard-live-note"><span className="record-dot" />正在监听系统剪切板变化，复制文本、图片或文件后会自动出现在这里</div>}
      {paused && <div className="paused-banner"><Pause size={16} /><div><strong>剪切板采集已暂停</strong><span>新复制的内容不会被记录，已有内容仍可查看和复制。</span></div><Button size="sm" onClick={() => setPaused(false)}>恢复记录</Button></div>}
      <div className="clipboard-scroll">
        <div className="clipboard-section-heading"><div><Pin size={14} /><h2>已固定</h2><span>{pinned.length}/5</span></div><p>常用内容，不被最近记录挤掉</p></div>
        <div className="clipboard-list pinned-list">{pinned.length ? pinned.map(renderItem) : <div className="small-empty">在任意记录上点击固定图标，让它留在这里。</div>}</div>
        <div className="clipboard-section-heading recent-heading"><div><Clock3 size={14} /><h2>最近记录</h2><span>{recent.length}/10</span></div><p>重复内容只保留最新的一次</p></div>
        <div className="clipboard-list">{recent.length ? recent.map(renderItem) : <EmptyState icon={<Clipboard size={24} />} title="还没有最近记录" description={paused ? '恢复记录后，新复制的内容会显示在这里。' : '复制文本、图片或文件链接后会显示在这里。'} />}</div>
        <div className="clipboard-footer-note"><MoreHorizontal size={14} /><span>文件记录仅保存本机路径，清空历史不会删除原文件。</span></div>
      </div>
      <ClipboardImagePreview item={previewItem} backend={backend} onClose={() => setPreviewItem(null)} notify={notify} />
      <ConfirmDialog open={clearAllOpen} onOpenChange={setClearAllOpen} title="清空全部剪切板记录？" description="将删除所有固定和最近记录，以及应用生成的图片缓存。文件链接指向的原始文件不会受到影响。" confirmLabel="清空全部记录" onConfirm={() => void clear('all')} />
    </section>
  )
}
