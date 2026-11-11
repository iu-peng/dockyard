import { convertFileSrc } from '@tauri-apps/api/core'
import type { ClipboardItem } from '../../types'
import { isTauri } from './runtime'
import type { ClipboardItemWire } from './types'

/** Rust 侧使用可空字段，转换到前端类型时统一折叠为 undefined。 */
export function fromWire(item: ClipboardItemWire): ClipboardItem {
  return {
    id: item.id,
    kind: item.kind,
    content: item.content,
    source: item.source,
    time: item.time,
    pinned: item.pinned,
    meta: item.meta ?? undefined,
    path: item.path ?? undefined,
    imagePath: item.imagePath ?? undefined,
  }
}

/** 剪切板图片的可显示地址；浏览器原型下回落到内置占位图。 */
export function clipImageSrc(item: ClipboardItem): string | null {
  if (!isTauri && item.kind === 'image') return '/clipboard-preview.svg'
  if (!item.imagePath) return null
  return isTauri ? convertFileSrc(item.imagePath) : '/clipboard-preview.svg'
}
