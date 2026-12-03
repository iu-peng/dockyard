export const IMAGE_MERGE_MAX_ITEMS = 100

export const IMAGE_MERGE_FIELDS = [
  { key: 'rows', label: '行数', min: 1, max: 10 },
  { key: 'columns', label: '列数', min: 1, max: 10 },
  { key: 'gap', label: '间距（px）', min: 0, max: 256 },
  { key: 'padding', label: '外边距（px）', min: 0, max: 256 },
  { key: 'longestSide', label: '图片最长边（px）', min: 64, max: 2048 },
] as const

export type ImageMergeSettings = Record<(typeof IMAGE_MERGE_FIELDS)[number]['key'], string>
interface ImageMergePlacement {
  x: number
  y: number
  width: number
  height: number
  item: ImageMergeItem
}

export interface ImageMergeLayout {
  width: number
  height: number
  capacity: number
  placements: ImageMergePlacement[]
}

export interface ImageMergeItem {
  id: number
  file: File
  thumbnail: string
  width: number
  height: number
}

export function getImageMergeLayout(
  raw: ImageMergeSettings,
  items: ImageMergeItem[],
): { layout: ImageMergeLayout } | { error: string } {
  const values = { rows: +raw.rows, columns: +raw.columns, gap: +raw.gap, padding: +raw.padding, longestSide: +raw.longestSide }
  for (const { key, label, min, max } of IMAGE_MERGE_FIELDS) {
    const value = values[key]
    if (!raw[key] || !Number.isInteger(value) || value < min || value > max) {
      return { error: `${label}须为 ${min}–${max} 之间的整数。` }
    }
  }
  const { rows, columns, gap, padding, longestSide } = values
  const capacity = rows * columns
  const images = items.slice(0, capacity).map((item) => ({
    item,
    ...fitImage(item.width, item.height, longestSide),
  }))
  const columnWidths = Array<number>(columns).fill(0)
  const rowHeights = Array<number>(rows).fill(0)
  for (const [index, image] of images.entries()) {
    const column = index % columns
    const row = Math.floor(index / columns)
    columnWidths[column] = Math.max(columnWidths[column], image.width)
    rowHeights[row] = Math.max(rowHeights[row], image.height)
  }
  const horizontal = getTracks(columnWidths, gap, padding, longestSide)
  const vertical = getTracks(rowHeights, gap, padding, longestSide)
  const width = horizontal.extent
  const height = vertical.extent
  if (width > 4096 || height > 4096) {
    return { error: '输出长宽均须在 4096 px 以内，请减小图片最长边、间距或行列数。' }
  }
  const placements = images.map(({ item, width, height }, index) => {
    const column = horizontal.tracks[index % columns]
    const row = vertical.tracks[Math.floor(index / columns)]
    return {
      x: column.start + Math.floor((column.size - width) / 2),
      y: row.start + Math.floor((row.size - height) / 2),
      width,
      height,
      item,
    }
  })
  return { layout: { width, height, capacity, placements } }
}

function getTracks(sizes: number[], gap: number, padding: number, sizeBeforeImport: number) {
  const fallback = Math.max(...sizes) || sizeBeforeImport
  let next = padding
  const tracks = sizes.map((measured) => {
    const size = measured || fallback
    const start = next
    next += size + gap
    return { start, size }
  })
  return { tracks, extent: next - gap + padding }
}

export function fitImage(width: number, height: number, longestSide: number) {
  const scale = longestSide / Math.max(width, height)
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}
