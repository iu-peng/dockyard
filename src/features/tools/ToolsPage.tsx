import { Suspense, useState } from 'react'
import type { AppBackend } from '../../lib/backend'
import type { Notify } from '../../types'
import { ToolSelectorStrip } from './components/ToolSelectorStrip'
import { TOOL_REGISTRY } from './registry'
import { TOOL_ITEMS, type ToolId } from './toolsModel'

export interface ToolsPageProps {
  backend?: AppBackend
  notify: Notify
}

/** 工具集页：默认展示工具入口网格，点击工具后按需懒加载进入对应独立主内容页。 */
export default function ToolsPage({ backend, notify }: ToolsPageProps) {
  const [activeTool, setActiveTool] = useState<ToolId | null>(null)

  if (activeTool) {
    const ActiveToolView = TOOL_REGISTRY[activeTool]
    return (
      <section className="view tools-view is-detail">
        <Suspense fallback={null}>
          <ActiveToolView
            backend={backend}
            notify={notify}
            onBack={() => setActiveTool(null)}
          />
        </Suspense>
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
