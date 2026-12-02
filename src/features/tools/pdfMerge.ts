import { renderOfdToPngPages } from './ofdConvert'
import { renderPdfSinglePage } from './pdfPreview'
import {
  computeA4Placement,
  fileExtension,
  PENDING_INVOICE_SUMMARY,
  type ImageMarginMode,
  type MergeImageEntry,
  type MergeOfdEntry,
  type MergePdfEntry,
  type MergeQueueItem,
} from './toolsModel'

function isPngMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
}

function isJpegMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
}

/** 读取 JPEG EXIF Orientation 标签（1..8），找不到时返回 1。 */
export function readJpegExifOrientation(bytes: Uint8Array): number {
  if (!isJpegMagic(bytes)) return 1
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 2
  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset, false)
    offset += 2
    if (marker === 0xffe1) {
      if (offset + 8 > view.byteLength) return 1
      const exifHeader = view.getUint32(offset + 2, false)
      if (exifHeader !== 0x45786966) return 1 // "Exif"
      const tiffStart = offset + 8
      if (tiffStart + 8 > view.byteLength) return 1
      const byteOrder = view.getUint16(tiffStart, false)
      const littleEndian = byteOrder === 0x4949
      if (!littleEndian && byteOrder !== 0x4d4d) return 1
      const ifdOffset = view.getUint32(tiffStart + 4, littleEndian)
      const dirStart = tiffStart + ifdOffset
      if (dirStart + 2 > view.byteLength) return 1
      const entries = view.getUint16(dirStart, littleEndian)
      for (let i = 0; i < entries; i += 1) {
        const entryOffset = dirStart + 2 + i * 12
        if (entryOffset + 12 > view.byteLength) break
        if (view.getUint16(entryOffset, littleEndian) === 0x0112) {
          return view.getUint16(entryOffset + 8, littleEndian) || 1
        }
      }
      return 1
    }
    if ((marker & 0xff00) !== 0xff00 || marker === 0xffda || marker === 0xffd9) break
    if (offset + 2 > view.byteLength) break
    const segmentLength = view.getUint16(offset, false)
    if (segmentLength < 2) break
    offset += segmentLength
  }
  return 1
}

async function decodeImageDimensions(file: File): Promise<{ width: number; height: number }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      const width = bitmap.width
      const height = bitmap.height
      bitmap.close()
      if (width > 0 && height > 0) return { width, height }
    } catch {
      // SVG 等格式回退到 <img> 解码
    }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      const width = img.naturalWidth || img.width || 1200
      const height = img.naturalHeight || img.height || 900
      URL.revokeObjectURL(url)
      resolve({ width, height })
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error(`无法解析图片「${file.name}」，请确认格式受支持`))
    }
    img.src = url
  })
}

async function rasterizeOrientedImage(
  bytes: Uint8Array,
  mime: string,
  targetMime: 'image/png' | 'image/jpeg',
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const safeCopy = new Uint8Array(bytes.byteLength)
  safeCopy.set(bytes)
  const blob = new Blob([safeCopy], { type: mime || 'image/png' })
  let source: CanvasImageSource
  let width: number
  let height: number
  let cleanup: () => void = () => {}

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' })
      source = bitmap
      width = bitmap.width
      height = bitmap.height
      cleanup = () => bitmap.close()
    } catch {
      const loaded = await loadImageElement(blob)
      source = loaded.img
      width = loaded.width
      height = loaded.height
      cleanup = loaded.cleanup
    }
  } else {
    const loaded = await loadImageElement(blob)
    source = loaded.img
    width = loaded.width
    height = loaded.height
    cleanup = loaded.cleanup
  }

  try {
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, width)
    canvas.height = Math.max(1, height)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法创建图像画布进行格式转换')
    if (targetMime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
    const encoded = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error('图片编码失败'))),
        targetMime,
        targetMime === 'image/jpeg' ? 0.92 : undefined,
      )
    })
    const buffer = await encoded.arrayBuffer()
    return { bytes: new Uint8Array(buffer), width: canvas.width, height: canvas.height }
  } finally {
    cleanup()
  }
}

function loadImageElement(blob: Blob): Promise<{
  img: HTMLImageElement
  width: number
  height: number
  cleanup: () => void
}> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      resolve({
        img,
        width: img.naturalWidth || img.width || 1200,
        height: img.naturalHeight || img.height || 900,
        cleanup: () => URL.revokeObjectURL(url),
      })
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('图片解码失败'))
    }
    img.src = url
  })
}

/** 计算文件内容指纹用于同文件去重（优先 WebCrypto SHA-256，毫秒级完成）。 */
export async function computeFileFingerprint(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const copy = new Uint8Array(bytes.byteLength)
      copy.set(bytes)
      const digest = await crypto.subtle.digest('SHA-256', copy)
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
      return `${bytes.byteLength}:${hex}`
    } catch {
      // 回退到首尾抽样指纹
    }
  }
  const head = Array.from(bytes.subarray(0, 32)).join(',')
  const tail = Array.from(bytes.subarray(Math.max(0, bytes.byteLength - 32))).join(',')
  return `${bytes.byteLength}:${head}:${tail}`
}

/** 读取并解析单个 PDF 文件的元信息（不修改原文件）。 */
export async function readPdfEntry(file: File, id: string, bytesOverride?: Uint8Array, fingerprintOverride?: string): Promise<MergePdfEntry> {
  const bytes = bytesOverride ?? new Uint8Array(await file.arrayBuffer())
  if (bytes.length === 0) throw new Error(`PDF 文件「${file.name}」为空`)
  const fingerprint = fingerprintOverride ?? await computeFileFingerprint(bytes)
  const { PDFDocument } = await import('pdf-lib')
  try {
    const doc = await PDFDocument.load(bytes)
    const pageCount = doc.getPageCount()
    if (pageCount <= 0) throw new Error(`PDF 文件「${file.name}」没有有效页面`)
    const previewUrl = await renderPdfSinglePage(bytes, 1, 240).catch(() => undefined)
    return {
      id,
      fingerprint,
      kind: 'pdf',
      name: file.name,
      size: file.size || bytes.byteLength,
      bytes,
      pageCount,
      previewUrl,
      invoice: PENDING_INVOICE_SUMMARY,
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    if (/encrypt/i.test(detail)) {
      throw new Error(`PDF「${file.name}」受密码加密保护，请先解除密码后再合并`)
    }
    throw new Error(`无法读取 PDF「${file.name}」：${detail}`)
  }
}

/** 读取并解析单个图片文件的视觉尺寸与方向，生成队列项。 */
export async function readImageEntry(file: File, id: string, bytesOverride?: Uint8Array, fingerprintOverride?: string): Promise<MergeImageEntry> {
  const bytes = bytesOverride ?? new Uint8Array(await file.arrayBuffer())
  if (bytes.length === 0) throw new Error(`图片文件「${file.name}」为空`)
  const fingerprint = fingerprintOverride ?? await computeFileFingerprint(bytes)
  const { width, height } = await decodeImageDimensions(file)
  const ext = fileExtension(file.name)
  const isPng = isPngMagic(bytes)
  const isJpeg = isJpegMagic(bytes)
  const exifOrientation = isJpeg ? readJpegExifOrientation(bytes) : 1
  // 只有未旋转的原生 PNG/JPEG 直接无损嵌入；其余格式或带 EXIF 旋转的图片在合并时转正并编码
  const needsRasterize = !(isPng || (isJpeg && exifOrientation === 1))
  const mime = file.type || (ext === 'svg' ? 'image/svg+xml' : `image/${ext || 'png'}`)
  const previewUrl = URL.createObjectURL(file)
  return {
    id,
    fingerprint,
    kind: 'image',
    name: file.name,
    size: file.size || bytes.byteLength,
    bytes,
    mime,
    width,
    height,
    orientation: width > height ? 'landscape' : 'portrait',
    previewUrl,
    needsRasterize,
    invoice: PENDING_INVOICE_SUMMARY,
  }
}

/** 读取并解析 OFD 文件页面，生成缩略图与可合并页面列表。 */
export async function readOfdEntry(file: File, id: string, bytesOverride?: Uint8Array, fingerprintOverride?: string): Promise<MergeOfdEntry> {
  const bytes = bytesOverride ?? new Uint8Array(await file.arrayBuffer())
  if (bytes.length === 0) throw new Error(`OFD 文件「${file.name}」为空`)
  const fingerprint = fingerprintOverride ?? await computeFileFingerprint(bytes)
  const pages = await renderOfdToPngPages(bytes, file.name)
  const first = pages[0]
  const firstCopy = new Uint8Array(first.bytes.byteLength)
  firstCopy.set(first.bytes)
  const previewUrl = URL.createObjectURL(new Blob([firstCopy], { type: 'image/png' }))
  return {
    id,
    fingerprint,
    kind: 'ofd',
    name: file.name,
    size: file.size || bytes.byteLength,
    pages,
    pageCount: pages.length,
    orientation: first.orientation,
    previewUrl,
    invoice: PENDING_INVOICE_SUMMARY,
  }
}

/** 将队列中的单页/多页 PDF、OFD 与图片按顺序合并为单个 PDF 字节数组。 */
export async function mergeItemsToPdf(
  items: MergeQueueItem[],
  marginMode: ImageMarginMode,
): Promise<{ bytes: Uint8Array; totalPages: number }> {
  if (items.length === 0) throw new Error('请至少添加一个 PDF、OFD 或图片文件')
  const { PDFDocument } = await import('pdf-lib')
  const target = await PDFDocument.create()
  let totalPages = 0

  for (const item of items) {
    if (item.kind === 'pdf') {
      const source = await PDFDocument.load(item.bytes)
      const copied = await target.copyPages(source, source.getPageIndices())
      for (const page of copied) {
        target.addPage(page)
      }
      totalPages += copied.length
      continue
    }

    if (item.kind === 'ofd') {
      for (const ofdPage of item.pages) {
        const embedded = await target.embedPng(ofdPage.bytes)
        const placement = computeA4Placement(ofdPage.width, ofdPage.height, marginMode)
        const page = target.addPage([placement.pageWidth, placement.pageHeight])
        page.drawImage(embedded, {
          x: placement.x,
          y: placement.y,
          width: placement.drawWidth,
          height: placement.drawHeight,
        })
        totalPages += 1
      }
      continue
    }

    let embedWidth = item.width
    let embedHeight = item.height
    let embeddedImage
    if (!item.needsRasterize && isPngMagic(item.bytes)) {
      embeddedImage = await target.embedPng(item.bytes)
    } else if (!item.needsRasterize && isJpegMagic(item.bytes)) {
      embeddedImage = await target.embedJpg(item.bytes)
    } else {
      const targetMime = isJpegMagic(item.bytes) ? 'image/jpeg' : 'image/png'
      const rasterized = await rasterizeOrientedImage(item.bytes, item.mime, targetMime)
      embedWidth = rasterized.width
      embedHeight = rasterized.height
      embeddedImage = targetMime === 'image/jpeg'
        ? await target.embedJpg(rasterized.bytes)
        : await target.embedPng(rasterized.bytes)
    }

    const placement = computeA4Placement(embedWidth, embedHeight, marginMode)
    const page = target.addPage([placement.pageWidth, placement.pageHeight])
    page.drawImage(embeddedImage, {
      x: placement.x,
      y: placement.y,
      width: placement.drawWidth,
      height: placement.drawHeight,
    })
    totalPages += 1
  }

  const bytes = await target.save()
  return { bytes, totalPages }
}
