import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, CircleAlert, LoaderCircle, Plus, Upload, X } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { cn } from '../../../lib/cn'

interface MergeToolFrameProps {
  title: string
  onBack: () => void
  backDisabled?: boolean
  actions: ReactNode
  empty: boolean
  children: ReactNode
  onDropFiles: (files: FileList) => void
  onDropPaths?: (paths: string[]) => void
  dropDisabled?: boolean
}

export function MergeToolFrame({
  title, onBack, backDisabled, actions, empty, children, onDropFiles, onDropPaths, dropDisabled,
}: MergeToolFrameProps) {
  const [dropActive, setDropActive] = useState(false)
  const nativeDrop = useRef({ onDropPaths, dropDisabled })
  const listensForNativeDrop = Boolean(onDropPaths)

  useLayoutEffect(() => {
    nativeDrop.current = { onDropPaths, dropDisabled }
  }, [onDropPaths, dropDisabled])

  useEffect(() => {
    if (!listensForNativeDrop) return
    let active = true
    let unlisten: (() => void) | undefined
    void import('@tauri-apps/api/webview')
      .then(({ getCurrentWebview }) => getCurrentWebview().onDragDropEvent(({ payload }) => {
        if (!active) return
        const { onDropPaths, dropDisabled } = nativeDrop.current
        setDropActive(!dropDisabled && (payload.type === 'enter' || payload.type === 'over'))
        if (!dropDisabled && payload.type === 'drop' && payload.paths.length > 0) onDropPaths?.(payload.paths)
      }))
      .then((stopListening) => {
        if (active) unlisten = stopListening
        else stopListening()
      })
      .catch(() => undefined)

    return () => {
      active = false
      unlisten?.()
    }
  }, [listensForNativeDrop])

  return (
    <div
      className={cn('merge-tool-stage', dropActive && !dropDisabled && 'is-dragover')}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        if (!dropDisabled) setDropActive(true)
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropActive(false)
      }}
      onDrop={(event) => {
        event.preventDefault()
        setDropActive(false)
        if (!dropDisabled && event.dataTransfer.files.length > 0) onDropFiles(event.dataTransfer.files)
      }}
    >
      <header className="tool-floating-bar">
        <button type="button" className="tool-floating-back" onClick={onBack} disabled={backDisabled}>
          <ArrowLeft size={14} />
          返回工具集
        </button>
        <h1 className="tool-floating-title">{title}</h1>
        <div className="tool-floating-actions">{actions}</div>
      </header>
      <div className={cn('merge-stage-scroll', empty && 'is-empty')}>
        <div className={cn('merge-stage-inner', empty && 'is-empty')}>{children}</div>
      </div>
    </div>
  )
}

interface MergeToolImportProps {
  empty: boolean
  title: string
  description: string
  buttonLabel: string
  inputLabel: string
  accept: string
  loading?: boolean
  disabled?: boolean
  onFiles: (files: FileList) => void
}

export function MergeToolImport({
  empty, title, description, buttonLabel, inputLabel, accept, loading, disabled, onFiles,
}: MergeToolImportProps) {
  const inputRef = useRef<HTMLInputElement>(null)

  return (
    <div className={cn('merge-upload-zone', !empty && 'is-compact')}>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={accept}
        className="merge-file-input"
        aria-label={inputLabel}
        onChange={(event) => {
          const files = event.currentTarget.files
          if (files?.length) onFiles(files)
          event.currentTarget.value = ''
        }}
      />
      <div className="merge-upload-copy">
        <span className="merge-upload-icon">
          {loading ? <LoaderCircle size={20} className="spin" /> : <Upload size={20} />}
        </span>
        <div>
          <strong>{title}</strong>
          <span>{description}</span>
        </div>
      </div>
      <Button variant={empty ? 'primary' : 'secondary'} onClick={() => inputRef.current?.click()} disabled={loading || disabled}>
        <Plus size={14} />
        {loading ? '正在导入…' : buttonLabel}
      </Button>
    </div>
  )
}

interface MergeToolErrorProps {
  message: string
  onDismiss?: () => void
}

export function MergeToolError({ message, onDismiss }: MergeToolErrorProps) {
  return (
    <div className="merge-error-banner" role="alert">
      <CircleAlert size={14} />
      <span>{message}</span>
      {onDismiss && (
        <button type="button" className="merge-error-close" aria-label="关闭提示" onClick={onDismiss}>
          <X size={13} />
        </button>
      )}
    </div>
  )
}
