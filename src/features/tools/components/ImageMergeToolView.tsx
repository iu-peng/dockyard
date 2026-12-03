import { memo, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Download, LoaderCircle, Maximize2, Minus, Plus, X } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { IconButton } from '../../../components/ui/IconButton'
import { useImageMerge } from '../hooks/useImageMerge'
import { ImageMergeFullPreview } from './ImageMergeFullPreview'
import { MergeToolError, MergeToolFrame, MergeToolImport } from './MergeToolFrame'
import { createImageMergeRenderer, IMAGE_MERGE_ACCEPT } from '../imageMerge'
import {
  getImageMergeLayout, IMAGE_MERGE_FIELDS, IMAGE_MERGE_MAX_ITEMS,
  type ImageMergeItem, type ImageMergeLayout,
} from '../imageMergeLayout'
import type { ToolViewProps } from '../registry'

export function ImageMergeToolView({ backend, notify, onBack }: ToolViewProps) {
  const { items, busy, error, addFiles, moveItem, removeItem, exportImage } = useImageMerge(backend, notify)
  const isEmpty = items.length === 0
  const [settings, setSettings] = useState({ columns: '2', gap: '12', padding: '12', longestSide: '512' })
  const [manualRows, setManualRows] = useState<string>()
  const [previewOpen, setPreviewOpen] = useState(false)
  const autoColumns = Math.max(1, Number(settings.columns) || 2)
  const autoRows = items.length ? Math.min(10, Math.ceil(items.length / autoColumns)) : 2
  const rows = manualRows ?? String(autoRows)
  const values = { ...settings, rows }
  const result = useMemo(() => getImageMergeLayout({ ...settings, rows }, items), [settings, rows, items])
  const layout = 'layout' in result ? result.layout : null
  const capacity = layout?.capacity ?? 0
  const remaining = items.length - capacity
  const renderImage = useMemo(() => layout && remaining <= 0 ? createImageMergeRenderer(layout) : null, [layout, remaining])
  const layoutError = 'error' in result ? result.error : remaining > 0
    ? `还有 ${remaining} 张图片未排入，请增加行数或列数。`
    : ''

  function handleLayoutChange(key: keyof typeof values, value: string) {
    if (key === 'rows') setManualRows(value)
    else setSettings((previous) => ({ ...previous, [key]: value }))
  }

  return (
    <>
      <MergeToolFrame
        title="图片合并"
        onBack={onBack}
        backDisabled={busy === 'exporting'}
        empty={isEmpty}
        onDropFiles={addFiles}
        onDropPaths={backend ? addFiles : undefined}
        dropDisabled={Boolean(busy) || previewOpen || items.length >= IMAGE_MERGE_MAX_ITEMS}
        actions={(
          <>
            <Button variant="primary" aria-label="放大预览整图" disabled={Boolean(busy) || isEmpty || !renderImage} onClick={() => setPreviewOpen(true)}>
              <Maximize2 size={14} />
              放大预览
            </Button>
            <Button
              variant="run"
              disabled={Boolean(busy) || isEmpty || !renderImage}
              onClick={() => { if (renderImage) void exportImage(renderImage) }}
            >
              {busy === 'exporting' ? <LoaderCircle className="spin" size={14} /> : <Download size={14} />}
              {busy === 'exporting' ? '正在导出…' : '导出 PNG'}
            </Button>
          </>
        )}
      >
        <MergeToolImport
          empty={isEmpty}
          title={isEmpty ? '拖放图片到这里，开始合并' : '继续拖放或添加图片'}
          description="支持 PNG、JPEG、WebP、BMP、AVIF，每张最多 25 MiB"
          accept={IMAGE_MERGE_ACCEPT}
          inputLabel="选择要合并的图片"
          buttonLabel="导入图片"
          loading={busy === 'importing'}
          disabled={busy === 'exporting' || items.length >= IMAGE_MERGE_MAX_ITEMS}
          onFiles={addFiles}
        />
        {error && <MergeToolError message={error} />}
        {!isEmpty && (
          <div className="image-merge-body">
            <div className="image-merge-controls">
              <section className="image-merge-panel" aria-label="导入图片">
                <div className="image-merge-panel-header">
                  <h2>图片 <span>{items.length} / {IMAGE_MERGE_MAX_ITEMS}</span></h2>
                </div>
                <ImageMergeQueue items={items} disabled={Boolean(busy)} onMove={moveItem} onRemove={removeItem} />
              </section>
              <section className="image-merge-panel" aria-labelledby="image-merge-settings-title">
                <div className="image-merge-panel-header">
                  <h2 id="image-merge-settings-title">布局</h2>
                  {manualRows !== undefined && (
                    <Button size="sm" variant="ghost" onClick={() => setManualRows(undefined)} disabled={Boolean(busy)}>自动行数</Button>
                  )}
                </div>
                <fieldset className="image-merge-settings" aria-label="布局参数" disabled={Boolean(busy)}>
                  {IMAGE_MERGE_FIELDS.map(({ key, label, min, max }) => {
                    const id = `image-merge-${key}`
                    const value = values[key]
                    const step = key === 'longestSide' ? 64 : 1
                    const adjust = (direction: -1 | 1) => {
                      const next = value === '' ? min : Math.round(Number(value)) + direction * step
                      handleLayoutChange(key, String(Math.min(max, Math.max(min, next))))
                    }

                    return (
                      <div className="image-merge-field" key={key}>
                        <label htmlFor={id}>{label}</label>
                        <div className="image-merge-stepper">
                          <Button variant="ghost" size="sm" aria-label={`减少${label}`} disabled={value !== '' && Number(value) <= min} onClick={() => adjust(-1)}>
                            <Minus size={16} />
                          </Button>
                          <input
                            id={id}
                            type="number"
                            min={min}
                            max={max}
                            value={value}
                            onChange={(event) => handleLayoutChange(key, event.currentTarget.value)}
                          />
                          <Button variant="ghost" size="sm" aria-label={`增加${label}`} disabled={value !== '' && Number(value) >= max} onClick={() => adjust(1)}>
                            <Plus size={16} />
                          </Button>
                        </div>
                      </div>
                    )
                  })}
                </fieldset>
              </section>
            </div>

            <section className="image-merge-panel image-merge-preview" aria-labelledby="image-merge-preview-title">
              <div className="image-merge-panel-header">
                <h2 id="image-merge-preview-title">布局预览</h2>
                {layout && <span className="image-merge-note">{layout.width} × {layout.height} px</span>}
              </div>
              <div className="image-merge-preview-body">
                {layout && <ImageMergePreview layout={layout} />}
              </div>
              {layoutError
                ? <MergeToolError message={layoutError} />
                : <p className="image-merge-note">行高和列宽随图片比例调整，空位保留白底。</p>}
            </section>
          </div>
        )}
      </MergeToolFrame>
      {layout && renderImage && previewOpen && (
        <ImageMergeFullPreview layout={layout} renderImage={renderImage} onClose={() => setPreviewOpen(false)} />
      )}
    </>
  )
}

interface ImageMergePreviewProps {
  layout: ImageMergeLayout
}

function ImageMergePreview({ layout }: ImageMergePreviewProps) {
  const ratio = layout.width / layout.height
  return (
    <div
      className="image-merge-paper"
      style={{
        aspectRatio: `${layout.width} / ${layout.height}`,
        width: `min(100%, 560px, ${360 * ratio}px)`,
      }}
    >
      {layout.placements.map(({ item, x, y, width, height }) => (
        <div
          key={item.id}
          className="image-merge-cell"
          style={{
            left: `${x / layout.width * 100}%`,
            top: `${y / layout.height * 100}%`,
            width: `${width / layout.width * 100}%`,
            height: `${height / layout.height * 100}%`,
          }}
        >
          <img src={item.thumbnail} alt={item.file.name} />
        </div>
      ))}
    </div>
  )
}

interface ImageMergeQueueProps {
  items: ImageMergeItem[]
  disabled: boolean
  onMove: (index: number, offset: -1 | 1) => void
  onRemove: (item: ImageMergeItem) => void
}

const ImageMergeQueue = memo(function ImageMergeQueue({ items, disabled, onMove, onRemove }: ImageMergeQueueProps) {
  return (
    <ol className="image-merge-list" role="list" aria-label="图片顺序">
      {items.map((item, index) => (
        <li key={item.id}>
          <span className="image-merge-index">{index + 1}</span>
          <span className="image-merge-name" title={item.file.name}>{item.file.name}</span>
          <IconButton label={`上移 ${item.file.name}`} disabled={disabled || index === 0} onClick={() => onMove(index, -1)}>
            <ArrowUp size={13} />
          </IconButton>
          <IconButton label={`下移 ${item.file.name}`} disabled={disabled || index === items.length - 1} onClick={() => onMove(index, 1)}>
            <ArrowDown size={13} />
          </IconButton>
          <IconButton label={`从列表移除 ${item.file.name}`} disabled={disabled} onClick={() => onRemove(item)}>
            <X size={13} />
          </IconButton>
        </li>
      ))}
    </ol>
  )
})
