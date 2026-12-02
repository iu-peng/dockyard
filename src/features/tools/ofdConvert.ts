import type { PageOrientation } from './toolsModel'

export interface RenderedOfdPage {
  bytes: Uint8Array
  width: number
  height: number
  orientation: PageOrientation
  text: string
}

interface ClipBox {
  x: number
  y: number
  w: number
  h: number
}

interface PaintItem {
  order: number
  zIndex: number
  clip: ClipBox | null
  relX: number
  relY: number
  width: number
  height: number
  kind: 'canvas' | 'img' | 'svg'
  node: HTMLCanvasElement | HTMLImageElement | SVGSVGElement
  flipX?: boolean
  flipY?: boolean
}

function intersectClip(a: ClipBox | null, b: ClipBox): ClipBox {
  if (!a) return b
  const x1 = Math.max(a.x, b.x)
  const y1 = Math.max(a.y, b.y)
  const x2 = Math.min(a.x + a.w, b.x + b.w)
  const y2 = Math.min(a.y + a.h, b.y + b.h)
  return { x: x1, y: y1, w: Math.max(0, x2 - x1), h: Math.max(0, y2 - y1) }
}

function parseCssZIndex(element: Element): number {
  const raw = (element as HTMLElement | SVGElement).style?.zIndex
  if (!raw) return 0
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) ? parsed : 0
}

function parseClipProperty(raw: string, box: ClipBox): ClipBox | null {
  const match = raw.match(/rect\(\s*([-\d.]+)px,\s*([-\d.]+)px,\s*([-\d.]+)px,\s*([-\d.]+)px\s*\)/i)
  if (!match) return null
  const top = Number.parseFloat(match[1])
  const right = Number.parseFloat(match[2])
  const bottom = Number.parseFloat(match[3])
  const left = Number.parseFloat(match[4])
  if (![top, right, bottom, left].every(Number.isFinite)) return null
  return {
    x: box.x + left,
    y: box.y + top,
    w: Math.max(0, right - left),
    h: Math.max(0, bottom - top),
  }
}

function collectPaintItems(
  root: HTMLElement,
  pageRect: DOMRect,
): PaintItem[] {
  const items: PaintItem[] = []
  let order = 0

  const walk = (element: Element, inheritedZ: number, activeClip: ClipBox | null) => {
    const zHere = parseCssZIndex(element) || inheritedZ
    const rect = element.getBoundingClientRect()
    const relX = rect.left - pageRect.left
    const relY = rect.top - pageRect.top
    const width = rect.width
    const height = rect.height

    if (element instanceof HTMLCanvasElement) {
      if (width > 0 && height > 0) {
        items.push({ order: order++, zIndex: zHere, clip: activeClip, relX, relY, width, height, kind: 'canvas', node: element })
      }
      return
    }
    if (element instanceof HTMLImageElement) {
      if (width > 0 && height > 0) {
        const transform = element.style.transform || ''
        items.push({
          order: order++,
          zIndex: zHere,
          clip: activeClip,
          relX,
          relY,
          width,
          height,
          kind: 'img',
          node: element,
          flipX: /scale\(\s*-1/.test(transform),
          flipY: /scale\([^,]+,\s*-1/.test(transform),
        })
      }
      return
    }
    if (element instanceof SVGSVGElement) {
      items.push({ order: order++, zIndex: zHere, clip: activeClip, relX, relY, width, height, kind: 'svg', node: element })
      return
    }

    let nextClip = activeClip
    if (element !== root && element instanceof HTMLElement) {
      const overflow = element.style.overflow || ''
      const box: ClipBox = { x: relX, y: relY, w: width, h: height }
      if (overflow === 'hidden' || overflow === 'clip') {
        nextClip = intersectClip(nextClip, box)
      }
      if (element.style.clip) {
        const parsed = parseClipProperty(element.style.clip, box)
        if (parsed) nextClip = intersectClip(nextClip, parsed)
      }
    }

    for (const child of Array.from(element.children)) {
      walk(child, zHere, nextClip)
    }
  }

  for (const child of Array.from(root.children)) {
    walk(child, 0, null)
  }

  items.sort((a, b) => (a.zIndex - b.zIndex) || (a.order - b.order))
  return items
}

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('OFD 矢量图层渲染失败'))
    }
    img.src = url
  })
}

async function flushSvgBatch(
  ctx: CanvasRenderingContext2D,
  batch: PaintItem[],
  pageW: number,
  pageH: number,
  clip: ClipBox | null,
) {
  if (batch.length === 0) return
  const serializer = new XMLSerializer()
  const nested = batch.map((item) => {
    const svg = item.node as SVGSVGElement
    const inner = Array.from(svg.childNodes)
      .map((child) => serializer.serializeToString(child))
      .join('')
    const w = Math.max(0.1, item.width)
    const h = Math.max(0.1, item.height)
    return `<svg x="${item.relX}" y="${item.relY}" width="${w}" height="${h}" overflow="visible">${inner}</svg>`
  }).join('')
  const markup = `<svg xmlns="http://www.w3.org/2000/svg" width="${pageW}" height="${pageH}" viewBox="0 0 ${pageW} ${pageH}">${nested}</svg>`
  const svgImg = await loadImageFromBlob(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }))

  ctx.save()
  if (clip) {
    ctx.beginPath()
    ctx.rect(clip.x, clip.y, clip.w, clip.h)
    ctx.clip()
  }
  ctx.drawImage(svgImg, 0, 0, pageW, pageH)
  ctx.restore()
}

function sameClip(a: ClipBox | null, b: ClipBox | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
}

function extractOfdPageText(pageEl: HTMLElement, pageRect: DOMRect): string {
  const nodes = Array.from(pageEl.querySelectorAll('svg text'))
  if (nodes.length === 0) return ''
  const runs: { top: number; left: number; text: string }[] = []
  for (const node of nodes) {
    const content = node.textContent?.trim()
    if (!content) continue
    const rect = node.getBoundingClientRect()
    runs.push({
      top: rect.top - pageRect.top,
      left: rect.left - pageRect.left,
      text: content,
    })
  }
  runs.sort((a, b) => (a.top - b.top) || (a.left - b.left))
  const rows: { top: number; items: typeof runs }[] = []
  for (const run of runs) {
    const last = rows[rows.length - 1]
    if (last && Math.abs(last.top - run.top) < 8) {
      last.items.push(run)
    } else {
      rows.push({ top: run.top, items: [run] })
    }
  }
  return rows
    .map((row) => row.items.sort((a, b) => a.left - b.left).map((item) => item.text).join(' '))
    .join('\n')
}

async function rasterizeOfdPageElement(pageEl: HTMLElement): Promise<RenderedOfdPage> {
  const pageRect = pageEl.getBoundingClientRect()
  const pageText = extractOfdPageText(pageEl, pageRect)
  const pageW = Math.max(1, Math.round(pageEl.offsetWidth || pageRect.width))
  const pageH = Math.max(1, Math.round(pageEl.offsetHeight || pageRect.height))
  const dpr = 2

  const canvas = document.createElement('canvas')
  canvas.width = pageW * dpr
  canvas.height = pageH * dpr
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建 OFD 渲染画布')
  ctx.scale(dpr, dpr)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, pageW, pageH)

  const items = collectPaintItems(pageEl, pageRect)
  let svgBatch: PaintItem[] = []
  let svgBatchClip: ClipBox | null = null

  const flush = async () => {
    if (svgBatch.length > 0) {
      await flushSvgBatch(ctx, svgBatch, pageW, pageH, svgBatchClip)
      svgBatch = []
      svgBatchClip = null
    }
  }

  for (const item of items) {
    if (item.kind === 'svg') {
      if (svgBatch.length > 0 && !sameClip(svgBatchClip, item.clip)) {
        await flush()
      }
      svgBatchClip = item.clip
      svgBatch.push(item)
      continue
    }

    await flush()
    ctx.save()
    if (item.clip) {
      ctx.beginPath()
      ctx.rect(item.clip.x, item.clip.y, item.clip.w, item.clip.h)
      ctx.clip()
    }

    if (item.kind === 'img') {
      const img = item.node as HTMLImageElement
      if (!img.complete) {
        await img.decode().catch(() => undefined)
      }
      if (item.flipX || item.flipY) {
        const cx = item.relX + item.width / 2
        const cy = item.relY + item.height / 2
        ctx.translate(cx, cy)
        ctx.scale(item.flipX ? -1 : 1, item.flipY ? -1 : 1)
        ctx.drawImage(img, -item.width / 2, -item.height / 2, item.width, item.height)
      } else {
        ctx.drawImage(img, item.relX, item.relY, item.width, item.height)
      }
    } else if (item.kind === 'canvas') {
      ctx.drawImage(item.node as HTMLCanvasElement, item.relX, item.relY, item.width, item.height)
    }
    ctx.restore()
  }
  await flush()

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => (result ? resolve(result) : reject(new Error('OFD 页面导出 PNG 失败'))),
      'image/png',
    )
  })
  const buffer = await blob.arrayBuffer()
  return {
    bytes: new Uint8Array(buffer),
    width: canvas.width,
    height: canvas.height,
    orientation: canvas.width > canvas.height ? 'landscape' : 'portrait',
    text: pageText,
  }
}

/** 将 OFD 文件解析并光栅化为高清 PNG 页面列表（含模板、矢量文字/路径与电子印章）。 */
export async function renderOfdToPngPages(
  bytes: Uint8Array,
  fileName: string,
): Promise<RenderedOfdPage[]> {
  const { renderFileViewerOfd } = await import('@file-viewer/renderer-ofd')
  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText = 'position:fixed;left:-99999px;top:0;width:1248px;height:1800px;opacity:0;pointer-events:none;overflow:hidden;z-index:-1;'
  document.body.appendChild(host)

  let instance: { unmount?: () => void | Promise<void> } | null = null
  try {
    const copy = new Uint8Array(bytes.byteLength)
    copy.set(bytes)
    const rendered = await renderFileViewerOfd(copy.buffer, host, 'ofd')
    instance = rendered as { unmount?: () => void | Promise<void> }
    const pageElements = Array.from(host.querySelectorAll('.ofd-page'))
      .filter((node): node is HTMLElement => node instanceof HTMLElement)
    if (pageElements.length === 0) {
      throw new Error(`OFD 文件「${fileName}」没有可渲染页面`)
    }
    const pages: RenderedOfdPage[] = []
    for (const pageEl of pageElements) {
      pages.push(await rasterizeOfdPageElement(pageEl))
    }
    return pages
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`无法解析 OFD「${fileName}」：${detail}`)
  } finally {
    try {
      await instance?.unmount?.()
    } catch {
      // 忽略卸载清理错误
    }
    host.remove()
  }
}
