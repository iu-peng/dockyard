import { useState } from 'react'
import type { AppBackend } from '../../lib/backend'
import type { Notify } from '../../types'
import { PdfMergeTool } from './components/PdfMergeTool'
import { ToolSelectorStrip } from './components/ToolSelectorStrip'
import { usePdfMerge } from './hooks/usePdfMerge'
import { TOOL_ITEMS, type ToolId } from './toolsModel'

export interface ToolsPageProps {
  backend?: AppBackend
  notify: Notify
}

/** 工具集页：默认展示工具入口网格，点击工具后进入独立主内容页。 */
export default function ToolsPage({ backend, notify }: ToolsPageProps) {
  const [activeTool, setActiveTool] = useState<ToolId | null>(null)
  const pdfMerge = usePdfMerge({ backend, notify })

  if (activeTool === 'pdf-merge') {
    return (
      <section className="view tools-view is-detail">
        <PdfMergeTool
          merge={pdfMerge}
          isDesktop={Boolean(backend)}
          onBack={() => setActiveTool(null)}
        />
      </section>
    )
  }

  return (
    <section className="view tools-view">
      <header className="view-header">
        <div>
          <h1>工具集</h1>
        </div>
      </header>
      <div className="tools-body">
        <ToolSelectorStrip tools={TOOL_ITEMS} onSelect={setActiveTool} />
      </div>
    </section>
  )
}
