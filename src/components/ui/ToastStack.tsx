import type { ToastMessage } from '../../types'

/** 右下角的轻量通知堆栈，`aria-live` 保证读屏可播报。 */
export function ToastStack({ toasts }: { toasts: ToastMessage[] }) {
  return (
    <div className="toast-stack" aria-live="polite">
      {toasts.map((toast) => (
        <div className="toast" key={toast.id}>
          <span className="toast-indicator" />
          <div><strong>{toast.title}</strong>{toast.description && <p>{toast.description}</p>}</div>
        </div>
      ))}
    </div>
  )
}
