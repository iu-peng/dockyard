import type { AppBackend } from '../../../lib/backend'
import type { Notify } from '../../../types'
import { usePdfMerge } from '../hooks/usePdfMerge'
import { PdfMergeTool } from './PdfMergeTool'

export interface ToolViewProps {
  backend?: AppBackend
  notify: Notify
  onBack: () => void
}

/** PDF 合并工具入口视图：按需挂载，避免在工具集首页提前初始化队列与 PDF 依赖。 */
export default function PdfMergeToolView({ backend, notify, onBack }: ToolViewProps) {
  const merge = usePdfMerge({ backend, notify })
  return (
    <PdfMergeTool
      merge={merge}
      isDesktop={Boolean(backend)}
      onBack={onBack}
    />
  )
}
