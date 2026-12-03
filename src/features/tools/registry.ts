import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import type { AppBackend } from '../../lib/backend'
import type { Notify } from '../../types'
import type { ToolId } from './toolsModel'

export interface ToolViewProps {
  backend?: AppBackend
  notify: Notify
  onBack: () => void
}

/**
 * 工具集按需注册表：后续新增工具只需在此注册懒加载组件并在 toolsModel.ts 增加卡片元数据。
 */
export const TOOL_REGISTRY: Record<ToolId, LazyExoticComponent<ComponentType<ToolViewProps>>> = {
  'pdf-merge': lazy(() => import('./components/PdfMergeToolView')),
  'image-merge': lazy(async () => ({ default: (await import('./components/ImageMergeToolView')).ImageMergeToolView })),
}
