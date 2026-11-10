import { useEffect, useMemo, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import * as Tabs from '@radix-ui/react-tabs'
import {
  ArrowUpRight, ChevronDown, CircleAlert, CircleStop, Code2, Copy, ExternalLink,
  ArrowDownToLine, ArrowUpToLine, FileCode2, Folder, FolderOpen, Gauge, Pin, PinOff, Maximize2, MoreHorizontal, Pencil, Play, Plus, RefreshCw,
  RotateCw, Search, SquareTerminal, Trash2, X,
} from 'lucide-react'
import type { Project, QuickCommand } from '../types'
import type { ProjectBackend, ProjectLog } from '../backend'
import { initialLogs } from '../data'
import { projectStatusDot as statusDot, projectStatusTitle as statusTitle } from '../projectStatus'
import LogText from './LogText'
import ProjectCommands from './ProjectCommands'
import ProjectRunControl from './ProjectRunControl'
import { Button, ConfirmDialog, FieldLabel, IconButton, Modal, cn } from './ui'

const filters = [
  { id: 'all', label: '全部' },
  { id: 'running', label: '运行中' },
  { id: 'ready', label: '可运行' },
  { id: 'attention', label: '待配置' },
]

function ProjectMark({ project, large = false }: { project: Project; large?: boolean }) {
  return <span className={cn('project-mark', `tone-${project.tone}`, large && 'project-mark-large')}>{project.initials}</span>
}

function StatusLabel({ project }: { project: Project }) {
  if (project.status === 'running') return <span className="status-label status-running"><span />运行中{project.port ? ` · :${project.port}` : ''}</span>
  if (project.status === 'starting') return <span className="status-label status-starting"><RefreshCw size={12} className="spin" />启动中</span>
  if (project.status === 'stopping') return <span className="status-label status-starting"><RefreshCw size={12} className="spin" />停止中</span>
  if (project.status === 'unmanaged') return <span className="status-label status-attention"><CircleAlert size={12} />未托管</span>
  if (!project.runnable) return <span className="status-label status-attention"><CircleAlert size={12} />待配置</span>
  return <span className="status-label status-stopped"><span />未运行</span>
}

export default function ProjectsView({ projects, setProjects, notify, backend, scanRoots = [], nativeLogs = {}, loadLogs, clearNativeLogs, refreshBootstrap }: {
  projects: Project[]
  setProjects: Dispatch<SetStateAction<Project[]>>
  notify: (title: string, description?: string) => void
  backend?: ProjectBackend
  scanRoots?: string[]
  nativeLogs?: Record<string, ProjectLog[]>
  loadLogs?: (id: string) => void
  clearNativeLogs?: (id: string) => void
  refreshBootstrap?: () => Promise<void>
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [selectedId, setSelectedId] = useState<string | null>('atlas')
  const [scanning, setScanning] = useState(false)
  const [commandOpen, setCommandOpen] = useState(false)
  const [commandDraft, setCommandDraft] = useState('')
  const [logsOpen, setLogsOpen] = useState(false)
  const logsScrollRef = useRef<HTMLDivElement | null>(null)
  const logsPinnedRef = useRef(true)
  const [nameOpen, setNameOpen] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [savingName, setSavingName] = useState(false)
  const [removeOpen, setRemoveOpen] = useState(false)
  const [logs, setLogs] = useState(initialLogs)
  const selected = projects.find((project) => project.id === selectedId) ?? null
  const visibleLogs = backend && selected ? (nativeLogs[selected.id] ?? []) : logs
  useEffect(() => {
    if (!logsOpen) return
    const viewer = logsScrollRef.current
    if (viewer && logsPinnedRef.current) viewer.scrollTop = viewer.scrollHeight
  }, [logsOpen, visibleLogs])

  const scrollLogsTo = (edge: 'top' | 'bottom') => {
    const viewer = logsScrollRef.current
    if (!viewer) return
    viewer.scrollTo({ top: edge === 'top' ? 0 : viewer.scrollHeight, behavior: 'smooth' })
    logsPinnedRef.current = edge === 'bottom'
  }
  const handleLogsScroll = () => {
    const viewer = logsScrollRef.current
    if (!viewer) return
    logsPinnedRef.current = viewer.scrollHeight - viewer.scrollTop - viewer.clientHeight < 48
  }

  const logLines = visibleLogs.length ? visibleLogs.map((log, index) => <div className={cn('log-line', `log-${log.tone}`)} key={`${log.time}-${index}`}><time>{log.time}</time><LogText text={log.text} tone={log.tone} /></div>) : <span className="log-empty">日志已清空，新的输出会显示在这里。</span>

  const visibleProjects = useMemo(() => projects.filter((project) => {
    const matchesQuery = `${project.name} ${project.path} ${project.kind}`.toLowerCase().includes(query.toLowerCase())
    const matchesFilter = filter === 'all'
      || (filter === 'running' && ['running', 'starting', 'stopping'].includes(project.status))
      || (filter === 'ready' && project.runnable)
      || (filter === 'attention' && !project.runnable)
    return matchesQuery && matchesFilter
  }), [projects, query, filter]).sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))


  const renderCard = (project: Project) => (
                <article className={cn('project-row', selectedId === project.id && 'selected', project.pinned && 'is-pinned')} key={project.id}>
                    <button className="project-select" onClick={() => selectProject(project)}>
                      <ProjectMark project={project} />
                      <span className="project-copy">
                        <span className="project-name-line"><strong>{project.name}</strong>{project.manual && <span className="manual-chip">手动</span>}<span className={cn('status-dot', statusDot(project))} title={statusTitle(project)} aria-label={statusTitle(project)} /></span>
                        <span className="project-path">{project.path}</span>
                      </span>
                    </button>
                    <div className="project-actions">
                      <ProjectRunControl project={project} onRunDev={() => void runProject(project)} onRunQuick={(command) => void runQuick(project, command)} onStop={() => void stopProject(project)} onConfigure={() => openCommand(project)} />
                      <DropdownMenu.Root>
                        <DropdownMenu.Trigger asChild><IconButton label={`打开 ${project.name}`} className="row-open"><FolderOpen size={14} /></IconButton></DropdownMenu.Trigger>
                        <DropdownMenu.Portal><DropdownMenu.Content className="dropdown-content" align="start" sideOffset={5}>
                          {['Finder', 'VS Code', 'Cursor', 'Terminal'].map((target) => <DropdownMenu.Item key={target} onSelect={() => openTarget(project, target)}>{target === 'Finder' ? <Folder size={15} /> : target === 'Terminal' ? <SquareTerminal size={15} /> : <Code2 size={15} />}{target}</DropdownMenu.Item>)}
                        </DropdownMenu.Content></DropdownMenu.Portal>
                      </DropdownMenu.Root>
                      <IconButton label={project.pinned ? `取消置顶 ${project.name}` : `置顶 ${project.name}`} className={cn('row-pin', project.pinned && 'is-pinned')} onClick={() => void togglePin(project)}>{project.pinned ? <PinOff size={14} /> : <Pin size={14} />}</IconButton>
                      <DropdownMenu.Root>
                        <DropdownMenu.Trigger asChild><IconButton label={`${project.name} 更多操作`} className="row-more"><MoreHorizontal size={16} /></IconButton></DropdownMenu.Trigger>
                        <DropdownMenu.Portal><DropdownMenu.Content className="dropdown-content" align="end" sideOffset={5}>
                          <DropdownMenu.Item onSelect={() => void togglePin(project)}>{project.pinned ? <PinOff size={15} /> : <Pin size={15} />}{project.pinned ? '取消置顶' : '置顶项目'}</DropdownMenu.Item>
                          <DropdownMenu.Item onSelect={() => openRename(project)}><Pencil size={15} />自定义项目名称</DropdownMenu.Item>
                          <DropdownMenu.Item onSelect={() => openCommand(project)}><SquareTerminal size={15} />编辑启动命令</DropdownMenu.Item>
                          {project.status === 'running' && <DropdownMenu.Item onSelect={() => restartProject(project)}><RotateCw size={15} />重启服务</DropdownMenu.Item>}
                          <DropdownMenu.Item onSelect={() => void copyPath(project.path)}><Copy size={15} />复制路径</DropdownMenu.Item>
                          <DropdownMenu.Separator />
                          <DropdownMenu.Item className="danger-item" disabled={['running', 'starting', 'stopping'].includes(project.status)} onSelect={() => { setSelectedId(project.id); setRemoveOpen(true) }}><Trash2 size={15} />{['running', 'starting', 'stopping'].includes(project.status) ? '先停止服务再移除' : '从列表移除'}</DropdownMenu.Item>
                        </DropdownMenu.Content></DropdownMenu.Portal>
                      </DropdownMenu.Root>
                    </div>
                  </article>
  )

  const pinnedProjects = visibleProjects.filter((project) => project.pinned)
  const unpinnedProjects = visibleProjects.filter((project) => !project.pinned)

  const selectProject = (project: Project) => {
    setSelectedId(project.id)
    if (backend) loadLogs?.(project.id)
    else if (project.id === 'atlas') setLogs(initialLogs)
    else setLogs([{ time: '14:42:10', text: project.status === 'running' ? `Process attached · listening on :${project.port}` : 'No active process. Run the project to stream logs here.', tone: 'muted' }])
  }

  const runProject = async (project: Project) => {
    if (!project.runnable || !project.command.trim()) {
      setCommandDraft(project.command)
      setSelectedId(project.id)
      setCommandOpen(true)
      return
    }
    setSelectedId(project.id)
    setProjects((items) => items.map((item) => item.id === project.id ? { ...item, status: 'starting' } : item))
    if (backend) {
      try {
        await backend.start(project.id)
        notify(`${project.name} 已启动`, '进程由 Dockyard 托管，端口将独立检测')
      } catch (error) {
        setProjects((items) => items.map((item) => item.id === project.id ? { ...item, status: 'stopped' } : item))
        notify(`${project.name} 启动失败`, String(error))
      }
      return
    }
    setLogs([{ time: '14:43:01', text: project.command.replaceAll('\n', ' && '), tone: 'command' }, { time: '14:43:01', text: 'Starting managed process…', tone: 'muted' }])
    window.setTimeout(() => {
      setProjects((items) => items.map((item) => item.id === project.id ? { ...item, status: 'running', port: item.port ?? 5173 } : item))
      setLogs((items) => [...items, { time: '14:43:02', text: `Ready · http://localhost:${project.port ?? 5173}`, tone: 'success' }])
      notify(`${project.name} 已启动`, `应用正在托管进程 · 端口 ${project.port ?? 5173}`)
    }, 850)
  }

  const runQuick = async (project: Project, command: QuickCommand) => {
    setSelectedId(project.id)
    if (!backend) {
      await runProject({ ...project, runnable: true, command: command.command })
      return
    }
    setProjects((items) => items.map((item) => item.id === project.id ? { ...item, status: 'starting' } : item))
    try { await backend.runQuickCommand(project.id, command.id); loadLogs?.(project.id); notify(`正在运行 ${command.name}`) }
    catch (error) {
      setProjects((items) => items.map((item) => item.id === project.id ? { ...item, status: 'stopped' } : item))
      notify('启动失败', String(error))
    }
  }

  const stopProject = async (project: Project) => {
    if (backend) {
      try {
        await backend.stop(project.id)
        notify(`${project.name} 正在停止`, '只向本次托管进程组发送终止信号')
      } catch (error) { notify('停止失败', String(error)) }
      return
    }
    setProjects((items) => items.map((item) => item.id === project.id ? { ...item, status: 'stopped', port: undefined } : item))
    setLogs((items) => [...items, { time: '14:43:18', text: 'Process stopped by user · exit code 0', tone: 'muted' }])
    notify(`${project.name} 已停止`, '仅停止由 Dockyard 托管的进程')
  }

  const restartProject = async (project: Project) => {
    if (backend) {
      try { await backend.restart(project.id); notify(`${project.name} 已重启`) }
      catch (error) { notify('重启失败', String(error)) }
    } else await runProject(project)
  }

  const openCommand = (project: Project) => {
    setSelectedId(project.id)
    setCommandDraft(project.command)
    setCommandOpen(true)
  }

  const folderName = (project: Project) => project.folderName ?? project.path.split('/').filter(Boolean).pop() ?? project.name
  const openRename = (project: Project) => {
    setSelectedId(project.id)
    setNameDraft(project.customName ?? '')
    setNameOpen(true)
  }
  const saveName = async () => {
    if (!selected) return
    setSavingName(true)
    try {
      if (backend) setProjects(await backend.renameProject(selected.id, nameDraft))
      else {
        const customName = nameDraft.trim() || null
        const name = customName ?? folderName(selected)
        const initials = name.split(/[\s_-]+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join('').toUpperCase() || 'PR'
        setProjects((current) => current.map((project) => project.id === selected.id ? { ...project, name, folderName: folderName(project), customName, initials } : project))
      }
      setNameOpen(false)
      notify(nameDraft.trim() ? '项目名称已更新' : '已恢复文件夹名称')
    } catch (error) { notify('名称保存失败', String(error)) }
    finally { setSavingName(false) }
  }

  const saveCommand = async () => {
    if (!selected || (!backend && !commandDraft.trim())) return
    if (backend) {
      try {
        const updated = await backend.saveCommand(selected.id, commandDraft.trim())
        setProjects(updated)
        setCommandOpen(false)
        notify('启动命令已保存', commandDraft.trim() ? `${selected.name} 将使用手动配置运行` : '已恢复自动识别配置')
      } catch (error) { notify('保存命令失败', String(error)) }
      return
    }
    setProjects((items) => items.map((item) => item.id === selected.id ? { ...item, command: commandDraft.trim(), runnable: true, manual: true, issue: undefined } : item))
    setCommandOpen(false)
    notify('启动命令已保存', `${selected.name} 将使用手动配置运行`)
  }

  const removeProject = async () => {
    if (!selected) return
    const name = selected.name
    if (backend) {
      try {
        setProjects(await backend.removeProject(selected.id))
        setSelectedId(null)
        notify(`${name} 已从列表移除`, '源文件未修改；后续扫描将忽略此路径')
      } catch (error) { notify('移除失败', String(error)) }
      return
    }
    setProjects((items) => items.filter((item) => item.id !== selected.id))
    setSelectedId(null)
    notify(`${name} 已从列表移除`, '源文件未修改；后续扫描将忽略此路径')
  }

  const scan = async () => {
    setScanning(true)
    if (backend) {
      try {
        setProjects(await backend.scanAll())
        notify('扫描完成', '真实目录索引已更新，未执行任何项目脚本')
      } catch (error) { notify('扫描失败', String(error)) }
      finally { setScanning(false) }
      return
    }
    window.setTimeout(() => {
      setScanning(false)
      notify('扫描完成', '检查了 2 个根目录，没有发现新项目')
    }, 900)
  }

  const addScanRoot = async () => {
    if (!backend) return notify('添加扫描目录', '浏览器原型不会访问真实文件系统')
    try {
      const updated = await backend.addScanRoot()
      if (updated) {
        setProjects(updated)
        await refreshBootstrap?.()
        notify('扫描目录已添加', '已完成第一次扫描')
      }
    } catch (error) { notify('添加目录失败', String(error)) }
  }

  const addManualProject = async () => {
    if (!backend) return notify('手动添加项目', '浏览器原型不会访问真实文件系统')
    try {
      const updated = await backend.addProject()
      if (updated) { setProjects(updated); notify('项目已添加', '请确认或配置启动命令') }
    } catch (error) { notify('添加项目失败', String(error)) }
  }

  const togglePin = async (project: Project) => {
    try {
      if (backend) setProjects(await backend.pinProject(project.id, !project.pinned))
      else setProjects((items) => items.map((item) => item.id === project.id ? { ...item, pinned: !item.pinned } : item))
      notify(project.pinned ? '已取消置顶' : '已置顶', project.name)
    } catch (error) { notify('置顶设置失败', String(error)) }
  }

  const copyPath = async (path: string) => {
    try {
      if (backend) await backend.copyText(path)
      else await navigator.clipboard.writeText(path)
      notify('项目路径已复制')
    } catch (error) { notify('复制失败', String(error)) }
  }

  const openTarget = async (project: Project, target: string) => {
    if (backend) {
      try { await backend.openProject(project.id, target) }
      catch (error) { notify(`无法使用 ${target} 打开`, String(error)) }
    } else notify(`使用 ${target} 打开`, project.path)
  }

  return (
    <section className="view projects-view">
      <header className="view-header">
        <div><span className="eyebrow">DEVELOPER WORKSPACE</span><h1>项目管理</h1><p>分散的目录，一个清晰的起点。</p></div>
        <div className="header-actions">
          <DropdownMenu.Root><DropdownMenu.Trigger asChild><Button><Plus size={15} />添加<ChevronDown size={12} /></Button></DropdownMenu.Trigger><DropdownMenu.Portal><DropdownMenu.Content className="dropdown-content" align="end"><DropdownMenu.Item onSelect={addScanRoot}><FolderOpen size={15} />添加扫描目录</DropdownMenu.Item><DropdownMenu.Item onSelect={addManualProject}><FileCode2 size={15} />手动添加项目</DropdownMenu.Item></DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>
          <Button variant="primary" onClick={scan} disabled={scanning}><RefreshCw size={15} className={scanning ? 'spin' : ''} />{scanning ? '扫描中' : '重新扫描'}</Button>
        </div>
      </header>

      <div className="project-workspace">
        <div className="project-browser">
          <div className="project-toolbar">
            <div className="search-field"><Search size={14} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索名称、路径或类型…" aria-label="搜索项目" />{query && <button onClick={() => setQuery('')} aria-label="清除搜索"><X size={13} /></button>}</div>
            <Tabs.Root value={filter} onValueChange={setFilter}><Tabs.List className="filter-tabs" aria-label="筛选项目">
              {filters.map((item) => <Tabs.Trigger key={item.id} value={item.id}>{item.label}{item.id === 'running' && <span>{projects.filter((p) => p.status === 'running').length}</span>}</Tabs.Trigger>)}
            </Tabs.List></Tabs.Root>
            <span className="project-count">{visibleProjects.length} 个项目</span>
          </div>
          <div className="list-meta-row">
            <span className="status-legend" aria-label="状态点图例">
              <span><i className="status-dot is-running" />运行中</span>
              <span><i className="status-dot is-busy" />启动 / 停止中</span>
              <span><i className="status-dot is-idle" />未运行</span>
              <span><i className="status-dot is-config" />待配置</span>
              <span><i className="status-dot is-attention" />未托管</span>
            </span>
            <span className="scan-root-note"><FolderOpen size={12} />{scanRoots.length ? scanRoots.slice(0, 2).map((root) => <span key={root}>{root.replace(/^\/Users\/[^/]+/, '~')}</span>) : <span>{backend ? '尚未添加扫描目录' : '~/Develop · ~/Lab'}</span>}<span className="scan-note-end">仅扫描第一层</span></span>
          </div>
          <div className="project-list">
            {pinnedProjects.length > 0 && <div className="pinned-group">
              <div className="pinned-group-heading"><Pin size={11} />置顶 · {pinnedProjects.length}</div>
              <div className="pinned-group-grid">{pinnedProjects.map(renderCard)}</div>
            </div>}
            {unpinnedProjects.length > 0 && <div className="regular-group">{unpinnedProjects.map(renderCard)}</div>}
            {visibleProjects.length === 0 && <div className="inline-empty"><Search size={24} /><strong>没有匹配的项目</strong><span>试试其他关键词或筛选条件。</span></div>}
          </div>
          <footer className="project-list-footer"><span><span className="online-dot" />索引已更新</span><span>最后扫描：今天 14:40</span></footer>
        </div>

        {selected ? <aside className="project-detail">
          <div className="detail-topbar"><span>项目详情</span><IconButton label="关闭详情" onClick={() => setSelectedId(null)}><X size={16} /></IconButton></div>
          <div className="detail-project-heading"><ProjectMark project={selected} large /><div><div className="detail-project-title"><h2>{selected.name}</h2><IconButton label="自定义项目名称" onClick={() => openRename(selected)}><Pencil size={12} /></IconButton></div><StatusLabel project={selected} /></div></div>
          <div className="detail-path"><Folder size={14} /><span>{selected.path}</span><IconButton label="复制路径" onClick={() => void copyPath(selected.path)}><Copy size={13} /></IconButton></div>
          {selected.issue && <div className="attention-callout"><CircleAlert size={16} /><div><strong>还不能自动运行</strong><p>{selected.issue}</p></div></div>}
          <div className="command-block">
            <div><span>启动命令</span><button onClick={() => openCommand(selected)}>编辑</button></div>
            <pre>{selected.command || '尚未配置启动命令'}</pre>
            <span className="command-source"><SquareTerminal size={12} />zsh · 项目根目录{selected.manual ? ' · 手动配置' : ' · 自动识别'}</span>
          </div>
          <ProjectCommands key={selected.id} project={selected} backend={backend} setProjects={setProjects} notify={notify} onRun={(project, command) => void runQuick(project, command)} />
          <div className="runtime-metrics">
            <div><Gauge size={15} /><span>运行状态</span><strong>{selected.status === 'running' ? '进程运行中' : selected.status === 'starting' ? '正在启动' : selected.status === 'stopping' ? '正在停止' : selected.status === 'unmanaged' ? '状态未知' : '进程未运行'}</strong></div>
            <div><ExternalLink size={15} /><span>监听端口</span><strong>{selected.port ? `localhost:${selected.port}` : '—'}</strong></div>
          </div>
          <div className="logs-heading"><span>运行日志</span><div><span className="live-indicator">LIVE</span><IconButton label="放大查看日志" onClick={() => setLogsOpen(true)}><Maximize2 size={13} /></IconButton><IconButton label="清空日志" className="is-danger" onClick={() => { if (backend && selected) { clearNativeLogs?.(selected.id); void backend.clearLogs(selected.id) } else setLogs([]) }}><Trash2 size={13} /></IconButton></div></div>
          <div className="log-viewer">{logLines}</div>
          <div className="detail-actions">
            {selected.status === 'running' ? <><Button variant="danger-soft" onClick={() => stopProject(selected)}><CircleStop size={15} />停止</Button><Button variant="primary" onClick={() => restartProject(selected)}><RotateCw size={15} />重启</Button></> : ['starting', 'stopping'].includes(selected.status) ? <Button disabled><RefreshCw size={14} className="spin" />{selected.status === 'starting' ? '正在启动' : '正在停止'}</Button> : <Button variant="run" onClick={() => runProject(selected)}><Play size={14} fill="currentColor" />{selected.runnable ? '运行 Dev' : '配置并运行'}</Button>}
            {selected.port && <IconButton label="在浏览器中打开" onClick={() => { const url = `http://localhost:${selected.port}`; if (backend) void backend.openUrl(url).catch((error) => notify('打开失败', String(error))); else notify('打开本地服务', url) }}><ArrowUpRight size={16} /></IconButton>}
          </div>
        </aside> : null}
      </div>

      <Modal open={commandOpen} onOpenChange={setCommandOpen} title="配置启动命令" description={selected ? `${selected.name} · 所有命令在同一 zsh 会话中执行` : ''}>
        <div className="dialog-body"><FieldLabel htmlFor="run-command">启动命令</FieldLabel><textarea id="run-command" className="command-input" value={commandDraft} onChange={(event) => setCommandDraft(event.target.value)} placeholder={'nvm use 16\npnpm dev'} spellCheck={false} /><p className="field-help">支持多行命令；上一行失败时停止执行。手动配置会覆盖自动识别结果。</p><div className="shell-note"><SquareTerminal size={15} /><span>工作目录：{selected?.path}</span></div></div>
        <div className="dialog-actions"><Button onClick={() => setCommandOpen(false)}>取消</Button><Button variant="primary" onClick={saveCommand} disabled={!backend && !commandDraft.trim()}>保存命令</Button></div>
      </Modal>
      <Modal open={nameOpen} onOpenChange={setNameOpen} title="自定义项目名称" description="只修改 Dockyard 中的显示名称，不会重命名磁盘文件夹。">
        <div className="dialog-body project-name-form"><FieldLabel htmlFor="project-display-name">显示名称</FieldLabel><input id="project-display-name" value={nameDraft} maxLength={100} onChange={(event) => setNameDraft(event.target.value)} placeholder={selected ? folderName(selected) : ''} /><p className="field-help">默认使用文件夹名称：{selected ? folderName(selected) : ''}。留空即可恢复默认名称，重新扫描会保留自定义名称。</p></div>
        <div className="dialog-actions"><Button onClick={() => setNameDraft('')}>恢复文件夹名</Button><Button onClick={() => setNameOpen(false)}>取消</Button><Button variant="primary" disabled={savingName} onClick={() => void saveName()}>{savingName ? '保存中…' : '保存名称'}</Button></div>
      </Modal>
      <Modal open={logsOpen} onOpenChange={setLogsOpen} title={`运行日志 · ${selected?.name ?? ''}`} description="实时输出，内容与详情面板同步；文本可直接选择复制。" wide>
        <div className="dialog-body log-expanded-body">
          <div className="log-viewer log-viewer-expanded" ref={logsScrollRef} onScroll={handleLogsScroll}>{logLines}</div>
          <div className="log-nav-buttons"><button type="button" className="log-nav-button" aria-label="返回顶部" title="返回顶部" onClick={() => scrollLogsTo('top')}><ArrowUpToLine size={14} /></button><button type="button" className="log-nav-button" aria-label="返回底部" title="返回底部" onClick={() => scrollLogsTo('bottom')}><ArrowDownToLine size={14} /></button></div>
        </div>
        <div className="dialog-actions"><Button onClick={() => { if (backend && selected) { clearNativeLogs?.(selected.id); void backend.clearLogs(selected.id) } else setLogs([]) }}>清空日志</Button><Button variant="primary" onClick={() => setLogsOpen(false)}>关闭</Button></div>
      </Modal>
      <ConfirmDialog open={removeOpen} onOpenChange={setRemoveOpen} title={`移除 ${selected?.name ?? '项目'}？`} description="只会从 Dockyard 移除并忽略此路径，不会删除或修改磁盘中的任何项目文件。" confirmLabel="仅从这里移除" onConfirm={removeProject} />
    </section>
  )
}
