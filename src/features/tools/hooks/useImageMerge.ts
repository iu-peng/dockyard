import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppBackend } from '../../../lib/backend'
import type { Notify } from '../../../types'
import { createImageMergeItem, getImageMergeMimeType } from '../imageMerge'
import { IMAGE_MERGE_MAX_ITEMS, type ImageMergeItem } from '../imageMergeLayout'

export function useImageMerge(backend: AppBackend | undefined, notify: Notify) {
  const [items, setItems] = useState<ImageMergeItem[]>([])
  const [busy, setBusy] = useState<'importing' | 'exporting' | null>(null)
  const [error, setError] = useState('')
  const operation = useRef<AbortController | null>(null)
  const urls = useRef(new Set<string>())

  useEffect(() => {
    const thumbnails = urls.current
    return () => {
      operation.current?.abort()
      thumbnails.forEach((url) => URL.revokeObjectURL(url))
      thumbnails.clear()
    }
  }, [])

  async function addFiles(files: FileList | string[]) {
    if (operation.current || files.length === 0) return
    const controller = new AbortController()
    operation.current = controller
    setBusy('importing')
    setError('')
    const available = IMAGE_MERGE_MAX_ITEMS - items.length
    const added: ImageMergeItem[] = []
    const errors: string[] = []
    try {
      for (const source of Array.from<File | string>(files).slice(0, available)) {
        if (controller.signal.aborted) return
        const name = typeof source === 'string' ? source.split('/').pop() || source : source.name
        try {
          const type = getImageMergeMimeType(name)
          if (!type) throw new Error('图片格式不受支持')
          let file: File
          if (typeof source === 'string') {
            const bytes = await backend?.readToolImage(source)
            if (controller.signal.aborted) return
            if (!bytes) throw new Error('无法读取图片文件')
            file = new File([bytes], name, { type })
          } else {
            file = source
          }
          const item = await createImageMergeItem(file)
          if (controller.signal.aborted) {
            URL.revokeObjectURL(item.thumbnail)
            return
          }
          urls.current.add(item.thumbnail)
          added.push(item)
        } catch (error) {
          errors.push(`${name}：${String(error)}`)
        }
      }
      if (controller.signal.aborted) return
      setItems([...items, ...added])
      const omitted = files.length - added.length - errors.length
      const messages = errors.slice(0, 2)
      if (errors.length > 2) messages.push(`另有 ${errors.length - 2} 张图片读取失败`)
      if (omitted) messages.push(`最多可导入 ${IMAGE_MERGE_MAX_ITEMS} 张，还有 ${omitted} 张未导入`)
      setError(messages.join('；'))
    } finally {
      operation.current = null
      if (!controller.signal.aborted) setBusy(null)
    }
  }

  const moveItem = useCallback((index: number, offset: -1 | 1) => {
    if (operation.current) return
    setItems((previous) => {
      const other = index + offset
      if (other < 0 || other >= previous.length) return previous
      const reordered = [...previous]
      reordered[index] = previous[other]
      reordered[other] = previous[index]
      return reordered
    })
  }, [])

  const removeItem = useCallback((item: ImageMergeItem) => {
    if (operation.current) return
    URL.revokeObjectURL(item.thumbnail)
    urls.current.delete(item.thumbnail)
    setItems((previous) => previous.filter(({ id }) => id !== item.id))
  }, [])

  async function exportImage(renderImage: (signal: AbortSignal) => Promise<Blob>) {
    if (operation.current || !items.length) return
    const controller = new AbortController()
    operation.current = controller
    setBusy('exporting')
    setError('')
    try {
      const blob = await renderImage(controller.signal)
      if (controller.signal.aborted) return
      if (backend) {
        const path = await backend.saveMergedImage(blob)
        if (path && !controller.signal.aborted) notify('图片已导出', path)
      } else {
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = '合并图片.png'
        link.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
    } catch (error) {
      if (!controller.signal.aborted) setError(`导出图片失败：${String(error)}`)
    } finally {
      operation.current = null
      if (!controller.signal.aborted) setBusy(null)
    }
  }

  return { items, busy, error, addFiles, moveItem, removeItem, exportImage }
}
