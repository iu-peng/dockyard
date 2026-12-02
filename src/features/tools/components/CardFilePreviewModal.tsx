import { useEffect, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { Button, Modal } from '../../../components/ui'
import { renderPdfPreviewPages } from '../pdfPreview'
import { describeOrientation, formatFileSize, type MergeQueueItem } from '../toolsModel'

export interface CardFilePreviewModalProps {
  item: MergeQueueItem | null
  onClose: () => void
}

interface SinglePageImage {
  pageNumber: number
  url: string
  revoke: boolean
}

/** 仅预览当前点击的单个卡片文件，不提供跨卡片切换操作。 */
export function CardFilePreviewModal({ item, onClose }: CardFilePreviewModalProps) {
  const [pages, setPages] = useState<SinglePageImage[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!item) {
      setPages([])
      setError(null)
      setLoading(false)
      return
    }

    let cancelled = false
    const createdUrls: string[] = []
    const controller = new AbortController()

    if (item.kind === 'image') {
      setPages([{ pageNumber: 1, url: item.previewUrl, revoke: false }])
      setLoading(false)
      setError(null)
    } else if (item.kind === 'ofd') {
      const ofdPages = item.pages.map((page, idx) => {
        const copy = new Uint8Array(page.bytes.byteLength)
        copy.set(page.bytes)
        const url = URL.createObjectURL(new Blob([copy], { type: 'image/png' }))
        createdUrls.push(url)
        return { pageNumber: idx + 1, url, revoke: true }
      })
      setPages(ofdPages)
      setLoading(false)
      setError(null)
    } else {
      setLoading(true)
      setError(null)
      setPages(item.previewUrl ? [{ pageNumber: 1, url: item.previewUrl, revoke: false }] : [])
      void renderPdfPreviewPages(item.bytes, 760, controller.signal)
        .then((rendered) => {
          if (cancelled) {
            rendered.forEach((p) => URL.revokeObjectURL(p.imageUrl))
            return
          }
          rendered.forEach((p) => createdUrls.push(p.imageUrl))
          setPages(rendered.map((p) => ({ pageNumber: p.pageNumber, url: p.imageUrl, revoke: true })))
        })
        .catch((err) => {
          if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) return
          setError(err instanceof Error ? err.message : String(err))
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }

    return () => {
      cancelled = true
      controller.abort()
      createdUrls.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [item])

  const subtitle = item
    ? item.kind === 'pdf'
      ? `PDF · ${item.pageCount} 页 · ${formatFileSize(item.size)}`
      : item.kind === 'ofd'
        ? `OFD · ${item.pageCount} 页 · ${describeOrientation(item.orientation)} · ${formatFileSize(item.size)}`
        : `图片 · ${item.width} × ${item.height} · ${describeOrientation(item.orientation)} · ${formatFileSize(item.size)}`
    : undefined

  return (
    <Modal
      open={item !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={item?.name ?? '文件预览'}
      description={subtitle}
      wide
    >
      <div className="dialog-body pdf-single-preview-body">
        {error ? (
          <div className="pdf-preview-empty is-error">
            <strong>预览失败</strong>
            <span>{error}</span>
          </div>
        ) : pages.length === 0 && loading ? (
          <div className="pdf-modal-loading">
            <LoaderCircle size={18} className="spin" />
            <span>正在渲染文件内容…</span>
          </div>
        ) : (
          <div className="pdf-single-preview-stream">
            {pages.map((page) => (
              <figure key={page.pageNumber} className="pdf-single-preview-page">
                <img src={page.url} alt={`${item?.name ?? ''} 第 ${page.pageNumber} 页`} />
                {pages.length > 1 && <figcaption>第 {page.pageNumber} / {pages.length} 页</figcaption>}
              </figure>
            ))}
          </div>
        )}
      </div>
      <div className="dialog-actions">
        <Button onClick={onClose}>关闭</Button>
      </div>
    </Modal>
  )
}
