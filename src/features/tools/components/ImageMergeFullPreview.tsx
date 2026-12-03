import { useEffect, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { MergeToolError } from './MergeToolFrame'
import { useImagePreviewZoom } from '../hooks/useImagePreviewZoom'
import type { ImageMergeLayout } from '../imageMergeLayout'

interface ImageMergeFullPreviewProps {
  layout: ImageMergeLayout
  onClose: () => void
  renderImage: (signal: AbortSignal) => Promise<Blob>
}

export function ImageMergeFullPreview({ layout, renderImage, onClose }: ImageMergeFullPreviewProps) {
  const [result, setResult] = useState<{ url: string } | { error: string }>()
  const url = result && 'url' in result ? result.url : undefined
  const { viewportRef, imageRef, scale, zoom, changeZoom } = useImagePreviewZoom(layout.width, layout.height, Boolean(url))

  useEffect(() => {
    const controller = new AbortController()
    let previewUrl: string | undefined
    void renderImage(controller.signal).then((blob) => {
      if (controller.signal.aborted) return
      previewUrl = URL.createObjectURL(blob)
      setResult({ url: previewUrl })
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setResult({ error: `无法生成整图预览：${String(error)}` })
    })

    return () => {
      controller.abort()
      if (previewUrl) URL.revokeObjectURL(previewUrl)
    }
  }, [renderImage])

  return (
    <Modal
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title="整图预览"
      description={`${layout.width} × ${layout.height} px`}
      className="image-merge-preview-dialog"
      initialFocusRef={viewportRef}
      headerActions={(
        <div className="image-merge-zoom" role="group" aria-label="预览缩放">
          <output aria-label="当前缩放比例">{Math.round(scale * 100)}%</output>
          <Button size="sm" variant={zoom === null ? 'secondary' : 'ghost'} aria-pressed={zoom === null} disabled={!url} onClick={() => changeZoom(null)}>
            适合窗口
          </Button>
          <Button size="sm" variant={zoom === 1 ? 'secondary' : 'ghost'} aria-pressed={zoom === 1} disabled={!url} onClick={() => changeZoom(1)}>
            100% 原尺寸
          </Button>
        </div>
      )}
    >
      <div
        ref={viewportRef}
        className="image-merge-full-frame"
        role="region"
        aria-label="整图预览，可缩放和滚动"
        tabIndex={0}
      >
        <div className="image-merge-full-content">
          {url ? (
            <img
              ref={imageRef}
              src={url}
              width={layout.width}
              height={layout.height}
              style={{ width: layout.width * scale, height: layout.height * scale }}
              alt="合并图片导出预览"
              draggable={false}
            />
          ) : result && 'error' in result ? (
            <MergeToolError message={result.error} />
          ) : (
            <span className="image-merge-note image-merge-render-status" role="status">
              <LoaderCircle size={16} className="spin" />
              正在生成高清预览…
            </span>
          )}
        </div>
      </div>
    </Modal>
  )
}
