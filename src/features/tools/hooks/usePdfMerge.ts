import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AppBackend, PrinterCapabilities, PrinterInfo, PrintPdfOptions } from '../../../lib/backend'
import type { Notify } from '../../../types'
import { extractItemInvoiceSummary } from '../invoiceExtract'
import { computeFileFingerprint, mergeItemsToPdf, readImageEntry, readOfdEntry, readPdfEntry } from '../pdfMerge'
import { renderPdfPreviewPages, type PreviewPageItem } from '../pdfPreview'
import {
  detectInputKind,
  normalizePdfFileName,
  type ImageMarginMode,
  type MergeQueueItem,
} from '../toolsModel'

function nextItemId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `pdf-item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function revokeItemPreview(item: MergeQueueItem) {
  if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
}

function revokePreviewPages(pages: PreviewPageItem[]) {
  pages.forEach((page) => URL.revokeObjectURL(page.imageUrl))
}

function downloadBlob(bytes: Uint8Array, fileName: string) {
  const safeCopy = new Uint8Array(bytes.byteLength)
  safeCopy.set(bytes)
  const blob = new Blob([safeCopy], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function triggerBrowserPdfPrint(bytes: Uint8Array) {
  const safeCopy = new Uint8Array(bytes.byteLength)
  safeCopy.set(bytes)
  const blob = new Blob([safeCopy], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const iframe = document.createElement('iframe')
  iframe.style.position = 'fixed'
  iframe.style.right = '0'
  iframe.style.bottom = '0'
  iframe.style.width = '0'
  iframe.style.height = '0'
  iframe.style.border = '0'
  iframe.src = url
  const cleanup = () => {
    window.setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe)
      URL.revokeObjectURL(url)
    }, 1500)
  }
  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus()
      iframe.contentWindow?.print()
    } finally {
      cleanup()
    }
  }
  document.body.appendChild(iframe)
}

export interface UsePdfMergeOptions {
  backend?: AppBackend
  notify: Notify
}

/** 管理 PDF/OFD/图片合并队列、实时预览生成、方向排版选项与本地导出。 */
export function usePdfMerge({ backend, notify }: UsePdfMergeOptions) {
  const [items, setItems] = useState<MergeQueueItem[]>([])
  const [outputName, setOutputName] = useState('合并文档.pdf')
  const [marginMode, setMarginMode] = useState<ImageMarginMode>('standard')
  const [readingFiles, setReadingFiles] = useState(false)
  const [merging, setMerging] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [lastSavedPath, setLastSavedPath] = useState<string | null>(null)

  const [previewBytes, setPreviewBytes] = useState<Uint8Array | null>(null)
  const [previewPages, setPreviewPages] = useState<PreviewPageItem[]>([])
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [previewEnabled, setPreviewEnabled] = useState(false)

  const itemsRef = useRef<MergeQueueItem[]>([])
  itemsRef.current = items
  const previewPagesRef = useRef<PreviewPageItem[]>([])
  previewPagesRef.current = previewPages
  const mountedRef = useRef(true)
  const previewDirtyRef = useRef(true)
  const lastPreviewSignatureRef = useRef('')
  const recognizingIdsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      itemsRef.current.forEach(revokeItemPreview)
      revokePreviewPages(previewPagesRef.current)
    }
  }, [])

  // 后台异步识别新增文件的发票张数与合计金额，不阻塞主界面交互与拖动排序
  useEffect(() => {
    const pending = items.filter(
      (item) => item.invoice.status === 'pending' && !recognizingIdsRef.current.has(item.id),
    )
    if (pending.length === 0) return

    pending.forEach((item) => recognizingIdsRef.current.add(item.id))
    const ocrFn = backend ? backend.ocrImageText : undefined

    const run = async () => {
      for (const item of pending) {
        if (!mountedRef.current) return
        const summary = await extractItemInvoiceSummary(item, ocrFn)
        recognizingIdsRef.current.delete(item.id)
        if (!mountedRef.current) return
        setItems((prev) => prev.map((entry) => (
          entry.id === item.id ? { ...entry, invoice: summary } : entry
        )))
      }
    }
    void run()
  }, [items, backend])

  const previewSignature = useMemo(
    () => `${marginMode}:${items.map((item) => item.id).join(',')}`,
    [items, marginMode],
  )

  // 仅当实时预览抽屉打开且排序/内容/边距变化时执行合成与光栅化，且不受后台 OCR 状态变更打断
  useEffect(() => {
    const currentItems = itemsRef.current
    if (currentItems.length === 0) {
      previewDirtyRef.current = true
      lastPreviewSignatureRef.current = ''
      setPreviewBytes(null)
      setPreviewError(null)
      setPreviewLoading(false)
      setPreviewPages((prev) => {
        revokePreviewPages(prev)
        return []
      })
      return
    }
    if (previewSignature !== lastPreviewSignatureRef.current) {
      previewDirtyRef.current = true
    }
    if (!previewEnabled) return
    if (!previewDirtyRef.current && previewPagesRef.current.length > 0) return

    let cancelled = false
    const controller = new AbortController()
    const targetSignature = previewSignature
    setPreviewLoading(true)
    setPreviewError(null)

    const timer = window.setTimeout(async () => {
      try {
        const snapshot = itemsRef.current
        if (snapshot.length === 0 || cancelled || !mountedRef.current) return
        const { bytes } = await mergeItemsToPdf(snapshot, marginMode)
        if (cancelled || !mountedRef.current) return
        const pages = await renderPdfPreviewPages(bytes, 420, controller.signal)
        if (cancelled || !mountedRef.current) {
          revokePreviewPages(pages)
          return
        }
        setPreviewBytes(bytes)
        setPreviewPages((prev) => {
          revokePreviewPages(prev)
          return pages
        })
        previewDirtyRef.current = false
        lastPreviewSignatureRef.current = targetSignature
      } catch (error) {
        if (cancelled || !mountedRef.current) return
        if (error instanceof DOMException && error.name === 'AbortError') return
        setPreviewError(error instanceof Error ? error.message : String(error))
      } finally {
        if (!cancelled && mountedRef.current) setPreviewLoading(false)
      }
    }, 60)

    return () => {
      cancelled = true
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [marginMode, previewEnabled, previewSignature])

  const addFiles = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList)
    if (files.length === 0) return

    setReadingFiles(true)
    setErrorMessage(null)
    const seenFingerprints = new Set(itemsRef.current.map((item) => item.fingerprint))
    const added: MergeQueueItem[] = []
    const failures: string[] = []
    let skippedDuplicates = 0

    for (const file of files) {
      const kind = detectInputKind(file)
      if (!kind) {
        failures.push(`不支持的文件格式：${file.name}`)
        continue
      }
      try {
        const bytes = new Uint8Array(await file.arrayBuffer())
        if (bytes.length === 0) {
          failures.push(`文件「${file.name}」为空`)
          continue
        }
        const fingerprint = await computeFileFingerprint(bytes)
        if (seenFingerprints.has(fingerprint)) {
          skippedDuplicates += 1
          continue
        }
        seenFingerprints.add(fingerprint)

        const id = nextItemId()
        const entry = kind === 'pdf'
          ? await readPdfEntry(file, id, bytes, fingerprint)
          : kind === 'ofd'
            ? await readOfdEntry(file, id, bytes, fingerprint)
            : await readImageEntry(file, id, bytes, fingerprint)
        if (!mountedRef.current) {
          revokeItemPreview(entry)
          return
        }
        added.push(entry)
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error))
      }
    }

    if (!mountedRef.current) {
      added.forEach(revokeItemPreview)
      return
    }

    if (added.length > 0) {
      setItems((prev) => [...prev, ...added])
      setLastSavedPath(null)
    }
    if (skippedDuplicates > 0) {
      notify('已自动过滤重复文件', `跳过 ${skippedDuplicates} 个已存在的相同文件`)
    }
    if (failures.length > 0) {
      const summary = failures.slice(0, 3).join('；')
      setErrorMessage(failures.length > 3 ? `${summary}（另有 ${failures.length - 3} 个文件失败）` : summary)
      notify('部分文件未加入', summary)
    }
    setReadingFiles(false)
  }, [notify])

  const addNativePaths = useCallback(async (paths: string[]) => {
    if (!backend || paths.length === 0) return
    setReadingFiles(true)
    setErrorMessage(null)
    try {
      const files = await backend.readToolFiles(paths)
      if (!mountedRef.current) return
      if (files.length === 0) {
        setReadingFiles(false)
        return
      }
      await addFiles(files)
    } catch (error) {
      if (!mountedRef.current) return
      const message = error instanceof Error ? error.message : String(error)
      setErrorMessage(message)
      notify('读取拖放文件失败', message)
      setReadingFiles(false)
    }
  }, [addFiles, backend, notify])

  const removeItem = useCallback((id: string) => {
    setItems((prev) => {
      const target = prev.find((item) => item.id === id)
      if (target) revokeItemPreview(target)
      return prev.filter((item) => item.id !== id)
    })
    setLastSavedPath(null)
  }, [])

  const clearItems = useCallback(() => {
    setItems((prev) => {
      prev.forEach(revokeItemPreview)
      return []
    })
    setErrorMessage(null)
    setLastSavedPath(null)
  }, [])

  const moveItem = useCallback((index: number, delta: -1 | 1) => {
    setItems((prev) => {
      const nextIndex = index + delta
      if (index < 0 || index >= prev.length || nextIndex < 0 || nextIndex >= prev.length) return prev
      const copy = [...prev]
      const [item] = copy.splice(index, 1)
      copy.splice(nextIndex, 0, item)
      return copy
    })
    setLastSavedPath(null)
  }, [])

  const reorderItems = useCallback((fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex) return
    setItems((prev) => {
      if (fromIndex < 0 || fromIndex >= prev.length || toIndex < 0 || toIndex >= prev.length) return prev
      const copy = [...prev]
      const [moved] = copy.splice(fromIndex, 1)
      copy.splice(toIndex, 0, moved)
      return copy
    })
    setLastSavedPath(null)
  }, [])

  const reorderById = useCallback((draggedId: string, targetId: string) => {
    if (draggedId === targetId) return
    setItems((prev) => {
      const fromIndex = prev.findIndex((item) => item.id === draggedId)
      const toIndex = prev.findIndex((item) => item.id === targetId)
      if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return prev
      const copy = [...prev]
      const [moved] = copy.splice(fromIndex, 1)
      copy.splice(toIndex, 0, moved)
      return copy
    })
    setLastSavedPath(null)
  }, [])

  const sortByName = useCallback(() => {
    setItems((prev) => [...prev].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true })))
    setLastSavedPath(null)
  }, [])

  const sortByAmount = useCallback((direction: 'asc' | 'desc') => {
    setItems((prev) => [...prev].sort((a, b) => {
      const aOk = a.invoice.status === 'recognized'
      const bOk = b.invoice.status === 'recognized'
      if (aOk !== bOk) return aOk ? -1 : 1
      if (aOk && bOk && a.invoice.totalCents !== b.invoice.totalCents) {
        return direction === 'asc'
          ? a.invoice.totalCents - b.invoice.totalCents
          : b.invoice.totalCents - a.invoice.totalCents
      }
      return a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
    }))
    setLastSavedPath(null)
  }, [])

  const clearError = useCallback(() => {
    setErrorMessage(null)
  }, [])

  const stats = useMemo(() => {
    let pdfCount = 0
    let ofdCount = 0
    let imageCount = 0
    let totalPages = 0
    let totalBytes = 0
    let invoiceCount = 0
    let totalCents = 0
    let pendingInvoiceFiles = 0
    let unrecognizedInvoiceFiles = 0
    for (const item of items) {
      totalBytes += item.size
      if (item.kind === 'pdf') {
        pdfCount += 1
        totalPages += item.pageCount
      } else if (item.kind === 'ofd') {
        ofdCount += 1
        totalPages += item.pageCount
      } else {
        imageCount += 1
        totalPages += 1
      }
      if (item.invoice.status === 'pending') {
        pendingInvoiceFiles += 1
      } else if (item.invoice.status === 'recognized') {
        invoiceCount += item.invoice.invoiceCount
        totalCents += item.invoice.totalCents
      } else {
        unrecognizedInvoiceFiles += 1
      }
    }
    return {
      pdfCount,
      ofdCount,
      imageCount,
      totalPages,
      totalBytes,
      invoiceCount,
      totalCents,
      pendingInvoiceFiles,
      unrecognizedInvoiceFiles,
    }
  }, [items])

  const mergeAndExport = useCallback(async () => {
    if (items.length === 0 || merging || readingFiles) return
    const fileName = normalizePdfFileName(outputName)
    setMerging(true)
    setErrorMessage(null)
    try {
      let bytes = !previewDirtyRef.current && previewBytes ? previewBytes : null
      const totalPages = stats.totalPages
      if (!bytes) {
        const merged = await mergeItemsToPdf(items, marginMode)
        if (!mountedRef.current) return
        bytes = merged.bytes
        setPreviewBytes(bytes)
        previewDirtyRef.current = false
      }
      if (backend) {
        const savedPath = await backend.savePdfFile(fileName, bytes)
        if (!mountedRef.current) return
        if (savedPath) {
          setLastSavedPath(savedPath)
          notify('PDF 合并完成', `共 ${totalPages} 页，已保存至 ${savedPath}`)
        }
      } else {
        downloadBlob(bytes, fileName)
        notify('PDF 合并完成', `共 ${totalPages} 页，已触发浏览器下载 ${fileName}`)
      }
    } catch (error) {
      if (!mountedRef.current) return
      const message = error instanceof Error ? error.message : String(error)
      setErrorMessage(message)
      notify('PDF 合并失败', message)
    } finally {
      if (mountedRef.current) setMerging(false)
    }
  }, [backend, items, marginMode, merging, notify, outputName, previewBytes, readingFiles, stats.totalPages])

  const listPrinters = useCallback(async (): Promise<PrinterInfo[]> => {
    if (!backend) return []
    return backend.listPrinters()
  }, [backend])

  const getPrinterCapabilities = useCallback(async (printer: string): Promise<PrinterCapabilities | null> => {
    if (!backend) return null
    return backend.getPrinterCapabilities(printer)
  }, [backend])

  const printMergedPdf = useCallback(async (
    options: PrintPdfOptions,
    prebuiltPdfBytes?: Uint8Array | null,
  ): Promise<boolean> => {
    if (items.length === 0 || printing || readingFiles) return false
    setPrinting(true)
    setErrorMessage(null)
    try {
      let bytes = prebuiltPdfBytes ?? (!previewDirtyRef.current && previewBytes ? previewBytes : null)
      if (!bytes) {
        const merged = await mergeItemsToPdf(items, marginMode)
        if (!mountedRef.current) return false
        bytes = merged.bytes
        setPreviewBytes(bytes)
        previewDirtyRef.current = false
        lastPreviewSignatureRef.current = previewSignature
      }
      if (backend) {
        const summary = await backend.printPdf(bytes, options)
        if (!mountedRef.current) return false
        notify('已发送至打印机', summary)
      } else {
        triggerBrowserPdfPrint(bytes)
        notify('已打开浏览器打印', '浏览器模式下由系统打印对话框处理后续参数')
      }
      return true
    } catch (error) {
      if (!mountedRef.current) return false
      const message = error instanceof Error ? error.message : String(error)
      notify('打印失败', message)
      throw error
    } finally {
      if (mountedRef.current) setPrinting(false)
    }
  }, [backend, items, marginMode, notify, previewBytes, previewSignature, printing, readingFiles])

  const revealSavedFile = useCallback(async () => {
    if (!backend || !lastSavedPath) return
    try {
      await backend.openFile(lastSavedPath)
    } catch (error) {
      notify('无法打开文件所在位置', String(error))
    }
  }, [backend, lastSavedPath, notify])

  return {
    items,
    outputName,
    setOutputName,
    marginMode,
    setMarginMode,
    readingFiles,
    merging,
    printing,
    errorMessage,
    lastSavedPath,
    stats,
    previewBytes,
    previewPages,
    previewLoading,
    previewError,
    setPreviewEnabled,
    addFiles,
    addNativePaths,
    removeItem,
    clearItems,
    moveItem,
    reorderItems,
    reorderById,
    sortByName,
    sortByAmount,
    clearError,
    mergeAndExport,
    listPrinters,
    getPrinterCapabilities,
    printMergedPdf,
    revealSavedFile,
  }
}
