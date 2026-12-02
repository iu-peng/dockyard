import type { PageOrientation } from './toolsModel'

export interface PreviewPageItem {
  pageNumber: number
  widthPt: number
  heightPt: number
  orientation: PageOrientation
  imageUrl: string
}

let workerConfigured = false

async function getPdfJs() {
  // 使用 legacy 构建以内置 Map.prototype.getOrInsertComputed 等 polyfill，兼容 macOS WKWebView
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  if (!workerConfigured) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString()
    workerConfigured = true
  }
  return pdfjs
}

function canvasToObjectUrl(canvas: HTMLCanvasElement): Promise<string> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(URL.createObjectURL(blob))
        } else {
          reject(new Error('预览页面编码失败'))
        }
      },
      'image/png',
    )
  })
}

/** 将合并后的 PDF 字节逐页光栅化为实时预览图片 URL（调用方负责释放 object URL）。 */
export async function renderPdfPreviewPages(
  pdfBytes: Uint8Array,
  targetCssWidth = 340,
  signal?: AbortSignal,
): Promise<PreviewPageItem[]> {
  const pdfjs = await getPdfJs()
  const dataCopy = new Uint8Array(pdfBytes.byteLength)
  dataCopy.set(pdfBytes)
  const task = pdfjs.getDocument({ data: dataCopy })
  const doc = await task.promise
  const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1)
  const result: PreviewPageItem[] = []

  try {
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      if (signal?.aborted) {
        throw new DOMException('Preview cancelled', 'AbortError')
      }
      const page = await doc.getPage(pageNumber)
      const baseViewport = page.getViewport({ scale: 1 })
      const scale = Math.max(0.2, (targetCssWidth * dpr) / Math.max(1, baseViewport.width))
      const viewport = page.getViewport({ scale })

      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(viewport.width))
      canvas.height = Math.max(1, Math.round(viewport.height))
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('无法创建 PDF 预览画布')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)

      await page.render({ canvas, canvasContext: ctx, viewport }).promise
      page.cleanup()

      if (signal?.aborted) {
        throw new DOMException('Preview cancelled', 'AbortError')
      }

      const imageUrl = await canvasToObjectUrl(canvas)
      result.push({
        pageNumber,
        widthPt: baseViewport.width,
        heightPt: baseViewport.height,
        orientation: baseViewport.width > baseViewport.height ? 'landscape' : 'portrait',
        imageUrl,
      })
    }
    return result
  } catch (error) {
    result.forEach((item) => URL.revokeObjectURL(item.imageUrl))
    throw error
  } finally {
    await task.destroy().catch(() => undefined)
  }
}

/** 渲染单页高清大图用于放大预览弹窗。 */
export async function renderPdfSinglePage(
  pdfBytes: Uint8Array,
  pageNumber: number,
  targetCssWidth = 760,
): Promise<string> {
  const pdfjs = await getPdfJs()
  const dataCopy = new Uint8Array(pdfBytes.byteLength)
  dataCopy.set(pdfBytes)
  const task = pdfjs.getDocument({ data: dataCopy })
  const doc = await task.promise
  try {
    const safePage = Math.min(doc.numPages, Math.max(1, pageNumber))
    const page = await doc.getPage(safePage)
    const baseViewport = page.getViewport({ scale: 1 })
    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1)
    const scale = Math.max(0.4, (targetCssWidth * dpr) / Math.max(1, baseViewport.width))
    const viewport = page.getViewport({ scale })

    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(viewport.width))
    canvas.height = Math.max(1, Math.round(viewport.height))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法创建 PDF 放大预览画布')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)

    await page.render({ canvas, canvasContext: ctx, viewport }).promise
    page.cleanup()
    return await canvasToObjectUrl(canvas)
  } finally {
    await task.destroy().catch(() => undefined)
  }
}
