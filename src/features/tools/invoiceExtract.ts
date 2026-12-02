import type { PDFPageProxy } from 'pdfjs-dist'
import type { InvoiceSummary, MergeQueueItem } from './toolsModel'

export type ImageOcrFn = (bytes: Uint8Array) => Promise<string>

const INVOICE_KEYWORDS = /发票|价税合计|税额|开票日期|购\s*买\s*方|销\s*售\s*方|铁路电子客票|电子客票|航空运输电子客票|行程单|纳税人识别号|发票号码|发票代码/

const CN_DIGITS: Record<string, number> = {
  零: 0, 〇: 0, 壹: 1, 贰: 2, 叁: 3, 肆: 4, 伍: 5, 陆: 6, 柒: 7, 捌: 8, 玖: 9,
}

const CN_SMALL_UNITS: Record<string, number> = {
  拾: 10, 佰: 100, 仟: 1000,
}

function normalizeText(raw: string): string {
  return raw
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/￥/g, '¥')
    .replace(/\r\n?/g, '\n')
}

function parseAmountToCents(raw: string): number | null {
  const cleaned = raw.replace(/,/g, '').trim()
  if (!/^[+-]?\d+(?:\.\d{1,2})?$/.test(cleaned)) return null
  const value = Number.parseFloat(cleaned)
  if (!Number.isFinite(value) || Math.abs(value) > 1e9) return null
  return Math.round(value * 100)
}

/** 解析中文大写金额（如「壹拾肆元伍角捌分」→ 1458 分），用作 OCR 兜底。 */
export function parseChineseUpperAmount(text: string): number | null {
  const match = text.match(/([负-])?([零〇壹贰叁肆伍陆柒捌玖拾佰仟万亿]+(?:元|圆)(?:[零〇壹贰叁肆伍陆柒捌玖角分整正]*))/)
  if (!match) return null
  const negative = Boolean(match[1])
  const expr = match[2]
  const yuanIdx = expr.search(/[元圆]/)
  if (yuanIdx < 0) return null

  const intPart = expr.slice(0, yuanIdx)
  const decPart = expr.slice(yuanIdx + 1)

  let totalYuan = 0
  let section = 0
  let number = 0
  for (const ch of intPart) {
    if (ch in CN_DIGITS) {
      number = CN_DIGITS[ch]
    } else if (ch in CN_SMALL_UNITS) {
      const unit = CN_SMALL_UNITS[ch]
      section += (number === 0 && ch === '拾' ? 1 : number) * unit
      number = 0
    } else if (ch === '万') {
      section = (section + number) * 10000
      totalYuan += section
      section = 0
      number = 0
    } else if (ch === '亿') {
      section = (section + number) * 100000000
      totalYuan += section
      section = 0
      number = 0
    }
  }
  totalYuan += section + number

  let cents = 0
  const jiaoMatch = decPart.match(/([零〇壹贰叁肆伍陆柒捌玖])角/)
  if (jiaoMatch) cents += CN_DIGITS[jiaoMatch[1]] * 10
  const fenMatch = decPart.match(/([零〇壹贰叁肆伍陆柒捌玖])分/)
  if (fenMatch) cents += CN_DIGITS[fenMatch[1]]

  const totalCents = totalYuan * 100 + cents
  if (totalCents === 0) return null
  return negative ? -totalCents : totalCents
}

export interface PageInvoiceResult {
  isInvoice: boolean
  amountCents: number | null
}

/** 从单页发票文本中判定是否为发票并提取价税合计金额（分）。 */
export function parseInvoicePageText(rawText: string): PageInvoiceResult {
  const text = normalizeText(rawText)
  if (!text.trim()) return { isInvoice: false, amountCents: null }

  const isInvoice = INVOICE_KEYWORDS.test(text)
  if (!isInvoice) return { isInvoice: false, amountCents: null }

  // 销货清单附页通常不包含价税合计，不重复计为独立发票
  if (/销货清单|货物或应税劳务.*?清单/.test(text) && !/价\s*税\s*合\s*计/.test(text)) {
    return { isInvoice: false, amountCents: null }
  }

  // 1. 优先匹配「价税合计」后的「(小写)」或「¥」金额
  const jshjSmall = text.match(
    /价\s*税\s*合\s*计[\s\S]{0,90}?(?:小写[\s):]*|¥\s*)([+-]?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})|[+-]?\d+\.\d{1,2}|[+-]?\d{1,7})(?!\d)/,
  )
  if (jshjSmall) {
    const cents = parseAmountToCents(jshjSmall[1])
    if (cents !== null && cents !== 0) return { isInvoice: true, amountCents: cents }
  }

  // 2. 匹配「(小写) ¥123.45」
  const xiaoXie = text.match(
    /(?:\(\s*小\s*写\s*\)|小写)\s*:?\s*¥?\s*([+-]?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})|[+-]?\d+\.\d{1,2})/,
  )
  if (xiaoXie) {
    const cents = parseAmountToCents(xiaoXie[1])
    if (cents !== null && cents !== 0) return { isInvoice: true, amountCents: cents }
  }

  // 3. 匹配中文大写金额（如 壹拾肆元伍角捌分）
  const upperCents = parseChineseUpperAmount(text)
  if (upperCents !== null) {
    return { isInvoice: true, amountCents: upperCents }
  }

  // 4. 匹配「合计 / 票价 / 总计 / 实付」后的带小数金额
  const totalKeyword = text.match(
    /(?:价\s*税\s*合\s*计|总\s*计|票\s*价|实\s*付(?:金额)?|应付金额|合\s*计)[^\n\d]{0,16}¥?\s*([+-]?\d{1,3}(?:,\d{3})*\.\d{1,2}|[+-]?\d+\.\d{1,2})/,
  )
  if (totalKeyword) {
    const cents = parseAmountToCents(totalKeyword[1])
    if (cents !== null && cents !== 0) return { isInvoice: true, amountCents: cents }
  }

  // 5. 兜底：发票页中所有 ¥ 金额里，价税合计通常等于 金额 + 税额，取绝对值最大的一项
  const yenMatches = Array.from(text.matchAll(/¥\s*([+-]?\d{1,3}(?:,\d{3})*\.\d{1,2}|[+-]?\d+\.\d{1,2})/g))
  if (yenMatches.length > 0) {
    let bestCents: number | null = null
    for (const m of yenMatches) {
      const cents = parseAmountToCents(m[1])
      if (cents !== null && (bestCents === null || Math.abs(cents) > Math.abs(bestCents))) {
        bestCents = cents
      }
    }
    if (bestCents !== null && bestCents !== 0) {
      return { isInvoice: true, amountCents: bestCents }
    }
  }

  return { isInvoice: true, amountCents: null }
}

interface TextRun {
  str: string
  x: number
  y: number
}

function assemblePdfTextRuns(runs: TextRun[]): string {
  if (runs.length === 0) return ''
  runs.sort((a, b) => (b.y - a.y) || (a.x - b.x))
  const rows: { y: number; items: TextRun[] }[] = []
  for (const run of runs) {
    const last = rows[rows.length - 1]
    if (last && Math.abs(last.y - run.y) < 5) {
      last.items.push(run)
    } else {
      rows.push({ y: run.y, items: [run] })
    }
  }
  return rows
    .map((row) => row.items.sort((a, b) => a.x - b.x).map((r) => r.str).join(' '))
    .join('\n')
}

async function renderPdfPageToPng(
  page: PDFPageProxy,
  targetWidth = 1000,
): Promise<Uint8Array | null> {
  const base = page.getViewport({ scale: 1 })
  const scale = Math.max(0.5, Math.min(2.5, targetWidth / Math.max(1, base.width)))
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(viewport.width))
  canvas.height = Math.max(1, Math.round(viewport.height))
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvas, canvasContext: ctx, viewport }).promise
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) return null
  return new Uint8Array(await blob.arrayBuffer())
}

async function extractPdfSummary(bytes: Uint8Array, ocrFn?: ImageOcrFn): Promise<InvoiceSummary> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString()
  }
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const task = pdfjs.getDocument({ data: copy })
  const doc = await task.promise

  let invoiceCount = 0
  let totalCents = 0

  try {
    for (let pageNo = 1; pageNo <= doc.numPages; pageNo += 1) {
      const page = await doc.getPage(pageNo)
      const content = await page.getTextContent()
      const runs: TextRun[] = []
      for (const rawItem of content.items) {
        if ('str' in rawItem && rawItem.str.trim()) {
          const transform = rawItem.transform
          runs.push({ str: rawItem.str, x: transform[4] ?? 0, y: transform[5] ?? 0 })
        }
      }
      const pageText = assemblePdfTextRuns(runs)
      let parsed = parseInvoicePageText(pageText)

      // 若页面无文字层（扫描版 PDF）且在桌面端，自动调用 macOS Vision OCR 兜底
      if (parsed.amountCents === null && pageText.trim().length < 20 && ocrFn) {
        const pngBytes = await renderPdfPageToPng(page, 1100)
        if (pngBytes) {
          const ocrText = await ocrFn(pngBytes).catch(() => '')
          parsed = parseInvoicePageText(ocrText)
        }
      }

      page.cleanup()
      if (parsed.isInvoice && parsed.amountCents !== null) {
        invoiceCount += 1
        totalCents += parsed.amountCents
      }
    }
  } finally {
    await task.destroy().catch(() => undefined)
  }

  return invoiceCount > 0
    ? { status: 'recognized', invoiceCount, totalCents }
    : { status: 'unrecognized', invoiceCount: 0, totalCents: 0 }
}

async function extractOfdSummary(
  pages: { bytes: Uint8Array; text: string }[],
  ocrFn?: ImageOcrFn,
): Promise<InvoiceSummary> {
  let invoiceCount = 0
  let totalCents = 0

  for (const page of pages) {
    let parsed = parseInvoicePageText(page.text)
    // 部分 OFD 使用矢量轮廓绘制金额数字而非 TextObject，桌面端自动调用 Vision OCR 补识别
    if (parsed.amountCents === null && ocrFn) {
      const ocrText = await ocrFn(page.bytes).catch(() => '')
      parsed = parseInvoicePageText(ocrText)
    }
    if (parsed.isInvoice && parsed.amountCents !== null) {
      invoiceCount += 1
      totalCents += parsed.amountCents
    }
  }

  return invoiceCount > 0
    ? { status: 'recognized', invoiceCount, totalCents }
    : { status: 'unrecognized', invoiceCount: 0, totalCents: 0 }
}

async function extractImageSummary(bytes: Uint8Array, ocrFn?: ImageOcrFn): Promise<InvoiceSummary> {
  if (!ocrFn) {
    return { status: 'unrecognized', invoiceCount: 0, totalCents: 0 }
  }
  const ocrText = await ocrFn(bytes).catch(() => '')
  const parsed = parseInvoicePageText(ocrText)
  if (parsed.isInvoice && parsed.amountCents !== null) {
    return { status: 'recognized', invoiceCount: 1, totalCents: parsed.amountCents }
  }
  return { status: 'unrecognized', invoiceCount: 0, totalCents: 0 }
}

/** 识别单个队列项（PDF / OFD / 图片）中的发票张数与合计金额。 */
export async function extractItemInvoiceSummary(
  item: MergeQueueItem,
  ocrFn?: ImageOcrFn,
): Promise<InvoiceSummary> {
  try {
    if (item.kind === 'pdf') return await extractPdfSummary(item.bytes, ocrFn)
    if (item.kind === 'ofd') return await extractOfdSummary(item.pages, ocrFn)
    return await extractImageSummary(item.bytes, ocrFn)
  } catch {
    return { status: 'unrecognized', invoiceCount: 0, totalCents: 0 }
  }
}

export function formatYuan(cents: number): string {
  return (cents / 100).toFixed(2)
}
