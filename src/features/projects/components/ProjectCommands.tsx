import { useEffect, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { Pencil, Play, Plus, Terminal, Trash2 } from 'lucide-react'
import type { ProjectBackend } from '../../../lib/backend'
import type { Project, QuickCommand, ScriptEntry } from '../../../types'
import { Button, FieldLabel, IconButton, Modal } from '../../../components/ui'

export default function ProjectCommands({ project, backend, setProjects, notify, onRun }: {
  project: Project
  backend?: ProjectBackend
  setProjects: Dispatch<SetStateAction<Project[]>>
  notify: (title: string, description?: string) => void
  onRun: (project: Project, command: QuickCommand) => void
}) {
  const [scripts, setScripts] = useState<ScriptEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<QuickCommand | null>(null)
  const [name, setName] = useState('')
  const [command, setCommand] = useState('')
  const [source, setSource] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    let active = true
    setLoading(true)
    const request = backend ? backend.getProjectScripts(project.id) : Promise.resolve([
      { name: 'dev', command: 'vite --host', runCommand: project.command || 'pnpm run dev' },
      { name: 'build', command: 'tsc -b && vite build', runCommand: 'pnpm run build' },
      { name: 'preview', command: 'vite preview', runCommand: 'pnpm run preview' },
    ])
    void request.then((items) => { if (active) { setScripts(items); setError('') } }).catch((reason) => { if (active) setError(String(reason)) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [project.id, project.command, backend])

  const edit = (item?: QuickCommand, script?: ScriptEntry) => {
    setEditing(item ?? null)
    setName(item?.name ?? script?.name ?? '')
    setCommand(item?.command ?? script?.runCommand ?? '')
    setSource(script?.name ?? '')
    setOpen(true)
  }
  const save = async () => {
    if (!name.trim() || !command.trim()) return
    setSaving(true)
    try {
      if (backend) setProjects(await backend.saveQuickCommand(project.id, editing?.id ?? null, name.trim(), command))
      else {
        if (project.quickCommands?.some((item) => item.name === name.trim() && item.id !== editing?.id)) throw new Error('快捷命令名称已存在')
        const item = { id: editing?.id ?? crypto.randomUUID(), projectId: project.id, name: name.trim(), command }
        setProjects((items) => items.map((entry) => entry.id === project.id ? { ...entry, quickCommands: [...(entry.quickCommands ?? []).filter((old) => old.id !== item.id), item] } : entry))
      }
      setOpen(false)
      notify(editing ? '快捷命令已更新' : '快捷命令已添加', '可在项目列表中直接运行')
    } catch (reason) { notify('保存失败', String(reason)) }
    finally { setSaving(false) }
  }
  const remove = async (item: QuickCommand) => {
    try {
      if (backend) setProjects(await backend.deleteQuickCommand(project.id, item.id))
      else setProjects((items) => items.map((entry) => entry.id === project.id ? { ...entry, quickCommands: entry.quickCommands?.filter((old) => old.id !== item.id) } : entry))
    } catch (reason) { notify('删除失败', String(reason)) }
  }

  return <div className="project-script-tools">
    <section className="script-section">
      <div className="detail-section-heading"><span>项目脚本</span><small>package.json · {scripts.length}</small></div>
      <div className="script-list">
        {loading ? <p className="script-empty">读取脚本…</p> : error ? <p className="script-error">{error}</p> : scripts.length ? scripts.map((script) =>
          <div className="script-entry" key={script.name}>
            <div><strong>{script.name}</strong><code title={script.command}>{script.command || '空脚本'}</code></div>
            <IconButton label={`添加 ${script.name} 快捷命令`} onClick={() => edit(undefined, script)}><Plus size={13} /></IconButton>
          </div>) : <p className="script-empty">此项目未声明 scripts，可直接添加自定义命令。</p>}
      </div>
    </section>
    <section className="script-section">
      <div className="detail-section-heading"><span>快捷命令</span><button className="text-link command-add-button" onClick={() => edit()}><Plus size={12} />新增命令</button></div>
      {project.quickCommands?.length ? project.quickCommands.map((item) => <div className="saved-command" key={item.id}>
        <span className="saved-command-name" title={item.command}>{item.name}</span>
        <button type="button" className="saved-command-run" aria-label={`运行 ${item.name}`} disabled={['running', 'starting', 'stopping'].includes(project.status)} onClick={() => onRun(project, item)} title={item.command}><Play size={11} /><span>运行</span></button>
        <IconButton label={`编辑 ${item.name}`} className="saved-command-action" onClick={() => edit(item)}><Pencil size={12} /></IconButton>
        <IconButton label={`删除 ${item.name}`} className="saved-command-action is-danger" onClick={() => void remove(item)}><Trash2 size={12} /></IconButton>
      </div>) : <p className="script-empty">将常用脚本加入列表，或编写多行命令。</p>}
    </section>
    <Modal open={open} onOpenChange={setOpen} title={editing ? '编辑快捷命令' : '新增快捷命令'} description={`${project.name} · 保存后显示在项目列表中`}>
      <div className="dialog-body command-form">
        <FieldLabel htmlFor="quick-command-source">从项目脚本选择</FieldLabel>
        <select id="quick-command-source" value={source} onChange={(event) => { setSource(event.target.value); const script = scripts.find((item) => item.name === event.target.value); if (script) { setName(script.name); setCommand(script.runCommand) } }}><option value="">自定义命令</option>{scripts.map((script) => <option key={script.name} value={script.name}>{script.name}</option>)}</select>
        <FieldLabel htmlFor="quick-command-name">显示名称</FieldLabel><input id="quick-command-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：开发、构建、检查" />
        <FieldLabel htmlFor="quick-command-body">命令内容</FieldLabel><textarea id="quick-command-body" className="command-input" value={command} onChange={(event) => setCommand(event.target.value)} placeholder={'nvm use 22\nyarn run build'} spellCheck={false} />
        <p className="field-help">可编辑所选脚本的运行命令，支持多行；同一项目同时运行一个命令。</p><div className="shell-note"><Terminal size={13} /><span>{project.path}</span></div>
      </div>
      <div className="dialog-actions"><Button onClick={() => setOpen(false)}>取消</Button><Button variant="primary" disabled={saving || !name.trim() || !command.trim()} onClick={() => void save()}>{saving ? '保存中…' : '保存快捷命令'}</Button></div>
    </Modal>
  </div>
}
