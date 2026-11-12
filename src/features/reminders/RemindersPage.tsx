import { useEffect, useState } from 'react'
import * as Tabs from '@radix-ui/react-tabs'
import { Bell, BellRing, Plus, Search, X } from 'lucide-react'
import { Button, ConfirmDialog } from '../../components/ui'
import { isTauri } from '../../lib/backend'
import { isWorkspaceBackgroundClick } from '../../lib/desktopInteractions'
import type { Notify } from '../../types'
import { ReminderCard } from './components/ReminderCard'
import { ReminderEditor } from './components/ReminderEditor'
import { useReminders } from './hooks/useReminders'
import { calendarNote, reminders } from './reminders'
import type { NotificationStatus, Reminder } from './reminders'

const filters = [
  { id: 'all', label: '全部' },
  { id: 'scheduled', label: '待提醒' },
  { id: 'paused', label: '已暂停' },
  { id: 'completed', label: '已完成' },
]

const notificationLabels: Record<NotificationStatus, string> = {
  enabled: '系统通知已启用',
  notDetermined: '系统通知未启用',
  denied: '系统通知已关闭',
  unavailable: '打包后的应用支持系统通知',
}

export default function RemindersPage({ notify }: { notify: Notify }) {
  const { items, loading, error, busy, refresh, update } = useReminders()
  const [editor, setEditor] = useState<{ id: string | null }>()
  const [deleting, setDeleting] = useState<Reminder>()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [permission, setPermission] = useState<NotificationStatus>()
  const [requesting, setRequesting] = useState(false)
  const [testingId, setTestingId] = useState<string>()

  useEffect(() => {
    if (!isTauri) return
    let active = true
    const check = () => void reminders.notificationStatus().then((status) => {
      if (active) setPermission(status)
    }).catch(() => undefined)
    check()
    window.addEventListener('focus', check)
    return () => { active = false; window.removeEventListener('focus', check) }
  }, [])

  const create = () => setEditor({ id: null })
  const editingItem = editor?.id ? items.find((item) => item.id === editor.id) : null
  const search = query.trim().toLocaleLowerCase()
  const visible = items.filter((item) => {
    const status = !item.enabled ? 'paused' : item.nextAt === null ? 'completed' : 'scheduled'
    return (filter === 'all' || filter === status)
      && (!search || item.title.toLocaleLowerCase().includes(search) || item.description.toLocaleLowerCase().includes(search))
  })

  const enableNotifications = async () => {
    setRequesting(true)
    try {
      const status = await reminders.notificationStatus(true)
      setPermission(status)
      if (status === 'denied') notify('系统通知已关闭', '请在 macOS 系统设置 → 通知 → Dockyard 中允许通知。')
      if (status === 'unavailable') notify('系统通知不可用', '请打开打包后的 Dockyard.app。')
    } catch (failure) {
      notify('无法启用系统通知', String(failure))
    } finally { setRequesting(false) }
  }

  const test = async (item: Reminder) => {
    setTestingId(item.id)
    try {
      const result = await reminders.test(item.id)
      if (result.notificationError) notify('系统通知未发送', result.notificationError)
      else if (item.delivery === 'system') notify('测试通知已发送', item.title)
      if (item.delivery !== 'popup') setPermission(await reminders.notificationStatus().catch(() => undefined))
    } catch (failure) {
      notify('测试提醒失败', String(failure))
    } finally { setTestingId(undefined) }
  }

  return (
    <section className="view reminders-view detail-overlay-view"
      onClick={(event) => { if (editor && !busy && isWorkspaceBackgroundClick(event)) setEditor(undefined) }}>
      <header className="view-header">
        <div><h1>通知提醒</h1></div>
        <div className="header-actions">
          {isTauri && permission !== 'enabled' && permission !== 'unavailable' && (
            <Button disabled={requesting || testingId !== undefined} onClick={() => void enableNotifications()}>
              <BellRing size={15} />{permission === 'denied' ? '系统通知已关闭' : '启用系统通知'}
            </Button>
          )}
          <Button variant="primary" disabled={!isTauri || busy || loading} onClick={create}>
            <Plus size={15} />新建提醒
          </Button>
        </div>
      </header>
      <div className="project-workspace">
        <div className="project-browser">
          <div className="project-toolbar">
            <div className="search-field">
              <Search size={14} />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索标题或描述…" aria-label="搜索提醒" />
              {query && <button onClick={() => setQuery('')} aria-label="清除搜索"><X size={13} /></button>}
            </div>
            <Tabs.Root value={filter} onValueChange={setFilter}>
              <Tabs.List className="filter-tabs" aria-label="筛选提醒">
                {filters.map(({ id, label }) => <Tabs.Trigger key={id} value={id}>{label}</Tabs.Trigger>)}
              </Tabs.List>
            </Tabs.Root>
            <span className="project-count">{visible.length} 条提醒</span>
          </div>
          <div className="list-meta-row">
            <span className="status-legend" aria-label="状态点图例">
              <span><i className="status-dot is-running" />待提醒</span>
              <span><i className="status-dot is-idle" />已暂停 / 已完成</span>
            </span>
            <span className="scan-root-note"><Bell size={12} />{permission ? notificationLabels[permission] : '关闭主窗口仍会提醒'}</span>
          </div>
          <div className="project-list reminder-grid">
            {!isTauri ? <div className="inline-empty"><Bell size={24} /><strong>在 Mac 上设置提醒</strong><span>请打开 Dockyard 桌面应用。</span></div>
              : loading ? <div className="inline-empty" role="status">正在读取提醒…</div>
              : error ? <div className="inline-empty" role="alert"><strong>{error}</strong><Button onClick={() => void refresh()}>重试</Button></div>
              : items.length === 0 ? <div className="inline-empty"><Bell size={24} /><strong>还没有提醒事项</strong><span>添加一次性提醒，或设置重复提醒。</span></div>
              : visible.length === 0 ? <div className="inline-empty"><Search size={24} /><strong>没有匹配的提醒</strong><span>试试其他关键词或筛选条件。</span></div>
              : visible.map((item) => <ReminderCard key={item.id} item={item} selected={editor?.id === item.id} busy={busy}
                testing={testingId === item.id} testDisabled={testingId !== undefined || requesting}
                onTest={() => void test(item)} onEdit={() => setEditor({ id: item.id })} onDelete={() => setDeleting(item)}
                onToggle={() => void update(() => reminders.save(item.id, { ...item, enabled: !item.enabled }))
                  .catch((failure) => notify('无法更改提醒状态', String(failure)))} />)}
          </div>
          <footer className="project-list-footer reminder-list-footer">
            <span title={calendarNote}>关闭主窗口仍会提醒 · 睡眠后补发</span>
            <span title={calendarNote}>中国大陆节假日 · 2026–2027</span>
          </footer>
        </div>
      </div>
      {editor && editingItem !== undefined && <ReminderEditor key={editor.id ?? 'new'} item={editingItem}
        onClose={() => setEditor(undefined)} onSave={(draft) => update(() => reminders.save(editor.id, draft))} />}
      {deleting && <ConfirmDialog open onOpenChange={(open) => { if (!open) setDeleting(undefined) }}
        title="删除提醒？" description={`删除后将不再提醒「${deleting.title}」。`} confirmLabel="删除提醒"
        onConfirm={() => void update(() => reminders.remove(deleting.id))
          .then(() => setEditor((current) => current?.id === deleting.id ? undefined : current))
          .catch((failure) => notify('无法删除提醒', String(failure)))} />}
    </section>
  )
}
