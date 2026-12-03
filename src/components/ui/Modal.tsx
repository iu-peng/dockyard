import type { ReactNode, RefObject } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { cn } from '../../lib/cn'
import { IconButton } from './IconButton'

export interface ModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: ReactNode
  headerActions?: ReactNode
  initialFocusRef?: RefObject<HTMLElement | null>
  wide?: boolean
  className?: string
}

/** 通用模态对话框，标题与描述由 Radix 提供语义关联。 */
export function Modal({ open, onOpenChange, title, description, children, headerActions, initialFocusRef, wide = false, className }: ModalProps) {
  const closeButton = <Dialog.Close asChild><IconButton label="关闭"><X size={17} /></IconButton></Dialog.Close>
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content
          className={cn('dialog-content', wide && 'dialog-wide', className)}
          onOpenAutoFocus={(event) => {
            if (!initialFocusRef?.current) return
            event.preventDefault()
            initialFocusRef.current.focus({ preventScroll: true })
          }}
        >
          <div className="dialog-heading">
            <div>
              <Dialog.Title>{title}</Dialog.Title>
              {description && <Dialog.Description>{description}</Dialog.Description>}
            </div>
            {headerActions ? <div className="dialog-heading-actions">{headerActions}{closeButton}</div> : closeButton}
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
