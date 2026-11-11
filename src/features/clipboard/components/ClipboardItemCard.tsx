import { AppWindow, Clock3, Copy, ExternalLink, Eye, File, FileText, Image, Link2, Pin, PinOff } from 'lucide-react'
import { cn } from '../../../lib/cn'
import { clipImageSrc } from '../../../lib/backend'
import type { ClipboardItem, ClipboardKind } from '../../../types'
import { IconButton } from '../../../components/ui'

/** 按条目类型给出对应的文件图标。 */
function ClipboardIcon({ kind }: { kind: ClipboardKind }) {
  if (kind === 'image') return <Image size={18} />
  if (kind === 'file') return <File size={18} />
  return <FileText size={18} />
}

export interface ClipboardItemCardProps {
  item: ClipboardItem
  /** 可预览的条目显示缩略图，其余类型显示文件图标。 */
  previewable: boolean
  /** 浏览器原型无法打开 Finder，此时隐藏该按钮。 */
  canOpenInFinder: boolean
  onCopy: (item: ClipboardItem) => void
  onPreview: (item: ClipboardItem) => void
  onOpenInFinder: (item: ClipboardItem) => void
  onTogglePin: (item: ClipboardItem) => void
}

/** 剪切板条目卡片：内容摘要 + 来源/时间等元信息 + 操作按钮。 */
export function ClipboardItemCard({
  item, previewable, canOpenInFinder, onCopy, onPreview, onOpenInFinder, onTogglePin,
}: ClipboardItemCardProps) {
  const image = item.kind === 'image' ? clipImageSrc(item) : null
  return (
    <article className={cn('clipboard-item', `clipboard-${item.kind}`)}>
      {previewable && (
        <button type="button" className="clipboard-preview-thumb" aria-label={`预览 ${item.content}`} title="预览图片" onClick={() => onPreview(item)}>
          {image ? <img className="clipboard-thumbnail" src={image} alt="剪切板图片缩略图" /> : <span className="clipboard-kind-icon"><Image size={18} /></span>}
          <span className="clipboard-preview-badge"><Eye size={11} /></span>
        </button>
      )}
      <button className="clipboard-copy-area" onClick={() => onCopy(item)} aria-label={`复制 ${item.content}`}>
        {!previewable && <span className="clipboard-kind-icon"><ClipboardIcon kind={item.kind} /></span>}
        <span className="clipboard-content">
          <strong>{item.content}</strong>
          {item.path && <span className="clipboard-path"><Link2 size={11} />{item.path}</span>}
          <span className="clipboard-meta">
            <span><AppWindow size={11} />{item.source}</span>
            <span><Clock3 size={11} />{item.time}</span>
            <span>{item.meta}</span>
          </span>
        </span>
      </button>
      <div className="clipboard-actions">
        {previewable && <IconButton label="预览图片" onClick={() => onPreview(item)}><Eye size={15} /></IconButton>}
        {item.kind === 'file' && item.path && canOpenInFinder && <IconButton label="在 Finder 中显示" onClick={() => onOpenInFinder(item)}><ExternalLink size={15} /></IconButton>}
        <IconButton label={item.pinned ? '取消固定' : '固定记录'} onClick={() => onTogglePin(item)}>{item.pinned ? <PinOff size={15} /> : <Pin size={15} />}</IconButton>
        <IconButton label="复制" onClick={() => onCopy(item)}><Copy size={15} /></IconButton>
      </div>
    </article>
  )
}
