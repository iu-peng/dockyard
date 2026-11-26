import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { BellDot, BellRing, Clock3, MoreHorizontal, Pause, Pencil, PictureInPicture2, Play, Trash2 } from 'lucide-react'
import { deliveryLabels, describeSchedule, formatTime } from '../reminders'
import type { Reminder } from '../reminders'
import { ReminderDescription } from './ReminderDescription'

const titleSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

interface ReminderCardProps {
  item: Reminder
  selected: boolean
  busy: boolean
  testing: boolean
  testDisabled: boolean
  onTest: () => void
  onEdit: () => void
  onToggle: () => void
  onDelete: () => void
}

export function ReminderCard({ item, selected, busy, testing, testDisabled, onTest, onEdit, onToggle, onDelete }: ReminderCardProps) {
  const initial = titleSegmenter.segment(item.title.trim()).containing(0)?.segment ?? '—'
  const scheduled = item.nextAt !== null
  const state = !item.enabled ? '已暂停' : scheduled ? '待提醒' : '已完成'
  const next = item.nextAt === null ? state : formatTime(item.nextAt)

  return (
    <article className={`project-row reminder-card${selected ? ' selected' : ''}${!scheduled ? ' is-idle' : ''}`}>
      <button className="project-select" onClick={onEdit} disabled={busy} aria-label={`编辑 ${item.title}`} aria-expanded={selected}>
        <span className={`project-mark ${scheduled ? 'tone-mint' : 'tone-slate'}`} aria-hidden="true">{initial}</span>
        <span className="project-copy">
          <span className="project-name-line">
            <strong title={item.title}>{item.title}</strong>
            <span className={`status-dot ${scheduled ? 'is-running' : 'is-idle'}`} title={state} aria-label={state} role="img" />
          </span>
          <span className="reminder-frequency">频率 · {describeSchedule(item.schedule)}</span>
        </span>
        <span className="reminder-delivery-icons" title={deliveryLabels[item.delivery]} role="img" aria-label={deliveryLabels[item.delivery]}>
          {item.delivery !== 'popup' && <span title="系统通知"><BellDot size={13} aria-hidden="true" /></span>}
          {item.delivery !== 'system' && <span title="置顶弹窗"><PictureInPicture2 size={13} aria-hidden="true" /></span>}
        </span>
      </button>
      <div className="project-actions reminder-card-actions">
        <div className="run-command-control reminder-button-group" data-state="run" role="group" aria-label={`${item.title} 操作`}>
          <button type="button" className="run-control-main" aria-label={`测试 ${item.title}`}
            disabled={testDisabled} onClick={onTest}>
            <BellRing size={12} /><span>{testing ? '测试中…' : '测试'}</span>
          </button>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button type="button" className="run-command-picker" aria-label={`${item.title} 更多操作`} disabled={busy}><MoreHorizontal size={15} /></button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className="dropdown-content" align="end" sideOffset={5}>
                <DropdownMenu.Item onSelect={onEdit}><Pencil size={15} />编辑提醒</DropdownMenu.Item>
                {(!item.enabled || scheduled) && <DropdownMenu.Item onSelect={onToggle}>
                  {item.enabled ? <Pause size={15} /> : <Play size={15} />}
                  {item.enabled ? '暂停提醒' : '恢复提醒'}
                </DropdownMenu.Item>}
                <DropdownMenu.Separator />
                <DropdownMenu.Item className="danger-item" onSelect={onDelete}><Trash2 size={15} />删除提醒</DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>
      {item.description && <ReminderDescription description={item.description} />}
      <div className="reminder-timing">
        <Clock3 size={13} aria-hidden="true" />
        <span>{scheduled ? '下次提醒' : '状态'}</span>
        <strong title={next}>{next}</strong>
      </div>
    </article>
  )
}
