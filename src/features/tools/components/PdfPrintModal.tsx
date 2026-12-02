import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import * as Switch from '@radix-ui/react-switch'
import {
  Check,
  ChevronDown,
  CircleAlert,
  LoaderCircle,
  Minus,
  Plus,
  Printer,
  RefreshCw,
} from 'lucide-react'
import { Button, IconButton, Modal } from '../../../components/ui'
import type { PrintMediaSize, PrintPdfOptions, PrinterCapabilities, PrinterInfo } from '../../../lib/backend'
import { cn } from '../../../lib/cn'
import type { usePdfMerge } from '../hooks/usePdfMerge'
import {
  composePrintReadyPdf,
  computePrintPageLayout,
  drawPrintPreviewSheet,
  normalizeMediaSize,
  PRINT_MEDIA_SPECS,
  rasterizeSourcePdfPages,
  type CachedSourcePage,
} from '../printPdf'

export interface PdfPrintModalProps {
  open: boolean
  onClose: () => void
  merge: ReturnType<typeof usePdfMerge>
  isDesktop: boolean
}

type PageRangeMode = 'all' | 'custom'

interface ParsedPageRange {
  selectedPages: number[]
  normalized: string | null
  error: string | null
}

function parsePageRange(raw: string, totalPages: number): ParsedPageRange {
  const cleaned = raw.replace(/，/g, ',').replace(/\s+/g, '')
  if (!cleaned) {
    return { selectedPages: [], normalized: null, error: '请输入页码范围，例如 1-3, 5' }
  }
  const seen = new Set<number>()
  const ordered: number[] = []
  const parts = cleaned.split(',')
  for (const part of parts) {
    if (!part) {
      return { selectedPages: [], normalized: null, error: '页码范围包含空项，请检查逗号' }
    }
    if (part.includes('-')) {
      const segs = part.split('-')
      if (segs.length !== 2 || !/^\d+$/.test(segs[0]) || !/^\d+$/.test(segs[1])) {
        return { selectedPages: [], normalized: null, error: `页码范围「${part}」格式不正确` }
      }
      const start = Number(segs[0])
      const end = Number(segs[1])
      if (start < 1 || end < 1 || start > end) {
        return { selectedPages: [], normalized: null, error: `页码范围「${part}」起始页不能大于结束页` }
      }
      if (totalPages > 0 && end > totalPages) {
        return { selectedPages: [], normalized: null, error: `页码 ${end} 超出总页数（共 ${totalPages} 页）` }
      }
      for (let p = start; p <= end; p += 1) {
        if (!seen.has(p)) {
          seen.add(p)
          ordered.push(p)
        }
      }
    } else {
      if (!/^\d+$/.test(part)) {
        return { selectedPages: [], normalized: null, error: `页码「${part}」格式不正确` }
      }
      const page = Number(part)
      if (page < 1) {
        return { selectedPages: [], normalized: null, error: '页码必须大于等于 1' }
      }
      if (totalPages > 0 && page > totalPages) {
        return { selectedPages: [], normalized: null, error: `页码 ${page} 超出总页数（共 ${totalPages} 页）` }
      }
      if (!seen.has(page)) {
        seen.add(page)
        ordered.push(page)
      }
    }
  }
  return { selectedPages: ordered, normalized: cleaned, error: null }
}

function printerStatusLabel(status: PrinterInfo['status']): { label: string; tone: string } {
  if (status === 'idle') return { label: '空闲', tone: 'is-idle' }
  if (status === 'printing') return { label: '打印中', tone: 'is-busy' }
  if (status === 'disabled') return { label: '已停用', tone: 'is-disabled' }
  return { label: '未知', tone: 'is-unknown' }
}

function printerLabel(printer: PrinterInfo): string {
  return printer.displayName?.trim() || printer.name
}

const DEFAULT_BROWSER_MEDIA: PrintMediaSize[] = ['A4', 'Letter', 'A5']

interface PrintSheetCanvasProps {
  sourcePage: CachedSourcePage
  printIndex: number
  totalPrintPages: number
  media: PrintMediaSize
  orientation: PrintPdfOptions['orientation']
  fitToPage: boolean
  colorMode: PrintPdfOptions['colorMode']
  duplexFace: string | null
}

/**
 * 单页打印预览 Canvas：直接使用与最终打印 PDF 完全一致的 computePrintPageLayout 坐标，
 * 从内存位图即时绘制，切换任意打印配置 < 1ms 完成，零 PDF 重建开销。
 */
const PrintSheetCanvas = memo(function PrintSheetCanvas({
  sourcePage,
  printIndex,
  totalPrintPages,
  media,
  orientation,
  fitToPage,
  colorMode,
  duplexFace,
}: PrintSheetCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const layout = useMemo(
    () => computePrintPageLayout(sourcePage.widthPt, sourcePage.heightPt, media, orientation, fitToPage),
    [sourcePage.widthPt, sourcePage.heightPt, media, orientation, fitToPage],
  )

  useLayoutEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const displayWidth = layout.isLandscape ? 396 : 300
    drawPrintPreviewSheet(el, sourcePage, layout, colorMode, displayWidth)
  }, [sourcePage, layout, colorMode])

  return (
    <figure
      className={cn('pdf-print-sheet', layout.isLandscape && 'is-landscape')}
      data-paper={media}
      data-orientation={layout.isLandscape ? 'landscape' : 'portrait'}
      data-color={colorMode}
      data-fit={fitToPage ? 'true' : 'false'}
      data-width-pt={Math.round(layout.paperW)}
      data-height-pt={Math.round(layout.paperH)}
    >
      <div className="pdf-print-paper-real">
        <canvas
          ref={canvasRef}
          aria-label={`实际打印第 ${printIndex + 1} 页（原第 ${sourcePage.pageNumber} 页）`}
        />
        <span className="pdf-print-paper-tag" aria-hidden="true">
          {media} · {layout.isLandscape ? '横向' : '纵向'}
        </span>
      </div>
      <figcaption>
        打印第 {printIndex + 1} / {totalPrintPages} 页
        {sourcePage.pageNumber !== printIndex + 1 ? `（原第 ${sourcePage.pageNumber} 页）` : ''}
        {duplexFace ? ` · ${duplexFace}` : ''}
      </figcaption>
    </figure>
  )
})

/**
 * 高性能所见即所得打印预览与配置弹窗：
 * 1. 从 macOS CUPS 读取真实打印机列表及所选打印机的真实硬件能力（纸张、彩色、双面）；
 * 2. 源 PDF 仅在弹窗打开时解码缓存一次，切换配置时通过统一排版几何函数即时重绘 Canvas（< 5ms）；
 * 3. 点击「开始打印」时按同一排版几何合成最终待打印 PDF 并提交给系统打印队列。
 */
export function PdfPrintModal({ open, onClose, merge, isDesktop }: PdfPrintModalProps) {
  const [printers, setPrinters] = useState<PrinterInfo[]>([])
  const [printersLoading, setPrintersLoading] = useState(false)
  const [printersError, setPrintersError] = useState<string | null>(null)
  const [selectedPrinter, setSelectedPrinter] = useState<string>('')

  const [capabilities, setCapabilities] = useState<PrinterCapabilities | null>(null)
  const [capsLoading, setCapsLoading] = useState(false)
  const [capsError, setCapsError] = useState<string | null>(null)

  const [rangeMode, setRangeMode] = useState<PageRangeMode>('all')
  const [customRange, setCustomRange] = useState('')
  const [copies, setCopies] = useState(1)
  const [colorMode, setColorMode] = useState<PrintPdfOptions['colorMode']>('grayscale')
  const [sides, setSides] = useState<PrintPdfOptions['sides']>('one-sided')
  const [media, setMedia] = useState<PrintMediaSize>('A4')
  const [orientation, setOrientation] = useState<PrintPdfOptions['orientation']>('auto')
  const [fitToPage, setFitToPage] = useState(true)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const [sourcePages, setSourcePages] = useState<CachedSourcePage[]>([])
  const [rasterizing, setRasterizing] = useState(false)
  const [rasterError, setRasterError] = useState<string | null>(null)
  const cachedBytesRef = useRef<Uint8Array | null>(null)

  const loadPrinters = useCallback(async () => {
    if (!isDesktop) return
    setPrintersLoading(true)
    setPrintersError(null)
    try {
      const list = await merge.listPrinters()
      setPrinters(list)
      setSelectedPrinter((prev) => {
        if (prev && list.some((p) => p.name === prev)) return prev
        const def = list.find((p) => p.isDefault)
        return def?.name ?? list[0]?.name ?? ''
      })
    } catch (error) {
      setPrintersError(error instanceof Error ? error.message : String(error))
    } finally {
      setPrintersLoading(false)
    }
  }, [isDesktop, merge.listPrinters])

  useEffect(() => {
    if (!open) return
    setSubmitError(null)
    void loadPrinters()
  }, [open, loadPrinters])

  // 当选中的打印机变更时，真实读取该打印机的 CUPS 硬件能力并同步合法选项
  useEffect(() => {
    if (!open || !isDesktop || !selectedPrinter) {
      setCapabilities(null)
      setCapsError(null)
      return
    }
    let active = true
    setCapsLoading(true)
    setCapsError(null)
    void merge.getPrinterCapabilities(selectedPrinter)
      .then((caps) => {
        if (!active || !caps) return
        setCapabilities(caps)
        const supported = caps.mediaSizes.map(normalizeMediaSize)
        setMedia((prev) => {
          if (supported.includes(prev)) return prev
          if (supported.includes('A4')) return 'A4'
          return normalizeMediaSize(caps.defaultMedia)
        })
        if (!caps.supportsColor) {
          setColorMode('grayscale')
        }
        if (!caps.supportsDuplex) {
          setSides('one-sided')
        }
      })
      .catch((error) => {
        if (!active) return
        setCapabilities(null)
        setCapsError(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        if (active) setCapsLoading(false)
      })
    return () => {
      active = false
    }
  }, [open, isDesktop, selectedPrinter, merge.getPrinterCapabilities])

  // 每个合并后的源 PDF 仅解码光栅化一次并渐进缓存到内存 Canvas；后续切换配置 0 解码延迟
  useEffect(() => {
    if (!open) return
    const bytes = merge.previewBytes
    if (!bytes) {
      cachedBytesRef.current = null
      setSourcePages([])
      setRasterError(null)
      setRasterizing(false)
      return
    }
    if (cachedBytesRef.current === bytes && sourcePages.length > 0) {
      return
    }

    let cancelled = false
    const controller = new AbortController()
    setRasterizing(true)
    setRasterError(null)
    setSourcePages([])

    void rasterizeSourcePdfPages(bytes, 720, controller.signal, (partial) => {
      if (!cancelled) setSourcePages(partial)
    })
      .then((all) => {
        if (cancelled) return
        cachedBytesRef.current = bytes
        setSourcePages(all)
      })
      .catch((error) => {
        if (cancelled || (error instanceof DOMException && error.name === 'AbortError')) return
        setRasterError(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        if (!cancelled) setRasterizing(false)
      })

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [open, merge.previewBytes])

  const totalPages = Math.max(sourcePages.length, merge.previewPages.length, merge.stats.totalPages)

  const parsedRange = useMemo<ParsedPageRange>(() => {
    if (rangeMode === 'all') {
      const all: number[] = []
      for (let i = 1; i <= totalPages; i += 1) all.push(i)
      return { selectedPages: all, normalized: null, error: null }
    }
    return parsePageRange(customRange, totalPages)
  }, [customRange, rangeMode, totalPages])

  const sourcePageMap = useMemo(() => {
    const map = new Map<number, CachedSourcePage>()
    for (const page of sourcePages) map.set(page.pageNumber, page)
    return map
  }, [sourcePages])

  const visibleSourcePages = useMemo(() => {
    if (parsedRange.error) return []
    const list: CachedSourcePage[] = []
    for (const pageNum of parsedRange.selectedPages) {
      const page = sourcePageMap.get(pageNum)
      if (page) list.push(page)
    }
    return list
  }, [parsedRange.error, parsedRange.selectedPages, sourcePageMap])

  const supportedMediaList = useMemo<PrintMediaSize[]>(() => {
    if (!isDesktop || !capabilities || capabilities.mediaSizes.length === 0) {
      return DEFAULT_BROWSER_MEDIA
    }
    const unique: PrintMediaSize[] = []
    for (const raw of capabilities.mediaSizes) {
      const normalized = normalizeMediaSize(raw)
      if (!unique.includes(normalized)) unique.push(normalized)
    }
    return unique.length > 0 ? unique : DEFAULT_BROWSER_MEDIA
  }, [capabilities, isDesktop])

  const colorSupported = !isDesktop || !capabilities || capabilities.supportsColor
  const duplexSupported = !isDesktop || !capabilities || capabilities.supportsDuplex

  const selectedPageCount = parsedRange.error ? 0 : parsedRange.selectedPages.length
  const totalSheets = selectedPageCount * copies
  const activePrinter = printers.find((p) => p.name === selectedPrinter) ?? null
  const mediaSpec = PRINT_MEDIA_SPECS[media]

  const isBusySubmitting = submitting || merge.printing
  const canSubmit = !isBusySubmitting
    && !merge.readingFiles
    && !parsedRange.error
    && selectedPageCount > 0
    && merge.previewBytes !== null
    && (!isDesktop || Boolean(selectedPrinter))

  const handleCopiesChange = (next: number) => {
    if (!Number.isFinite(next)) return
    setCopies(Math.min(99, Math.max(1, Math.round(next))))
  }

  const handleSubmit = async () => {
    if (!canSubmit || !merge.previewBytes) return
    setSubmitError(null)
    setSubmitting(true)
    try {
      const effectiveColor = colorSupported ? colorMode : 'grayscale'
      const effectiveSides = duplexSupported ? sides : 'one-sided'
      const printBytes = await composePrintReadyPdf(merge.previewBytes, {
        selectedPages: parsedRange.selectedPages,
        media,
        orientation,
        fitToPage,
        colorMode: effectiveColor,
      })
      const ok = await merge.printMergedPdf(
        {
          printer: isDesktop ? selectedPrinter : null,
          copies,
          pageRange: null,
          sides: effectiveSides,
          colorMode: effectiveColor,
          media,
          fitToPage: false,
          orientation: 'auto',
        },
        printBytes,
      )
      if (ok) onClose()
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : String(error))
    } finally {
      setSubmitting(false)
    }
  }

  const previewLoading = merge.previewLoading || rasterizing

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next && !isBusySubmitting) onClose()
      }}
      title="打印预览与配置"
      description={`当前文档共 ${totalPages} 页，左侧预览与最终打印 PDF 共用同一排版几何引擎`}
      className="pdf-print-dialog"
    >
      <div className="pdf-print-layout">
        {/* 左侧：基于内存位图缓存与统一排版坐标的即时 Canvas 预览（支持滚动） */}
        <section className="pdf-print-preview-pane" aria-label="打印预览">
          <div className="pdf-print-preview-bar">
            <span className="pdf-print-preview-stat">
              {parsedRange.error
                ? '页码范围无效'
                : `将打印 ${selectedPageCount} 页 × ${copies} 份 = ${totalSheets} 页`}
            </span>
            <div className="pdf-print-preview-badges">
              <span className="pdf-print-pill">{colorMode === 'grayscale' ? '黑白' : '彩色'}</span>
              <span className="pdf-print-pill" title={mediaSpec.mmLabel}>{media}</span>
              {previewLoading && (
                <span className="pdf-print-pill is-sync">
                  <LoaderCircle size={11} className="spin" />
                  载入中
                </span>
              )}
            </div>
          </div>

          <div className="pdf-print-preview-canvas">
            {merge.previewError || rasterError ? (
              <div className="pdf-preview-empty is-error">
                <strong>预览生成失败</strong>
                <span>{merge.previewError ?? rasterError}</span>
              </div>
            ) : previewLoading && visibleSourcePages.length === 0 ? (
              <div className="pdf-modal-loading">
                <LoaderCircle size={18} className="spin" />
                <span>正在载入文档页面…</span>
              </div>
            ) : parsedRange.error ? (
              <div className="pdf-preview-empty">
                <strong>请检查页码范围</strong>
                <span>{parsedRange.error}</span>
              </div>
            ) : visibleSourcePages.length === 0 ? (
              <div className="pdf-preview-empty">
                <strong>暂无可打印页面</strong>
                <span>请确认已添加文件或调整页码范围</span>
              </div>
            ) : (
              <div className="pdf-print-sheet-list">
                {visibleSourcePages.map((sourcePage, index) => {
                  const duplexFace = !duplexSupported || sides === 'one-sided'
                    ? null
                    : index % 2 === 0 ? '正面' : '反面'
                  return (
                    <PrintSheetCanvas
                      key={`${sourcePage.pageNumber}-${index}`}
                      sourcePage={sourcePage}
                      printIndex={index}
                      totalPrintPages={visibleSourcePages.length}
                      media={media}
                      orientation={orientation}
                      fitToPage={fitToPage}
                      colorMode={colorMode}
                      duplexFace={duplexFace}
                    />
                  )
                })}
              </div>
            )}
          </div>
        </section>

        {/* 右侧：基于真实打印机硬件能力的打印配置 */}
        <section className="pdf-print-config-pane" aria-label="打印配置">
          {/* 打印机选择 */}
          <div className="pdf-print-field">
            <div className="pdf-print-field-head">
              <span className="field-label">打印机</span>
              {isDesktop && (
                <IconButton
                  label="刷新打印机列表"
                  onClick={() => void loadPrinters()}
                  disabled={printersLoading}
                >
                  <RefreshCw size={13} className={cn(printersLoading && 'spin')} />
                </IconButton>
              )}
            </div>

            {isDesktop ? (
              <>
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger asChild>
                    <button
                      type="button"
                      className="pdf-printer-trigger"
                      disabled={printersLoading || printers.length === 0}
                      aria-label="选择打印机"
                    >
                      <span className="pdf-printer-trigger-main">
                        <Printer size={14} />
                        <span className="pdf-printer-trigger-name">
                          {printersLoading
                            ? '正在扫描系统打印机…'
                            : activePrinter
                              ? printerLabel(activePrinter)
                              : '未检测到可用打印机'}
                        </span>
                      </span>
                      {activePrinter && (
                        <span className={cn('pdf-printer-status', printerStatusLabel(activePrinter.status).tone)}>
                          {printerStatusLabel(activePrinter.status).label}
                        </span>
                      )}
                      <ChevronDown size={13} className="pdf-printer-chevron" />
                    </button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.Content className="dropdown-content pdf-printer-menu" align="start" sideOffset={6}>
                      {printers.map((printer) => {
                        const status = printerStatusLabel(printer.status)
                        const isSelected = printer.name === selectedPrinter
                        const label = printerLabel(printer)
                        return (
                          <DropdownMenu.Item
                            key={printer.name}
                            onSelect={() => setSelectedPrinter(printer.name)}
                            className="pdf-printer-option"
                          >
                            <span className="pdf-printer-option-check">
                              {isSelected && <Check size={13} />}
                            </span>
                            <span className="pdf-printer-option-name" title={`${label} (${printer.name})`}>
                              {label}
                            </span>
                            {printer.isDefault && <span className="pdf-printer-default">默认</span>}
                            <span className={cn('pdf-printer-status', status.tone)}>{status.label}</span>
                          </DropdownMenu.Item>
                        )
                      })}
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
                {printersError && (
                  <p className="pdf-print-inline-error" role="alert">{printersError}</p>
                )}
                {capsLoading && (
                  <p className="field-help">正在读取该打印机的纸张与硬件能力…</p>
                )}
                {capsError && (
                  <p className="pdf-print-inline-error" role="alert">{capsError}</p>
                )}
                {!printersLoading && !printersError && printers.length === 0 && (
                  <p className="field-help">未检测到已安装的打印机，请在 macOS「系统设置 → 打印机与扫描仪」中添加。</p>
                )}
              </>
            ) : (
              <p className="field-help">
                浏览器原型模式将调用浏览器原生打印对话框；在 Dockyard 桌面端可直接扫描系统与局域网打印机。
              </p>
            )}
          </div>

          {/* 页码范围 */}
          <div className="pdf-print-field">
            <span className="field-label">页码范围</span>
            <div className="pdf-segment" role="group" aria-label="页码范围模式">
              <button
                type="button"
                className={cn(rangeMode === 'all' && 'is-selected')}
                aria-pressed={rangeMode === 'all'}
                onClick={() => setRangeMode('all')}
              >
                全部页面
              </button>
              <button
                type="button"
                className={cn(rangeMode === 'custom' && 'is-selected')}
                aria-pressed={rangeMode === 'custom'}
                onClick={() => {
                  setRangeMode('custom')
                  if (!customRange && totalPages > 0) {
                    setCustomRange(totalPages === 1 ? '1' : `1-${totalPages}`)
                  }
                }}
              >
                自定义页码
              </button>
            </div>
            {rangeMode === 'custom' && (
              <div className="pdf-print-range-input">
                <input
                  type="text"
                  className="text-input"
                  value={customRange}
                  onChange={(event) => setCustomRange(event.target.value)}
                  placeholder="例如 1-3, 5"
                  aria-label="自定义页码范围"
                />
                {parsedRange.error && (
                  <p className="pdf-print-inline-error" role="alert">{parsedRange.error}</p>
                )}
              </div>
            )}
          </div>

          {/* 份数 + 色彩 */}
          <div className="pdf-print-row-2">
            <div className="pdf-print-field">
              <span className="field-label">份数</span>
              <div className="pdf-copies-stepper">
                <button
                  type="button"
                  className="pdf-stepper-btn"
                  aria-label="减少份数"
                  disabled={copies <= 1}
                  onClick={() => handleCopiesChange(copies - 1)}
                >
                  <Minus size={12} />
                </button>
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={copies}
                  aria-label="打印份数"
                  onChange={(event) => handleCopiesChange(Number(event.target.value))}
                />
                <button
                  type="button"
                  className="pdf-stepper-btn"
                  aria-label="增加份数"
                  disabled={copies >= 99}
                  onClick={() => handleCopiesChange(copies + 1)}
                >
                  <Plus size={12} />
                </button>
              </div>
            </div>

            <div className="pdf-print-field">
              <span className="field-label">色彩</span>
              <div className="pdf-segment" role="group" aria-label="打印色彩">
                <button
                  type="button"
                  className={cn(colorMode === 'grayscale' && 'is-selected')}
                  aria-pressed={colorMode === 'grayscale'}
                  onClick={() => setColorMode('grayscale')}
                >
                  黑白
                </button>
                <button
                  type="button"
                  className={cn(colorMode === 'color' && 'is-selected')}
                  aria-pressed={colorMode === 'color'}
                  disabled={!colorSupported}
                  title={colorSupported ? '彩色打印' : '当前打印机仅支持黑白打印'}
                  onClick={() => setColorMode('color')}
                >
                  彩色
                </button>
              </div>
            </div>
          </div>
          {!colorSupported && (
            <p className="pdf-print-cap-note">当前打印机硬件仅支持黑白打印</p>
          )}

          {/* 双面打印 */}
          <div className="pdf-print-field">
            <span className="field-label">双面打印</span>
            <div className="pdf-segment is-three" role="group" aria-label="双面打印模式">
              <button
                type="button"
                className={cn(sides === 'one-sided' && 'is-selected')}
                aria-pressed={sides === 'one-sided'}
                onClick={() => setSides('one-sided')}
              >
                单面
              </button>
              <button
                type="button"
                className={cn(sides === 'two-sided-long-edge' && 'is-selected')}
                aria-pressed={sides === 'two-sided-long-edge'}
                disabled={!duplexSupported}
                title={duplexSupported ? '双面长边翻页' : '当前打印机不支持自动双面'}
                onClick={() => setSides('two-sided-long-edge')}
              >
                长边翻页
              </button>
              <button
                type="button"
                className={cn(sides === 'two-sided-short-edge' && 'is-selected')}
                aria-pressed={sides === 'two-sided-short-edge'}
                disabled={!duplexSupported}
                title={duplexSupported ? '双面短边翻页' : '当前打印机不支持自动双面'}
                onClick={() => setSides('two-sided-short-edge')}
              >
                短边翻页
              </button>
            </div>
            {!duplexSupported && (
              <p className="pdf-print-cap-note">当前打印机不支持硬件自动双面打印</p>
            )}
          </div>

          {/* 纸张尺寸（来自当前打印机真实支持的纸张列表） */}
          <div className="pdf-print-field">
            <div className="pdf-print-field-head">
              <span className="field-label">纸张尺寸</span>
              <span className="pdf-print-media-mm">{mediaSpec.mmLabel}</span>
            </div>
            <div className="pdf-print-media-chips" role="group" aria-label="纸张尺寸">
              {supportedMediaList.map((item) => (
                <button
                  key={item}
                  type="button"
                  className={cn('pdf-media-chip', media === item && 'is-selected')}
                  aria-pressed={media === item}
                  onClick={() => setMedia(item)}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>

          {/* 页面方向 */}
          <div className="pdf-print-field">
            <span className="field-label">页面方向</span>
            <div className="pdf-segment is-three" role="group" aria-label="页面方向">
              <button
                type="button"
                className={cn(orientation === 'auto' && 'is-selected')}
                aria-pressed={orientation === 'auto'}
                onClick={() => setOrientation('auto')}
              >
                自动
              </button>
              <button
                type="button"
                className={cn(orientation === 'portrait' && 'is-selected')}
                aria-pressed={orientation === 'portrait'}
                onClick={() => setOrientation('portrait')}
              >
                纵向
              </button>
              <button
                type="button"
                className={cn(orientation === 'landscape' && 'is-selected')}
                aria-pressed={orientation === 'landscape'}
                onClick={() => setOrientation('landscape')}
              >
                横向
              </button>
            </div>
          </div>

          {/* 适应纸张缩放 */}
          <div className="pdf-print-switch-row">
            <div>
              <strong>适应纸张缩放</strong>
              <span>自动缩放并居中落入可打印边距内</span>
            </div>
            <Switch.Root
              className="switch-root"
              checked={fitToPage}
              onCheckedChange={setFitToPage}
              aria-label="适应纸张缩放"
            >
              <Switch.Thumb className="switch-thumb" />
            </Switch.Root>
          </div>

          {submitError && (
            <div className="pdf-print-submit-error" role="alert">
              <CircleAlert size={13} />
              <span>{submitError}</span>
            </div>
          )}
        </section>
      </div>

      <div className="dialog-actions">
        <Button onClick={onClose} disabled={isBusySubmitting}>取消</Button>
        <Button
          variant="run"
          disabled={!canSubmit}
          onClick={() => void handleSubmit()}
        >
          {isBusySubmitting ? <LoaderCircle size={14} className="spin" /> : <Printer size={14} />}
          {isBusySubmitting ? '正在生成并发送打印…' : '开始打印'}
        </Button>
      </div>
    </Modal>
  )
}
