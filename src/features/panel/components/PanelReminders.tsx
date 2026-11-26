import { useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Bell, BellRing, MoreHorizontal, Pause, Play, Trash2 } from 'lucide-react'
import { ConfirmDialog, EmptyState } from '../../../components/ui'
import { isTauri } from '../../../lib/backend'
import { describeSchedule, formatTime, reminders } from '../../reminders/reminders'
import type { Reminder } from '../../reminders/reminders'
import type { Notify } from '../../../types'

export function PanelReminders({ items, loading, error, busy, update, query, onOpen, onFlash }: {
  items: Reminder[]
  loading: boolean
  error: string
  busy: boolean
  update: (action: () => Promise<Reminder[]>) => Promise<void>
  query: string
  onOpen: () => void
  onFlash: Notify
}) {
  const [testing, setTesting] = useState<string>()
  const [deleting, setDeleting] = useState<Reminder>()
  const keyword = query.trim().toLowerCase()
  const visible = items.filter((item) => `${item.title} ${item.description}`.toLowerCase().includes(keyword))

  const test = async (item: Reminder) => {
    setTesting(item.id)
    try {
      const { notificationError } = await reminders.test(item.id)
      if (notificationError) onFlash('系统通知未发送', notificationError)
      else if (item.delivery === 'system') onFlash('测试通知已发送', item.title)
    } catch (error) {
      onFlash('测试提醒失败', String(error))
    } finally { setTesting(undefined) }
  }

  return (
    <div className="panel-project-scroll panel-reminders-scroll">
      <div className="panel-list-caption"><span>{visible.length} 条提醒</span><span>{visible.filter((item) => item.nextAt !== null).length} 条待提醒</span></div>
      {error ? <p className="panel-notice" role="alert">{error}</p>
        : loading ? <p className="panel-empty-line" role="status">正在读取提醒…</p>
        : !visible.length ? <EmptyState icon={<Bell size={22} />}
          title={!isTauri ? '请在 Dockyard 桌面端查看提醒' : keyword ? '没有匹配的提醒' : '还没有提醒'}
          description="在主窗口管理提醒事项和重复时间。" />
        : <div className="panel-card-list">{visible.map((item) => {
          const status = item.nextAt !== null ? '待提醒' : item.enabled ? '已完成' : '已暂停'
          const detail = `${describeSchedule(item.schedule)} · ${item.nextAt === null ? status : formatTime(item.nextAt)}`
          return (
            <article className={`panel-project-card panel-reminder-card${item.nextAt === null ? ' is-idle' : ''}`} key={item.id}>
              <button type="button" className="panel-project-text" onClick={onOpen} aria-label={`在主窗口查看提醒：${item.title}`}>
                <span className="panel-project-name">
                  <span className={`status-dot ${item.nextAt === null ? 'is-idle' : 'is-running'}`} title={status} />
                  <strong>{item.title}</strong>
                </span>
                {item.description && <span className="panel-reminder-description" title={item.description}>{item.description}</span>}
                <span className="panel-project-path" title={detail}>{detail}</span>
              </button>
              <div className="panel-project-actions">
                <div className="run-command-control" data-state="run" role="group" aria-label={`${item.title} 操作`}>
                  <button type="button" className="run-control-main" aria-label={`测试 ${item.title}`} disabled={busy || testing !== undefined}
                    onClick={() => void test(item)}><BellRing size={12} /><span>{testing === item.id ? '测试中…' : '测试'}</span></button>
                  <DropdownMenu.Root>
                    <DropdownMenu.Trigger asChild>
                      <button type="button" className="run-command-picker" aria-label={`${item.title} 更多操作`}
                        disabled={busy || testing !== undefined}><MoreHorizontal size={14} /></button>
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.Content className="dropdown-content" align="end" sideOffset={5}>
                        {(!item.enabled || item.nextAt !== null) && <>
                          <DropdownMenu.Item onSelect={() =>
                            void update(() => reminders.save(item.id, { ...item, enabled: !item.enabled }))
                              .catch((failure) => onFlash('无法更改提醒状态', String(failure)))}>
                            {item.enabled ? <Pause size={14} /> : <Play size={14} />}
                            {item.enabled ? '暂停提醒' : '恢复提醒'}
                          </DropdownMenu.Item>
                          <DropdownMenu.Separator />
                        </>}
                        <DropdownMenu.Item className="danger-item" onSelect={() => setDeleting(item)}>
                          <Trash2 size={14} />删除提醒
                        </DropdownMenu.Item>
                      </DropdownMenu.Content>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Root>
                </div>
              </div>
            </article>
          )
        })}</div>}
      {deleting && <ConfirmDialog open onOpenChange={(open) => { if (!open) setDeleting(undefined) }}
        title="删除提醒？" description={`删除后将不再提醒「${deleting.title}」。`} confirmLabel="删除提醒"
        onConfirm={() => void update(() => reminders.remove(deleting.id))
          .catch((failure) => onFlash('无法删除提醒', String(failure)))} />}
    </div>
  )
}
