import { useEffect, useState } from 'react'
import { LoaderCircle, RotateCcw } from 'lucide-react'
import { Button, FieldLabel, Modal } from '../../../components/ui'
import { DEFAULT_MAGPIE_ENDPOINT } from '../quotasModel'

export interface MagpieEndpointDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  endpoint: string
  saving: boolean
  onSave: (endpoint: string) => Promise<boolean>
}

export function MagpieEndpointDialog({
  open, onOpenChange, endpoint, saving, onSave,
}: MagpieEndpointDialogProps) {
  const [value, setValue] = useState(endpoint)
  const [inlineError, setInlineError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setValue(endpoint)
      setInlineError(null)
    }
  }, [open, endpoint])

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = value.trim()
    if (trimmed && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/i.test(trimmed)) {
      setInlineError('仅允许本机回环地址，例如 http://127.0.0.1:3425 或 http://localhost:3425。')
      return
    }
    setInlineError(null)
    const ok = await onSave(trimmed || DEFAULT_MAGPIE_ENDPOINT)
    if (ok) onOpenChange(false)
  }

  return (
    <Modal
      open={open}
      onOpenChange={(next) => { if (!saving) onOpenChange(next) }}
      title="Magpie 本地网关设置"
      description="优先通过本机回环 HTTP 接口读取额度；网关不可达时自动回退到 magpie quota --json。"
    >
      <form onSubmit={(event) => void handleSubmit(event)}>
        <div className="dialog-body quotas-endpoint-body">
          <FieldLabel htmlFor="magpie-endpoint-input">本地网关地址</FieldLabel>
          <input
            id="magpie-endpoint-input"
            className="text-input"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={DEFAULT_MAGPIE_ENDPOINT}
            autoFocus
            disabled={saving}
          />
          <p className="quotas-endpoint-hint">
            默认端口为 <code>3425</code>（对应 <code>/v1/magpie/quotas</code>）。出于安全限制，只允许连接本机回环地址。
          </p>
          {inlineError && <p className="quotas-endpoint-error" role="alert">{inlineError}</p>}
        </div>
        <div className="dialog-actions">
          <Button
            type="button"
            variant="ghost"
            disabled={saving}
            onClick={() => setValue(DEFAULT_MAGPIE_ENDPOINT)}
          >
            <RotateCcw size={13} />
            恢复默认
          </Button>
          <div className="quotas-dialog-spacer" />
          <Button type="button" disabled={saving} onClick={() => onOpenChange(false)}>取消</Button>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving && <LoaderCircle size={13} className="spin" />}
            {saving ? '保存并刷新…' : '保存并刷新'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
