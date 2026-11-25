import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, CheckSquare, Clock3, Code2, Copy, FileDown, FolderOpen, Hash, MoreHorizontal, NotebookPen, Pin, Trash2 } from 'lucide-react'
import { Button, EmptyState, IconButton } from '../../../components/ui'
import type { Memo } from '../../../types'
import { memoFullText, timeStamp } from '../hooks/useMemos'

export interface MemoEditorProps {
  memo: Memo | undefined
  saved: boolean
  titleRef: React.RefObject<HTMLInputElement | null>
  editorRef: React.RefObject<HTMLTextAreaElement | null>
  onEdit: (changes: Partial<Memo>) => void
  onTogglePin: (memo: Memo) => void
  onCopyText: (text: string, title: string, description?: string) => Promise<void>
  onInsertSnippet: (snippet: string) => void
  onExportMarkdown: () => Promise<void>
  onOpenDataDir: () => void
  onCreate: () => void
  onRequestDelete: () => void
}

/** 备忘录编辑区：沉浸式写作画布 + 底部悬浮快捷工具胶囊。 */
export function MemoEditor({
  memo, saved, titleRef, editorRef, onEdit, onTogglePin, onCopyText, onInsertSnippet, onExportMarkdown,
  onOpenDataDir, onCreate, onRequestDelete,
}: MemoEditorProps) {
  if (!memo) {
    return (
      <div className="memo-editor-panel">
        <EmptyState
          icon={<NotebookPen size={26} />}
          title="写点什么"
          description="创建一条备忘录，记录命令、想法或调试信息。"
          action={<Button variant="primary" onClick={onCreate}><NotebookPen size={15} />新建备忘录</Button>}
        />
      </div>
    )
  }

  return (
    <div className="memo-editor-panel">
      <div className="memo-editor-toolbar">
        <input
          className="memo-title-input"
          ref={titleRef}
          value={memo.title}
          onChange={(event) => onEdit({ title: event.target.value })}
          onKeyDown={(event) => { if (event.key === 'Tab') { event.preventDefault(); editorRef.current?.focus() } }}
          placeholder="未命名备忘录"
          aria-label="备忘录标题"
          spellCheck={false}
        />
        <div className="memo-toolbar-actions">
          <IconButton label={memo.pinned ? '取消置顶' : '置顶'} className={memo.pinned ? 'is-pinned' : undefined} onClick={() => onTogglePin(memo)}><Pin size={15} /></IconButton>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild><IconButton label="更多操作"><MoreHorizontal size={15} /></IconButton></DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className="dropdown-content" align="end">
                <DropdownMenu.Item onSelect={() => void onCopyText(memo.title, '已复制标题')}><Hash size={14} />复制标题</DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => void onCopyText(memoFullText(memo), '已复制全文')}><Copy size={14} />复制全文</DropdownMenu.Item>
                <DropdownMenu.Separator />
                <DropdownMenu.Item onSelect={() => onInsertSnippet('```\n\n```')}><Code2 size={14} />插入代码块</DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => onInsertSnippet('- [ ] ')}><CheckSquare size={14} />插入待办项</DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => onInsertSnippet(`[${timeStamp()}]`)}><Clock3 size={14} />插入时间戳</DropdownMenu.Item>
                <DropdownMenu.Separator />
                <DropdownMenu.Item onSelect={() => void onExportMarkdown()}><FileDown size={14} />导出为 Markdown</DropdownMenu.Item>
                <DropdownMenu.Item onSelect={onOpenDataDir}><FolderOpen size={14} />打开备忘录目录</DropdownMenu.Item>
                <DropdownMenu.Separator />
                <DropdownMenu.Item className="danger-item" onSelect={onRequestDelete}><Trash2 size={14} />删除备忘录</DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>
      <div className="memo-editor-stage">
        <textarea
          className="memo-editor"
          ref={editorRef}
          value={memo.body}
          onChange={(event) => onEdit({ body: event.target.value })}
          placeholder="开始输入…"
          aria-label="备忘录正文"
          spellCheck={false}
        />
        <div className="memo-floating-dock" role="toolbar" aria-label="快捷写作工具">
          <button type="button" onClick={() => onInsertSnippet('```\n\n```')} title="插入代码块"><Code2 size={13} /><span>代码</span></button>
          <button type="button" onClick={() => onInsertSnippet('- [ ] ')} title="插入待办项"><CheckSquare size={13} /><span>待办</span></button>
          <button type="button" onClick={() => onInsertSnippet(`[${timeStamp()}]`)} title="插入时间戳"><Clock3 size={13} /><span>时间</span></button>
          <i />
          <button type="button" onClick={() => void onCopyText(memoFullText(memo), '已复制全文', `${memoFullText(memo).length} 个字符已写回系统剪切板`)} title="复制全文"><Copy size={13} /><span>复制</span></button>
          <button type="button" onClick={() => void onExportMarkdown()} title="导出为 Markdown"><FileDown size={13} /><span>导出</span></button>
        </div>
      </div>
      <footer className="memo-editor-footer">
        <span className={saved ? 'save-state' : 'save-state saving'}>
          {saved ? <Check size={11} /> : <span className="mini-loader" />}
          {saved ? '本次会话已更新' : '正在更新'}
        </span>
        <span>{memo.body.length} 字符</span>
        <span>{memo.body ? memo.body.split('\n').length : 0} 行</span>
        <span className="memo-footer-hint">重启前请导出留存</span>
      </footer>
    </div>
  )
}
