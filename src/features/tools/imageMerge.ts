import { fileExtension } from './toolsModel'
import { fitImage, type ImageMergeItem, type ImageMergeLayout } from './imageMergeLayout'

const IMAGE_MERGE_MIME_TYPES = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['webp', 'image/webp'],
  ['bmp', 'image/bmp'],
  ['avif', 'image/avif'],
])
export const IMAGE_MERGE_ACCEPT = Array.from(IMAGE_MERGE_MIME_TYPES.keys(), (extension) => `.${extension}`).join(',')

export function getImageMergeMimeType(name: string) {
  return IMAGE_MERGE_MIME_TYPES.get(fileExtension(name))
}

let nextImageId = 0

function encodePng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('无法生成 PNG'))
    }, 'image/png')
  })
}

export async function createImageMergeItem(file: File): Promise<ImageMergeItem> {
  if (file.size > 25 * 1024 * 1024) throw new Error('图片超过 25 MiB')

  const canvas = document.createElement('canvas')
  try {
    const image = await createImageBitmap(file)
    const { width, height } = image
    try {
      const thumbnailSize = fitImage(width, height, Math.min(256, Math.max(width, height)))
      canvas.width = thumbnailSize.width
      canvas.height = thumbnailSize.height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('当前环境无法生成图片预览')
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
    } finally {
      image.close()
    }
    const thumbnail = await encodePng(canvas)
    return { id: ++nextImageId, file, width, height, thumbnail: URL.createObjectURL(thumbnail) }
  } finally {
    canvas.width = canvas.height = 0
  }
}

async function renderImageMerge(
  layout: ImageMergeLayout,
  signal: AbortSignal,
): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = layout.width
  canvas.height = layout.height
  try {
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw new Error('当前环境无法绘制此尺寸的图片')
    context.fillStyle = 'white'
    context.fillRect(0, 0, layout.width, layout.height)
    for (const { item, x, y, width, height } of layout.placements) {
      signal.throwIfAborted()
      const image = await createImageBitmap(item.file)
      try {
        signal.throwIfAborted()
        context.drawImage(image, x, y, width, height)
      } finally {
        image.close()
      }
    }
    return await encodePng(canvas)
  } finally {
    canvas.width = canvas.height = 0
  }
}

// 一个渲染器对应一版布局。布局更新后，上一版的 PNG 随渲染器释放。
export function createImageMergeRenderer(layout: ImageMergeLayout) {
  let png: Blob | undefined
  return async (signal: AbortSignal): Promise<Blob> => {
    signal.throwIfAborted()
    if (png) return png
    const result = await renderImageMerge(layout, signal)
    signal.throwIfAborted()
    png = result
    return result
  }
}
