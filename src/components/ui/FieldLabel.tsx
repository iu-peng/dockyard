import type { ReactNode } from 'react'

/** 表单字段标签；始终与 `htmlFor` 指向的控件关联。 */
export function FieldLabel({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return <label className="field-label" htmlFor={htmlFor}>{children}</label>
}
