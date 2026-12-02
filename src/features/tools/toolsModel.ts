export type ToolId = 'pdf-merge'

export interface ToolDescriptor {
  id: ToolId
  name: string
  description: string
  badge: string
}

/** 工具集注册表：新增本地工具时在此追加条目。 */
export const TOOL_ITEMS: ToolDescriptor[] = [
  {
    id: 'pdf-merge',
    name: 'PDF 合并',
    description: '单页/多页 PDF、OFD 与图片混排合并，支持实时预览与 A4 自动方向',
    badge: '本地处理',
  },
]

export type ImageMarginMode = 'standard' | 'full'

export type PageOrientation = 'portrait' | 'landscape'

export interface InvoiceSummary {
  status: 'pending' | 'recognized' | 'unrecognized'
  invoiceCount: number
  totalCents: number
}

export const PENDING_INVOICE_SUMMARY: InvoiceSummary = {
  status: 'pending',
  invoiceCount: 0,
  totalCents: 0,
}

export interface MergePdfEntry {
  id: string
  fingerprint: string
  kind: 'pdf'
  name: string
  size: number
  bytes: Uint8Array
  pageCount: number
  previewUrl?: string
  invoice: InvoiceSummary
}

export interface MergeImageEntry {
  id: string
  fingerprint: string
  kind: 'image'
  name: string
  size: number
  bytes: Uint8Array
  mime: string
  width: number
  height: number
  orientation: PageOrientation
  previewUrl: string
  needsRasterize: boolean
  invoice: InvoiceSummary
}

export interface OfdPageEntry {
  bytes: Uint8Array
  width: number
  height: number
  orientation: PageOrientation
  text: string
}

export interface MergeOfdEntry {
  id: string
  fingerprint: string
  kind: 'ofd'
  name: string
  size: number
  pages: OfdPageEntry[]
  pageCount: number
  orientation: PageOrientation
  previewUrl: string
  invoice: InvoiceSummary
}

export type MergeQueueItem = MergePdfEntry | MergeImageEntry | MergeOfdEntry

export interface A4Placement {
  orientation: PageOrientation
  pageWidth: number
  pageHeight: number
  x: number
  y: number
  drawWidth: number
  drawHeight: number
}

/** PDF 标准点尺寸（72 pt = 1 inch），对应 A4 纸张。 */
export const A4_SHORT_PT = 595.28
export const A4_LONG_PT = 841.89
export const STANDARD_MARGIN_PT = 24

const IMAGE_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'jpe', 'jfif', 'webp', 'gif', 'bmp', 'avif', 'svg',
])

/** 根据图片长宽比决定 A4 页面方向与等比居中绘制矩形。 */
export function computeA4Placement(
  imageWidth: number,
  imageHeight: number,
  marginMode: ImageMarginMode,
): A4Placement {
  const safeW = Math.max(1, imageWidth)
  const safeH = Math.max(1, imageHeight)
  const orientation: PageOrientation = safeW > safeH ? 'landscape' : 'portrait'
  const pageWidth = orientation === 'landscape' ? A4_LONG_PT : A4_SHORT_PT
  const pageHeight = orientation === 'landscape' ? A4_SHORT_PT : A4_LONG_PT
  const margin = marginMode === 'standard' ? STANDARD_MARGIN_PT : 0
  const availWidth = Math.max(1, pageWidth - margin * 2)
  const availHeight = Math.max(1, pageHeight - margin * 2)
  const scale = Math.min(availWidth / safeW, availHeight / safeH)
  const drawWidth = safeW * scale
  const drawHeight = safeH * scale
  return {
    orientation,
    pageWidth,
    pageHeight,
    x: (pageWidth - drawWidth) / 2,
    y: (pageHeight - drawHeight) / 2,
    drawWidth,
    drawHeight,
  }
}

/** 识别待加入文件是 PDF、OFD 还是受支持的图片格式。 */
export function detectInputKind(file: File): 'pdf' | 'ofd' | 'image' | null {
  const ext = fileExtension(file.name)
  if (file.type === 'application/pdf' || ext === 'pdf') return 'pdf'
  if (file.type === 'application/ofd' || ext === 'ofd') return 'ofd'
  if (file.type.startsWith('image/') && file.type !== 'image/tiff') return 'image'
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  return null
}

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : ''
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function normalizePdfFileName(raw: string): string {
  const trimmed = raw.trim().replace(/[\\/:*?"<>|]/g, '-')
  if (!trimmed) return '合并文档.pdf'
  return trimmed.toLowerCase().endsWith('.pdf') ? trimmed : `${trimmed}.pdf`
}

export function describeOrientation(orientation: PageOrientation): string {
  return orientation === 'landscape' ? '横向 A4' : '纵向 A4'
}
