import { Folder } from 'lucide-react'

export interface ScanDirectoryListProps {
  /** 已启用的扫描根目录。 */
  roots: string[]
  /** 没有扫描目录时展示的提示。 */
  emptyDescription: string
}

/** 扫描根目录列表，展示每个目录的扫描范围说明。 */
export function ScanDirectoryList({ roots, emptyDescription }: ScanDirectoryListProps) {
  if (!roots.length) {
    return (
      <div className="scan-directory empty-roots">
        <span className="directory-icon"><Folder size={18} /></span>
        <div><strong>尚未添加扫描目录</strong><p>{emptyDescription}</p></div>
      </div>
    )
  }
  return (
    <>
      {roots.map((root) => (
        <div className="scan-directory" key={root}>
          <span className="directory-icon"><Folder size={18} /></span>
          <div><strong>{root.replace(/^\/Users\/[^/]+/, '~')}</strong><p>仅扫描第一层 · 忽略已移除路径</p></div>
          <span className="directory-status">已启用</span>
        </div>
      ))}
    </>
  )
}
