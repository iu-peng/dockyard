export type ClipboardKind = 'text' | 'image' | 'file'

export interface ClipboardItem {
  id: string
  kind: ClipboardKind
  content: string
  source: string
  time: string
  pinned: boolean
  meta?: string
  path?: string
  imagePath?: string
}
