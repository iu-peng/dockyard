import { useEffect, useState } from 'react'
import { Bell, CalendarClock, X } from 'lucide-react'
import { Button, IconButton } from '../../../components/ui'
import { calendarNote, deliveryLabels, formatTime, newSchedule, reminders, weekdays } from '../reminders'
import type { Delivery, Reminder, ReminderDraft, Schedule } from '../reminders'

interface ReminderEditorProps {
  item: Reminder | null
  onClose: () => void
  onSave: (draft: ReminderDraft) => Promise<void>
}

export function ReminderEditor({ item, onClose, onSave }: ReminderEditorProps) {
  const [title, setTitle] = useState(item?.title ?? '')
  const [description, setDescription] = useState(item?.description ?? '')
  const [delivery, setDelivery] = useState<Delivery>(item?.delivery ?? 'both')
  const [schedule, setSchedule] = useState(() => item?.schedule ?? newSchedule('once'))
  const [preview, setPreview] = useState<{ schedule: Schedule; text: string }>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let active = true
    void reminders.preview(schedule).then((next) => {
      if (active) setPreview({ schedule, text: next ? formatTime(next) : '请选择未来的时间' })
    }).catch((failure) => {
      if (active) setPreview({ schedule, text: String(failure) })
    })
    return () => { active = false }
  }, [schedule])

  const save = async () => {
    setSaving(true)
    setError('')
    try {
      await onSave({ title, description, enabled: item?.enabled ?? true, schedule, delivery })
      onClose()
    } catch (failure) {
      setError(String(failure))
      setSaving(false)
    }
  }

  return (
    <aside className="project-detail reminder-editor" aria-labelledby="reminder-editor-title"
      onKeyDown={(event) => { if (event.key === 'Escape' && !saving) { event.stopPropagation(); onClose() } }}>
      <div className="detail-topbar">
        <span>提醒详情</span>
        <IconButton label="关闭提醒详情" disabled={saving} onClick={onClose}><X size={16} /></IconButton>
      </div>
      <form className="reminder-editor-form" onSubmit={(event) => { event.preventDefault(); if (!saving) void save() }}>
        <div className="reminder-editor-scroll">
          <div className="detail-project-heading">
            <span className="project-mark project-mark-large tone-mint"><Bell size={19} /></span>
            <div><h2 id="reminder-editor-title">{item ? '编辑提醒' : '新建提醒'}</h2>
              <span className="reminder-note">按这台 Mac 的本地时间提醒</span></div>
          </div>
          <div className="reminder-form">
            <label>标题
              <input className="text-input" autoFocus required maxLength={80} value={title}
                placeholder="例如：提交月报" onChange={(event) => setTitle(event.target.value)} />
            </label>
            <label>描述 <small>选填</small>
              <textarea className="command-input" rows={2} maxLength={500} value={description}
                placeholder="提醒时想看到的内容" onChange={(event) => setDescription(event.target.value)} />
            </label>
            <div className="reminder-form-grid">
              <label>重复
                <select className="text-input" value={schedule.kind}
                  onChange={(event) => setSchedule(newSchedule(event.target.value as Schedule['kind'], schedule))}>
                  <option value="once">不重复</option>
                  <option value="minutely">每隔几分钟</option>
                  <option value="hourly">每隔几小时</option>
                  <option value="daily">每天</option>
                  <option value="weekly">每周</option>
                  <option value="monthly">每月</option>
                </select>
              </label>
              {schedule.kind === 'minutely' && <label>间隔（分钟）
                <input className="text-input" required type="number" min={1} max={999} step={1}
                  value={schedule.minutes || ''} onChange={(event) => setSchedule({ ...schedule, minutes: Number(event.target.value) })} />
              </label>}
              {schedule.kind === 'hourly' && <label>间隔（小时）
                <input className="text-input" required type="number" min={1} max={999} step={1}
                  value={schedule.hours || ''} onChange={(event) => setSchedule({ ...schedule, hours: Number(event.target.value) })} />
              </label>}
              {schedule.kind === 'weekly' && <label>提醒日
                <select className="text-input" value={schedule.weekday}
                  onChange={(event) => setSchedule({ ...schedule, weekday: Number(event.target.value) })}>
                  {weekdays.map((day, i) => <option key={day} value={i + 1}>{day}</option>)}
                </select>
              </label>}
              {schedule.kind === 'monthly' && <label>提醒日
                <select className="text-input" value={schedule.edge}
                  onChange={(event) => setSchedule({ ...schedule, edge: event.target.value === 'first' ? 'first' : 'last' })}>
                  <option value="first">月初 · 首个工作日</option>
                  <option value="last">月末 · 最后一个工作日</option>
                </select>
              </label>}
              {'time' in schedule && <label>提醒时间
                <input className="text-input" required type="time" value={schedule.time}
                  onChange={(event) => setSchedule({ ...schedule, time: event.target.value })} />
              </label>}
            </div>
            {'start' in schedule && <label>{schedule.kind === 'once' ? '提醒日期和时间' : '起始日期和时间'}
              <input className="text-input" required type="datetime-local" value={schedule.start}
                onChange={(event) => setSchedule({ ...schedule, start: event.target.value })} />
            </label>}
            <label>提醒方式
              <select className="text-input" value={delivery}
                onChange={(event) => setDelivery(event.target.value as Delivery)}>
                {Object.entries(deliveryLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            {delivery !== 'popup' && <p className="reminder-note">横幅样式和声音可在「系统设置 → 通知 → Dockyard」中调整。</p>}
            <div className="reminder-preview" role="status">
              <CalendarClock size={17} aria-hidden="true" />
              <div><span>{item?.enabled === false ? '恢复后的下次提醒' : '预计下次提醒'}</span>
                <strong>{preview?.schedule === schedule ? preview.text : '正在计算…'}</strong></div>
            </div>
            {schedule.kind === 'monthly' && <p className="reminder-note">{calendarNote}</p>}
            {error && <p className="reminder-error" role="alert">{error}</p>}
          </div>
        </div>
        <div className="reminder-editor-actions">
          <Button disabled={saving} onClick={onClose}>取消</Button>
          <Button variant="primary" type="submit" disabled={saving}>{saving ? '保存中…' : '保存提醒'}</Button>
        </div>
      </form>
    </aside>
  )
}
