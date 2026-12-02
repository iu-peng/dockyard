import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, FileSearch, LoaderCircle } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { Button, Modal } from '../../../components/ui'
import { cn } from '../../../lib/cn'
import { renderPdfSinglePage, type PreviewPageItem } from '../pdfPreview'
import { describeOrientation } from '../toolsModel'

export interface PdfLivePreviewProps {
  pages: PreviewPageItem[]
  pdfBytes: Uint8Array | null
  loading: boolean
  error: string | null
  hasItems: boolean
}

const CAROUSEL_VARIANTS = {
  enter: (direction: number) => ({
    x: direction > 0 ? '100%' : '-100%',
    opacity: 0.25,
  }),
  center: {
    x: 0,
    opacity: 1,
  },
  exit: (direction: number) => ({
    x: direction > 0 ? '-100%' : '100%',
    opacity: 0.25,
  }),
}

const CAROUSEL_TRANSITION = {
  duration: 0.24,
  ease: [0.22, 1, 0.36, 1] as const,
}

/** 抽屉内的实时 PDF 预览：浅底色与小字页码区分页面，点击可打开跑马灯平滑切换的大图预览。 */
export function PdfLivePreview({ pages, pdfBytes, loading, error, hasItems }: PdfLivePreviewProps) {
  const [modalPage, setModalPage] = useState<number | null>(null)
  const [slideDirection, setSlideDirection] = useState<1 | -1>(1)
  const [hiResMap, setHiResMap] = useState<Record<number, string>>({})
  const hiResCacheRef = useRef<Map<number, string>>(new Map())

  // 合并 PDF 变化时清理旧的高清页缓存
  useEffect(() => {
    return () => {
      hiResCacheRef.current.forEach((url) => URL.revokeObjectURL(url))
      hiResCacheRef.current.clear()
      setHiResMap({})
    }
  }, [pdfBytes])

  // 渲染当前页并预加载相邻页，保证跑马灯切换无白屏、无卡顿
  useEffect(() => {
    if (modalPage === null || !pdfBytes) return
    let cancelled = false
    const totalCount = pages.length
    const targets = [modalPage, modalPage + 1, modalPage - 1].filter(
      (p) => p >= 1 && p <= totalCount && !hiResCacheRef.current.has(p),
    )

    const loadSeq = async () => {
      for (const pageNo of targets) {
        if (cancelled) return
        try {
          const url = await renderPdfSinglePage(pdfBytes, pageNo, 880)
          if (cancelled) {
            URL.revokeObjectURL(url)
            return
          }
          hiResCacheRef.current.set(pageNo, url)
          setHiResMap((prev) => ({ ...prev, [pageNo]: url }))
        } catch {
          // 失败时回退使用已有预览缩略图
        }
      }
    }
    void loadSeq()

    return () => {
      cancelled = true
    }
  }, [modalPage, pdfBytes, pages.length])

  const total = pages.length

  const goToPage = useCallback((nextPage: number) => {
    setModalPage((current) => {
      if (current === null) return nextPage
      const clamped = Math.min(total, Math.max(1, nextPage))
      if (clamped === current) return current
      setSlideDirection(clamped > current ? 1 : -1)
      return clamped
    })
  }, [total])

  // 放大预览打开时支持键盘左右方向键切页
  useEffect(() => {
    if (modalPage === null) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        goToPage(modalPage - 1)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        goToPage(modalPage + 1)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [modalPage, goToPage])

  const activeModalInfo = modalPage ? pages[modalPage - 1] : undefined
  const activeModalSrc = modalPage ? (hiResMap[modalPage] || activeModalInfo?.imageUrl || null) : null

  return (
    <div className="pdf-preview-drawer-content">
      {!hasItems ? (
        <div className="pdf-preview-empty">
          <FileSearch size={22} />
          <strong>尚未添加文件</strong>
          <span>请先在主界面上传 PDF、OFD 或图片，再打开预览查看合成效果。</span>
        </div>
      ) : error ? (
        <div className="pdf-preview-empty is-error">
          <strong>预览生成失败</strong>
          <span>{error}</span>
        </div>
      ) : pages.length === 0 && loading ? (
        <div className="pdf-preview-empty">
          <LoaderCircle size={20} className="spin" />
          <strong>正在生成实时预览…</strong>
        </div>
      ) : (
        <div className="pdf-preview-stream">
          {pages.map((page) => (
            <button
              key={page.pageNumber}
              type="button"
              className="pdf-preview-page-item"
              onClick={() => {
                setSlideDirection(1)
                setModalPage(page.pageNumber)
              }}
              aria-label={`放大预览第 ${page.pageNumber} 页`}
            >
              <img
                src={page.imageUrl}
                alt={`合并预览第 ${page.pageNumber} 页`}
                className={cn('pdf-preview-paper', page.orientation === 'landscape' ? 'is-landscape' : 'is-portrait')}
              />
              <span className="pdf-preview-caption">
                第 {page.pageNumber} / {total} 页 · {describeOrientation(page.orientation)}
              </span>
            </button>
          ))}
        </div>
      )}

      <Modal
        open={modalPage !== null}
        onOpenChange={(open) => {
          if (!open) setModalPage(null)
        }}
        title={`第 ${modalPage ?? 1} / ${Math.max(1, total)} 页`}
        description={activeModalInfo ? `${describeOrientation(activeModalInfo.orientation)} · ${Math.round(activeModalInfo.widthPt)} × ${Math.round(activeModalInfo.heightPt)} pt` : undefined}
        wide
      >
        <div className="dialog-body pdf-carousel-stage">
          {modalPage !== null && activeModalSrc ? (
            <AnimatePresence initial={false} custom={slideDirection} mode="popLayout">
              <motion.div
                key={modalPage}
                custom={slideDirection}
                variants={CAROUSEL_VARIANTS}
                initial="enter"
                animate="center"
                exit="exit"
                transition={CAROUSEL_TRANSITION}
                className="pdf-carousel-slide"
              >
                <img
                  src={activeModalSrc}
                  alt={`第 ${modalPage} 页放大预览`}
                  className="pdf-modal-image"
                />
              </motion.div>
            </AnimatePresence>
          ) : (
            <div className="pdf-modal-loading">
              <LoaderCircle size={20} className="spin" />
              <span>加载页面…</span>
            </div>
          )}
        </div>
        <div className="dialog-actions pdf-modal-actions">
          <Button
            variant="secondary"
            size="sm"
            disabled={!modalPage || modalPage <= 1}
            onClick={() => modalPage && goToPage(modalPage - 1)}
          >
            <ChevronLeft size={14} />
            上一页
          </Button>
          <span className="pdf-modal-counter">{modalPage ?? 1} / {Math.max(1, total)}</span>
          <Button
            variant="secondary"
            size="sm"
            disabled={!modalPage || modalPage >= total}
            onClick={() => modalPage && goToPage(modalPage + 1)}
          >
            下一页
            <ChevronRight size={14} />
          </Button>
          <div className="pdf-modal-spacer" />
          <Button onClick={() => setModalPage(null)}>关闭</Button>
        </div>
      </Modal>
    </div>
  )
}
