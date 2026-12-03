import { ArrowRight, FileStack, Images } from 'lucide-react'
import type { ToolDescriptor, ToolId } from '../toolsModel'

export interface ToolSelectorStripProps {
  tools: ToolDescriptor[]
  onSelect: (id: ToolId) => void
}

/** 工具集入口网格：点击卡片进入对应工具的主内容页，便于持续扩展新工具。 */
export function ToolSelectorStrip({ tools, onSelect }: ToolSelectorStripProps) {
  return (
    <div className="tools-hub-grid" role="list" aria-label="工具入口列表">
      {tools.map((tool) => (
        <button
          key={tool.id}
          type="button"
          role="listitem"
          className="tools-hub-card"
          onClick={() => onSelect(tool.id)}
        >
          <div className="tools-hub-card-top">
            <span className="tools-card-icon">
              {tool.id === 'image-merge' ? <Images size={17} /> : <FileStack size={17} />}
            </span>
            <span className="tools-hub-badge">{tool.badge}</span>
          </div>
          <div className="tools-hub-card-body">
            <strong>{tool.name}</strong>
            <p>{tool.description}</p>
          </div>
          <div className="tools-hub-card-foot">
            <span>打开工具</span>
            <ArrowRight size={13} />
          </div>
        </button>
      ))}
    </div>
  )
}
