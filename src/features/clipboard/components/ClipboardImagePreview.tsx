import { useEffect, useState } from 'react'
import { ExternalLink, Image, LoaderCircle } from 'lucide-react'
import type { ClipboardItem } from '../../../types'
import type { AppBackend } from '../../../lib/backend'
import { clipImageSrc } from '../../../lib/backend'
import { Button, Modal } from '../../../components/ui'

const mimeTypes: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jpe: 'image/jpeg', jfif: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon', svg: 'image/svg+xml',
  avif: 'image/avif', heic: 'image/heic', heif: 'image/heif', tif: 'image/tiff', tiff: 'image/tiff',
}
function extension(item: ClipboardItem) {
  return (item.kind === 'image' ? item.imagePath ?? 'image.png' : item.path ?? '').split('.').pop()?.toLowerCase() ?? ''
}
export function canPreviewImage(item: ClipboardItem): boolean {
  return item.kind === 'image' || (item.kind === 'file' && Boolean(mimeTypes[extension(item)]))
}

function toBytes(data: ArrayBuffer | Uint8Array | number[]): Uint8Array {
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (data instanceof Uint8Array) return data
  if (Array.isArray(data)) return new Uint8Array(data)
  return new Uint8Array()
}

export default function ClipboardImagePreview({ item, backend, onClose, notify }: {
  item: ClipboardItem | null
  backend?: AppBackend
  onClose: () => void
  notify: (title: string, description?: string) => void
}) {
  const [source, setSource] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!item) { setSource(''); setError(''); setLoading(false); return }
    let active = true
    let objectUrl: string | undefined
    setError('')
    // 缓存图片直接走与缩略图一致的资源协议；文件链接才读取原文件字节。
    const cached = item.kind === 'image' ? clipImageSrc(item) : null
    if (cached) {
      setSource(cached)
      setLoading(true)
      return () => { active = false }
    }
    setSource('')
    setLoading(true)
    if (!backend) {
      setSource('/clipboard-preview.svg')
      setLoading(false)
      return
    }
    void backend.getClipboardPreview(item.id).then((data) => {
      if (!active) return
      const bytes = toBytes(data)
      if (!bytes.length) throw new Error('读取到的图片内容为空')
      objectUrl = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: mimeTypes[extension(item)] ?? 'image/png' }))
      setSource(objectUrl)
    }).catch((reason) => { if (active) { setError(String(reason)); setLoading(false) } })
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [item, backend])

  const systemPreview = async () => {
    if (!item || !backend) return
    try { await backend.openClipboardPreview(item.id) }
    catch (reason) { notify('无法打开系统预览', String(reason)) }
  }

  return <Modal open={Boolean(item)} onOpenChange={(open) => { if (!open) onClose() }} title="图片预览" description={item?.content} wide>
    <div className="dialog-body image-preview-body">
      <div className="image-preview-stage" aria-busy={loading}>
        {loading && !source && <span className="image-preview-status"><LoaderCircle size={20} className="spin" />正在读取图片…</span>}
        {source && !error && <img src={source} alt={item?.content ?? '剪切板图片'} onLoad={() => setLoading(false)} onError={() => { setLoading(false); setError('窗口内无法显示此图片，可使用系统预览打开。') }} />}
        {error && <div className="image-preview-error" role="status"><Image size={28} /><p>{error}</p></div>}
      </div>
      <p className="field-help">{item?.kind === 'file' ? '只读取原文件进行预览；移动或删除原文件后可能无法打开。' : '预览使用本地剪切板图片缓存。'}</p>
    </div>
    <div className="dialog-actions">{backend && <Button onClick={() => void systemPreview()}><ExternalLink size={13} />系统预览</Button>}<Button onClick={onClose}>关闭预览</Button></div>
  </Modal>
}
