import { memo, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  ArrowDown01,
  ArrowDown10,
  ArrowDownAZ,
  ArrowLeft,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Download,
  Eye,
  FileText,
  FolderOpen,
  LoaderCircle,
  Plus,
  Printer,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { Button, ConfirmDialog, FieldLabel } from '../../../components/ui'
import { cn } from '../../../lib/cn'
import type { usePdfMerge } from '../hooks/usePdfMerge'
import { formatYuan } from '../invoiceExtract'
import { describeOrientation, formatFileSize, type MergeQueueItem } from '../toolsModel'
import { CardFilePreviewModal } from './CardFilePreviewModal'
import { PdfLivePreview } from './PdfLivePreview'
import { PdfPrintModal } from './PdfPrintModal'
import { ToolDrawer } from './ToolDrawer'

export interface PdfMergeToolProps {
  merge: ReturnType<typeof usePdfMerge>
  isDesktop: boolean
  onBack: () => void
}

type ActiveDrawer = 'preview' | 'export' | null

interface ActiveDragVisual {
  id: string
  width: number
  height: number
  initialX: number
  initialY: number
}

function cardInfoTag(item: MergeQueueItem): { label: string; tone: string } {
  if (item.kind === 'pdf') {
    return {
      label: item.pageCount === 1 ? '单页 PDF' : `PDF ${item.pageCount}页`,
      tone: 'is-pdf',
    }
  }
  if (item.kind === 'ofd') {
    return {
      label: `OFD ${item.pageCount}页 · ${describeOrientation(item.orientation)}`,
      tone: 'is-ofd',
    }
  }
  return {
    label: `${item.width}×${item.height} · ${describeOrientation(item.orientation)}`,
    tone: 'is-image',
  }
}

const CardContent = memo(function CardContent({
  item,
  index,
  onRemove,
  interactive = true,
}: {
  item: MergeQueueItem
  index: number
  onRemove?: (id: string) => void
  interactive?: boolean
}) {
  const tag = cardInfoTag(item)
  const amountLabel = item.invoice.status === 'recognized'
    ? item.invoice.invoiceCount > 1
      ? `合计 ¥${formatYuan(item.invoice.totalCents)}`
      : `¥${formatYuan(item.invoice.totalCents)}`
    : null
  return (
    <>
      <span className="pdf-order-badge">{index + 1}</span>
      {item.invoice.status === 'pending' && (
        <span className="pdf-card-amount is-pending" aria-label="识别金额中">
          <LoaderCircle size={10} className="spin" />
        </span>
      )}
      {amountLabel && (
        <span
          className={cn('pdf-card-amount', item.invoice.invoiceCount > 1 && 'is-multi')}
          title={item.invoice.invoiceCount > 1
            ? `包含 ${item.invoice.invoiceCount} 张发票，合计 ¥${formatYuan(item.invoice.totalCents)}`
            : `识别金额 ¥${formatYuan(item.invoice.totalCents)}`}
        >
          {amountLabel}
        </span>
      )}
      {interactive && onRemove && (
        <button
          type="button"
          className="pdf-card-hover-delete"
          aria-label={`移除 ${item.name}`}
          title="移除"
          onClick={(event) => {
            event.stopPropagation()
            onRemove(item.id)
          }}
        >
          <Trash2 size={12} />
        </button>
      )}

      <div className="pdf-card-visual">
        {item.previewUrl ? (
          <img
            src={item.previewUrl}
            alt={item.name}
            draggable={false}
            className="pdf-card-thumb"
          />
        ) : (
          <span className="pdf-card-thumb-fallback" aria-hidden="true">
            <FileText size={28} />
          </span>
        )}
      </div>

      <div className="pdf-card-footer">
        <strong title={item.name}>{item.name}</strong>
        <div className="pdf-card-subline">
          <span className={cn('pdf-card-tag', tag.tone)} title={tag.label}>{tag.label}</span>
          <span className="pdf-card-size">{formatFileSize(item.size)}</span>
        </div>
      </div>
    </>
  )
})

/** PDF 合并主内容页：空态上传铺满主区、卡片点击单文件预览、GPU FLIP 实时拖动与平滑归位、预览与导出抽屉。 */
export function PdfMergeTool({ merge, isDesktop, onBack }: PdfMergeToolProps) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const gridRef = useRef<HTMLDivElement | null>(null)
  const slotElementsRef = useRef<Map<string, HTMLDivElement>>(new Map())
  const prevSlotPosRef = useRef<Map<string, { left: number; top: number }>>(new Map())
  const overlayRef = useRef<HTMLDivElement | null>(null)
  const cleanupDragRef = useRef<(() => void) | null>(null)
  const settleTimerRef = useRef<number>(0)
  const draggingIdRef = useRef<string | null>(null)
  const reorderRef = useRef(merge.reorderById)
  reorderRef.current = merge.reorderById

  const [dropActive, setDropActive] = useState(false)
  const [dragVisual, setDragVisual] = useState<ActiveDragVisual | null>(null)
  const [activeDrawer, setActiveDrawer] = useState<ActiveDrawer>(null)
  const [printModalOpen, setPrintModalOpen] = useState(false)
  const [previewCardItem, setPreviewCardItem] = useState<MergeQueueItem | null>(null)
  const [pendingRemoveItem, setPendingRemoveItem] = useState<MergeQueueItem | null>(null)
  const [confirmClearOpen, setConfirmClearOpen] = useState(false)

  // 仅当预览抽屉或打印弹窗打开时才开启后台 PDF 合成与光栅化，确保主界面拖动/排序满帧无卡顿
  useEffect(() => {
    merge.setPreviewEnabled(activeDrawer === 'preview' || printModalOpen)
  }, [activeDrawer, merge.setPreviewEnabled, printModalOpen])

  // Tauri 桌面端默认由原生窗口接管 Finder 文件拖放，订阅 onDragDropEvent 以支持拖放导入
  useEffect(() => {
    if (!isDesktop) return
    let active = true
    let unlisten: (() => void) | undefined
    void import('@tauri-apps/api/webview')
      .then(({ getCurrentWebview }) => getCurrentWebview().onDragDropEvent((event) => {
        if (!active) return
        if (event.payload.type === 'enter' || event.payload.type === 'over') {
          setDropActive(true)
        } else if (event.payload.type === 'leave') {
          setDropActive(false)
        } else if (event.payload.type === 'drop') {
          setDropActive(false)
          if (event.payload.paths.length > 0) {
            void merge.addNativePaths(event.payload.paths)
          }
        }
      }))
      .then((fn) => {
        if (active) unlisten = fn
        else fn()
      })
      .catch(() => undefined)

    return () => {
      active = false
      unlisten?.()
    }
  }, [isDesktop, merge.addNativePaths])

  useEffect(() => {
    return () => {
      cleanupDragRef.current?.()
      if (settleTimerRef.current) window.clearTimeout(settleTimerRef.current)
    }
  }, [])

  // 纯原生 GPU FLIP 过渡：拖动让位与「按名称排序」均在合成线程执行，零 JS 逐帧开销
  useLayoutEffect(() => {
    const nextPositions = new Map<string, { left: number; top: number }>()
    const prevPositions = prevSlotPosRef.current
    const activeDragId = draggingIdRef.current

    for (const item of merge.items) {
      const el = slotElementsRef.current.get(item.id)
      if (!el) continue
      const nextLeft = el.offsetLeft
      const nextTop = el.offsetTop
      nextPositions.set(item.id, { left: nextLeft, top: nextTop })

      if (item.id === activeDragId) continue
      const prev = prevPositions.get(item.id)
      if (!prev) continue
      const dx = prev.left - nextLeft
      const dy = prev.top - nextTop
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue

      el.getAnimations().forEach((anim) => anim.cancel())
      el.animate(
        [
          { transform: `translate3d(${dx}px, ${dy}px, 0)` },
          { transform: 'translate3d(0, 0, 0)' },
        ],
        {
          duration: 210,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        },
      )
    }

    prevSlotPosRef.current = nextPositions
  }, [merge.items])

  const handleOpenPicker = () => {
    inputRef.current?.click()
  }

  const handleExternalDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    setDropActive(false)
    if (event.dataTransfer.files.length > 0) {
      void merge.addFiles(event.dataTransfer.files)
    }
  }

  const handleCardPointerDown = (event: ReactPointerEvent<HTMLDivElement>, item: MergeQueueItem) => {
    if (event.button !== 0) return
    if ((event.target as HTMLElement).closest('button')) return

    if (settleTimerRef.current) {
      window.clearTimeout(settleTimerRef.current)
      settleTimerRef.current = 0
    }

    const itemId = item.id
    const cardEl = event.currentTarget
    const cardRect = cardEl.getBoundingClientRect()
    const startX = event.clientX
    const startY = event.clientY
    const offsetX = startX - cardRect.left
    const offsetY = startY - cardRect.top

    let activated = false
    let rafId = 0
    let latestX = cardRect.left
    let latestY = cardRect.top

    const syncOverlay = () => {
      rafId = 0
      if (overlayRef.current) {
        overlayRef.current.style.transform = `translate3d(${latestX}px, ${latestY}px, 0) scale(1.02)`
      }
    }

    const onPointerMove = (moveEvent: PointerEvent) => {
      if (!activated) {
        if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 4) return
        activated = true
        draggingIdRef.current = itemId
        document.body.style.userSelect = 'none'
        document.body.style.cursor = 'grabbing'
        latestX = moveEvent.clientX - offsetX
        latestY = moveEvent.clientY - offsetY
        setDragVisual({
          id: itemId,
          width: cardRect.width,
          height: cardRect.height,
          initialX: latestX,
          initialY: latestY,
        })
      } else {
        latestX = moveEvent.clientX - offsetX
        latestY = moveEvent.clientY - offsetY
        if (!rafId) rafId = window.requestAnimationFrame(syncOverlay)
      }

      // 基于真实 CSS Grid 槽位（offsetLeft/offsetTop）命中检测，不受 FLIP transform 影响
      const gridEl = gridRef.current
      if (!gridEl) return
      const gridRect = gridEl.getBoundingClientRect()
      const relX = moveEvent.clientX - gridRect.left
      const relY = moveEvent.clientY - gridRect.top

      for (const [candidateId, slotEl] of slotElementsRef.current.entries()) {
        if (candidateId === itemId) continue
        const left = slotEl.offsetLeft
        const top = slotEl.offsetTop
        if (
          relX >= left
          && relX <= left + slotEl.offsetWidth
          && relY >= top
          && relY <= top + slotEl.offsetHeight
        ) {
          reorderRef.current(itemId, candidateId)
          break
        }
      }
    }

    const detachListeners = () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerCancel)
      if (rafId) {
        window.cancelAnimationFrame(rafId)
        rafId = 0
      }
      cleanupDragRef.current = null
    }

    const finishDropImmediately = () => {
      draggingIdRef.current = null
      document.body.style.userSelect = ''
      document.body.style.cursor = ''
      setDragVisual(null)
    }

    const onPointerUp = () => {
      detachListeners()
      if (!activated) {
        // 未触发拖动视为点击，打开当前单卡片文件预览
        setPreviewCardItem(item)
        return
      }
      document.body.style.userSelect = ''
      document.body.style.cursor = ''

      // 松手后通过 GPU Web Animation 平滑归位至目标槽位
      const overlayEl = overlayRef.current
      const targetSlot = slotElementsRef.current.get(itemId)
      if (overlayEl && targetSlot) {
        const targetRect = targetSlot.getBoundingClientRect()
        const dist = Math.hypot(targetRect.left - latestX, targetRect.top - latestY)
        if (dist > 1) {
          let settled = false
          const complete = () => {
            if (settled) return
            settled = true
            if (settleTimerRef.current) {
              window.clearTimeout(settleTimerRef.current)
              settleTimerRef.current = 0
            }
            finishDropImmediately()
          }
          const anim = overlayEl.animate(
            [
              { transform: `translate3d(${latestX}px, ${latestY}px, 0) scale(1.02)` },
              { transform: `translate3d(${targetRect.left}px, ${targetRect.top}px, 0) scale(1)` },
            ],
            {
              duration: 185,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              fill: 'forwards',
            },
          )
          anim.onfinish = complete
          settleTimerRef.current = window.setTimeout(complete, 220)
          return
        }
      }
      finishDropImmediately()
    }

    const onPointerCancel = () => {
      detachListeners()
      if (activated) finishDropImmediately()
    }

    cleanupDragRef.current?.()
    cleanupDragRef.current = () => {
      detachListeners()
      if (activated) finishDropImmediately()
    }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerCancel)
  }

  const draggedItemIndex = dragVisual ? merge.items.findIndex((item) => item.id === dragVisual.id) : -1
  const draggedItem = draggedItemIndex >= 0 ? merge.items[draggedItemIndex] : null
  const isEmpty = merge.items.length === 0

  const fileMixSummary = [
    merge.stats.pdfCount > 0 ? `${merge.stats.pdfCount} PDF` : null,
    merge.stats.ofdCount > 0 ? `${merge.stats.ofdCount} OFD` : null,
    merge.stats.imageCount > 0 ? `${merge.stats.imageCount} 图片` : null,
  ].filter(Boolean).join(' · ') || '暂无文件'

  return (
    <div
      className="pdf-tool-stage"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setDropActive(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDropActive(false)
        }
      }}
      onDrop={handleExternalDrop}
    >
      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".pdf,.ofd,application/pdf,application/ofd,image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,image/svg+xml"
        className="pdf-file-input"
        aria-label="选择要合并的 PDF、OFD 或图片"
        onChange={(event) => {
          if (event.target.files) void merge.addFiles(event.target.files)
          event.target.value = ''
        }}
      />

      {/* 左上角悬浮返回 + 右上角抽屉入口 */}
      <div className="tool-floating-bar">
        <button
          type="button"
          className="tool-floating-back"
          onClick={onBack}
          aria-label="返回工具集"
        >
          <ArrowLeft size={14} />
          <span>返回工具集</span>
        </button>

        <div className="tool-floating-actions">
          <Button
            variant="secondary"
            disabled={isEmpty}
            onClick={() => setActiveDrawer('preview')}
          >
            {merge.previewLoading ? <LoaderCircle size={13} className="spin" /> : <Eye size={14} />}
            实时预览
            {merge.stats.totalPages > 0 && (
              <span className="tool-action-count">{merge.stats.totalPages} 页</span>
            )}
          </Button>
          <Button
            variant="secondary"
            disabled={isEmpty}
            onClick={() => {
              setActiveDrawer(null)
              setPrintModalOpen(true)
            }}
          >
            <Printer size={14} />
            打印
          </Button>
          <Button
            variant="run"
            disabled={isEmpty}
            onClick={() => setActiveDrawer('export')}
          >
            <SlidersHorizontal size={13} />
            导出设置
          </Button>
        </div>
      </div>

      {/* 主内容区：无文件时上传占位铺满主显示区；有文件后上方紧凑上传，下方栅格排序 */}
      <div className={cn('pdf-stage-scroll', isEmpty && 'is-empty')}>
        <div className={cn('pdf-stage-inner', isEmpty && 'is-empty')}>
          <div
            className={cn(
              'pdf-upload-zone',
              !isEmpty && 'is-compact',
              dropActive && 'is-dragover',
            )}
          >
            <div className="pdf-upload-copy">
              <span className="pdf-upload-icon">
                {merge.readingFiles ? <LoaderCircle size={20} className="spin" /> : <Upload size={20} />}
              </span>
              <div>
                <strong>
                  {isEmpty
                    ? '拖放 PDF、OFD 或图片到这里，开始合并'
                    : '继续拖放或添加 PDF、OFD、图片'}
                </strong>
                <span>支持单页 / 多页 PDF、OFD 电子发票及 PNG、JPG、WebP、SVG 等图片混排，自动过滤重复文件</span>
              </div>
            </div>
            <Button
              variant={isEmpty ? 'primary' : 'secondary'}
              onClick={handleOpenPicker}
              disabled={merge.readingFiles}
            >
              <Plus size={14} />
              添加文件
            </Button>
          </div>

          {merge.errorMessage && (
            <div className="pdf-error-banner" role="alert">
              <CircleAlert size={14} />
              <span>{merge.errorMessage}</span>
              <button
                type="button"
                className="pdf-error-close"
                aria-label="关闭提示"
                title="关闭"
                onClick={merge.clearError}
              >
                <X size={13} />
              </button>
            </div>
          )}

          {!isEmpty && (
            <section className="pdf-grid-section" aria-label="合并顺序栅格">
              <div className="pdf-grid-toolbar">
                <div className="pdf-grid-summary">
                  <strong>已添加 {merge.items.length} 个文件</strong>
                  <span className="pdf-invoice-summary">
                    发票共 <b>{merge.stats.invoiceCount}</b> 张，合计 <b>{formatYuan(merge.stats.totalCents)}</b> 元
                  </span>
                  {merge.stats.pendingInvoiceFiles > 0 && (
                    <span className="pdf-invoice-pending">
                      <LoaderCircle size={11} className="spin" />
                      识别中…
                    </span>
                  )}
                  {merge.stats.pendingInvoiceFiles === 0 && merge.stats.unrecognizedInvoiceFiles > 0 && (
                    <span className="pdf-invoice-unrecognized">
                      （{merge.stats.unrecognizedInvoiceFiles} 份未识别）
                    </span>
                  )}
                </div>
                <div className="pdf-grid-actions">
                  <DropdownMenu.Root>
                    <DropdownMenu.Trigger asChild>
                      <Button variant="secondary" size="sm" disabled={merge.items.length < 2}>
                        <ArrowUpDown size={12} />
                        排序
                        <ChevronDown size={12} />
                      </Button>
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.Content className="dropdown-content" align="end" sideOffset={6}>
                        <DropdownMenu.Item onSelect={merge.sortByName}>
                          <ArrowDownAZ size={14} />
                          按名称排序
                        </DropdownMenu.Item>
                        <DropdownMenu.Separator />
                        <DropdownMenu.Item onSelect={() => merge.sortByAmount('asc')}>
                          <ArrowDown01 size={14} />
                          按金额从低到高
                        </DropdownMenu.Item>
                        <DropdownMenu.Item onSelect={() => merge.sortByAmount('desc')}>
                          <ArrowDown10 size={14} />
                          按金额从高到低
                        </DropdownMenu.Item>
                      </DropdownMenu.Content>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Root>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setConfirmClearOpen(true)}
                  >
                    <Trash2 size={13} />
                    清空
                  </Button>
                </div>
              </div>

              <div ref={gridRef} className="pdf-sort-grid">
                {merge.items.map((item, index) => {
                  const isDragged = dragVisual?.id === item.id
                  return (
                    <div
                      key={item.id}
                      className="pdf-grid-slot"
                      ref={(node) => {
                        if (node) slotElementsRef.current.set(item.id, node)
                        else slotElementsRef.current.delete(item.id)
                      }}
                    >
                      <div
                        className={cn('pdf-grid-card', isDragged && 'is-drag-slot')}
                        onPointerDown={(event) => handleCardPointerDown(event, item)}
                      >
                        <CardContent
                          item={item}
                          index={index}
                          onRemove={() => setPendingRemoveItem(item)}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          )}
        </div>
      </div>

      {/* 挂载到 document.body 的 GPU 合成浮层卡片，松手平滑归位 */}
      {dragVisual && draggedItem && createPortal(
        <div
          ref={overlayRef}
          className="pdf-grid-card pdf-drag-overlay"
          style={{
            width: dragVisual.width,
            height: dragVisual.height,
            transform: `translate3d(${dragVisual.initialX}px, ${dragVisual.initialY}px, 0) scale(1.02)`,
          }}
        >
          <CardContent
            item={draggedItem}
            index={draggedItemIndex}
            interactive={false}
          />
        </div>,
        document.body,
      )}

      {/* 单卡片文件内容预览弹窗（仅预览当前卡片，无切换操作） */}
      <CardFilePreviewModal
        item={previewCardItem}
        onClose={() => setPreviewCardItem(null)}
      />

      {/* 打印预览与配置弹窗 */}
      <PdfPrintModal
        open={printModalOpen}
        onClose={() => setPrintModalOpen(false)}
        merge={merge}
        isDesktop={isDesktop}
      />

      {/* 删除单张卡片二次确认 */}
      <ConfirmDialog
        open={pendingRemoveItem !== null}
        onOpenChange={(open) => {
          if (!open) setPendingRemoveItem(null)
        }}
        title="移除该文件？"
        description={pendingRemoveItem ? `将从当前合并队列中移除「${pendingRemoveItem.name}」，不会删除磁盘原文件。` : ''}
        confirmLabel="移除"
        onConfirm={() => {
          if (pendingRemoveItem) {
            merge.removeItem(pendingRemoveItem.id)
            setPendingRemoveItem(null)
          }
        }}
      />

      {/* 清空列表二次确认 */}
      <ConfirmDialog
        open={confirmClearOpen}
        onOpenChange={setConfirmClearOpen}
        title={`清空全部 ${merge.items.length} 个文件？`}
        description="将清空当前合并队列中的所有文件记录，不会修改或删除磁盘原文件。"
        confirmLabel="清空列表"
        onConfirm={() => {
          merge.clearItems()
          setConfirmClearOpen(false)
        }}
      />

      {/* 实时预览抽屉（紧凑标题栏 + 浅色背景分纸展示） */}
      <ToolDrawer
        open={activeDrawer === 'preview'}
        onClose={() => setActiveDrawer(null)}
        title="实时预览"
        wide
        compactHeader
        bodyClassName="pdf-preview-drawer-body"
        headerExtra={(
          <div className="pdf-preview-head-pills">
            {merge.stats.totalPages > 0 && (
              <span className="tool-action-count">{merge.stats.totalPages} 页</span>
            )}
            {merge.previewLoading && (
              <span className="pdf-preview-syncing">
                <LoaderCircle size={12} className="spin" />
                更新中
              </span>
            )}
          </div>
        )}
        footer={!isEmpty ? (
          <div className="pdf-drawer-footer-row">
            <span className="pdf-drawer-footer-hint">{fileMixSummary}</span>
            <div className="pdf-drawer-footer-actions">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setActiveDrawer(null)
                  setPrintModalOpen(true)
                }}
              >
                <Printer size={13} />
                打印
              </Button>
              <Button variant="run" size="sm" onClick={() => setActiveDrawer('export')}>
                <Download size={13} />
                前往导出设置
              </Button>
            </div>
          </div>
        ) : undefined}
      >
        <PdfLivePreview
          pages={merge.previewPages}
          pdfBytes={merge.previewBytes}
          loading={merge.previewLoading}
          error={merge.previewError}
          hasItems={!isEmpty}
        />
      </ToolDrawer>

      {/* 导出设置抽屉 */}
      <ToolDrawer
        open={activeDrawer === 'export'}
        onClose={() => setActiveDrawer(null)}
        title="导出设置"
        subtitle="配置输出文件名与图片 / OFD 排版策略"
      >
        <div className="pdf-export-drawer-body">
          <div className="pdf-summary-grid">
            <div>
              <small>输入文件</small>
              <strong>{merge.items.length} 个</strong>
              <span title={fileMixSummary}>{fileMixSummary}</span>
            </div>
            <div>
              <small>输出总页数</small>
              <strong>{merge.stats.totalPages} 页</strong>
              <span>原始 {formatFileSize(merge.stats.totalBytes)}</span>
            </div>
          </div>

          <div className="pdf-option-block">
            <FieldLabel htmlFor="pdf-output-name">导出文件名</FieldLabel>
            <input
              id="pdf-output-name"
              type="text"
              className="text-input"
              value={merge.outputName}
              placeholder="合并文档.pdf"
              onChange={(event) => merge.setOutputName(event.target.value)}
            />
          </div>

          <div className="pdf-option-block">
            <span className="field-label">图片 / OFD 排版策略</span>
            <div className="pdf-segment" role="group" aria-label="图片边距模式">
              <button
                type="button"
                className={cn(merge.marginMode === 'standard' && 'is-selected')}
                aria-pressed={merge.marginMode === 'standard'}
                onClick={() => merge.setMarginMode('standard')}
              >
                A4 标准边距
              </button>
              <button
                type="button"
                className={cn(merge.marginMode === 'full' && 'is-selected')}
                aria-pressed={merge.marginMode === 'full'}
                onClick={() => merge.setMarginMode('full')}
              >
                A4 铺满页面
              </button>
            </div>
            <p className="field-help">
              宽大于高自动匹配横向 A4，其余匹配纵向 A4；按原比例居中缩放，不拉伸或裁剪。
            </p>
          </div>

          <Button
            variant="run"
            className="pdf-merge-submit"
            disabled={isEmpty || merge.merging || merge.readingFiles}
            onClick={() => void merge.mergeAndExport()}
          >
            {merge.merging ? <LoaderCircle size={14} className="spin" /> : <Download size={14} />}
            {merge.merging
              ? '正在合并生成…'
              : isDesktop
                ? '合并并保存 PDF'
                : '合并并下载 PDF'}
          </Button>

          <Button
            variant="secondary"
            className="pdf-merge-submit"
            disabled={isEmpty}
            onClick={() => setActiveDrawer('preview')}
          >
            <Eye size={14} />
            查看实时预览
          </Button>

          {merge.lastSavedPath && (
            <div className="pdf-saved-banner">
              <CheckCircle2 size={14} />
              <div>
                <strong>已保存到本地</strong>
                <span title={merge.lastSavedPath}>{merge.lastSavedPath}</span>
              </div>
              {isDesktop && (
                <Button variant="secondary" size="sm" onClick={() => void merge.revealSavedFile()}>
                  <FolderOpen size={12} />
                  Finder
                </Button>
              )}
            </div>
          )}
        </div>
      </ToolDrawer>
    </div>
  )
}
