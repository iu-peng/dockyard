import { useCallback, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { initialLogs } from '../../../data/seed'
import type { AppBackend, ProjectLog } from '../../../lib/backend'
import { folderNameFromPath } from '../../../lib/paths'
import type { Notify, Project, QuickCommand } from '../../../types'

export interface ProjectActionsOptions {
  projects: Project[]
  setProjects: Dispatch<SetStateAction<Project[]>>
  notify: Notify
  backend?: AppBackend
  loadLogs?: (id: string) => void
  clearNativeLogs?: (id: string) => void
  refreshBootstrap?: () => Promise<void>
}

export interface ProjectActions {
  selectedId: string | null
  setSelectedId: (id: string | null) => void
  selected: Project | null
  scanning: boolean
  logs: ProjectLog[]
  commandOpen: boolean
  setCommandOpen: (open: boolean) => void
  logsOpen: boolean
  setLogsOpen: (open: boolean) => void
  commandDraft: string
  setCommandDraft: (command: string) => void
  nameOpen: boolean
  setNameOpen: (open: boolean) => void
  nameDraft: string
  setNameDraft: (name: string) => void
  savingName: boolean
  removeOpen: boolean
  setRemoveOpen: (open: boolean) => void
  folderName: (project: Project) => string
  selectProject: (project: Project) => void
  runProject: (project: Project) => Promise<void>
  runQuick: (project: Project, command: QuickCommand) => Promise<void>
  stopProject: (project: Project) => Promise<void>
  restartProject: (project: Project) => Promise<void>
  openCommand: (project: Project) => void
  openRename: (project: Project) => void
  saveName: () => Promise<void>
  saveCommand: () => Promise<void>
  removeProject: () => Promise<void>
  scan: () => Promise<void>
  addScanRoot: () => Promise<void>
  addManualProject: () => Promise<void>
  togglePin: (project: Project) => Promise<void>
  copyPath: (project: Project) => Promise<void>
  openTarget: (project: Project, target: string) => Promise<void>
  clearLogs: (project: Project) => void
}

/**
 * 项目页的全部命令式操作：启停、命令与名称保存、扫描、置顶、复制路径与打开方式。
 * 页面组件只负责把这些动作绑定到 UI 上。
 */
export function useProjectActions({
  projects, setProjects, notify, backend, loadLogs, clearNativeLogs, refreshBootstrap,
}: ProjectActionsOptions): ProjectActions {
  const [selectedId, setSelectedId] = useState<string | null>('atlas')
  const [scanning, setScanning] = useState(false)
  const [commandOpen, setCommandOpen] = useState(false)
  const [logsOpen, setLogsOpen] = useState(false)
  const [commandDraft, setCommandDraft] = useState('')
  const [nameOpen, setNameOpen] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [savingName, setSavingName] = useState(false)
  const [removeOpen, setRemoveOpen] = useState(false)
  const [logs, setLogs] = useState(initialLogs)

  const selected = projects.find((project) => project.id === selectedId) ?? null
  const folderName = (project: Project) => project.folderName ?? folderNameFromPath(project.path)

  const selectProject = useCallback((project: Project) => {
    setSelectedId(project.id)
    if (backend) loadLogs?.(project.id)
    else if (project.id === 'atlas') setLogs(initialLogs)
    else setLogs([{
      time: '14:42:10',
      text: project.status === 'running'
        ? `Process attached · listening on :${project.port}`
        : 'No active process. Run the project to stream logs here.',
      tone: 'muted',
    }])
  }, [backend, loadLogs])

  const runProject = useCallback(async (project: Project) => {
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
    setLogs([
      { time: '14:43:01', text: project.command.replaceAll('\n', ' && '), tone: 'command' },
      { time: '14:43:01', text: 'Starting managed process…', tone: 'muted' },
    ])
    window.setTimeout(() => {
      setProjects((items) => items.map((item) => item.id === project.id ? { ...item, status: 'running', port: item.port ?? 5173 } : item))
      setLogs((items) => [...items, { time: '14:43:02', text: `Ready · http://localhost:${project.port ?? 5173}`, tone: 'success' }])
      notify(`${project.name} 已启动`, `应用正在托管进程 · 端口 ${project.port ?? 5173}`)
    }, 850)
  }, [backend, notify, setProjects])

  const runQuick = useCallback(async (project: Project, command: QuickCommand) => {
    setSelectedId(project.id)
    if (!backend) {
      await runProject({ ...project, runnable: true, command: command.command })
      return
    }
    setProjects((items) => items.map((item) => item.id === project.id ? { ...item, status: 'starting' } : item))
    try {
      await backend.runQuickCommand(project.id, command.id)
      loadLogs?.(project.id)
      notify(`正在运行 ${command.name}`)
    } catch (error) {
      setProjects((items) => items.map((item) => item.id === project.id ? { ...item, status: 'stopped' } : item))
      notify('启动失败', String(error))
    }
  }, [backend, loadLogs, notify, runProject, setProjects])

  const stopProject = useCallback(async (project: Project) => {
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
  }, [backend, notify, setProjects])

  const restartProject = useCallback(async (project: Project) => {
    if (backend) {
      try { await backend.restart(project.id); notify(`${project.name} 已重启`) }
      catch (error) { notify('重启失败', String(error)) }
    } else await runProject(project)
  }, [backend, notify, runProject])

  const openCommand = useCallback((project: Project) => {
    setSelectedId(project.id)
    setCommandDraft(project.command)
    setCommandOpen(true)
  }, [])

  const openRename = useCallback((project: Project) => {
    setSelectedId(project.id)
    setNameDraft(project.customName ?? '')
    setNameOpen(true)
  }, [])

  const saveName = useCallback(async () => {
    if (!selected) return
    setSavingName(true)
    try {
      if (backend) setProjects(await backend.renameProject(selected.id, nameDraft))
      else {
        const customName = nameDraft.trim() || null
        const name = customName ?? folderName(selected)
        const initials = name.split(/[\s_-]+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join('').toUpperCase() || 'PR'
        setProjects((current) => current.map((project) => project.id === selected.id
          ? { ...project, name, folderName: folderName(project), customName, initials }
          : project))
      }
      setNameOpen(false)
      notify(nameDraft.trim() ? '项目名称已更新' : '已恢复文件夹名称')
    } catch (error) { notify('名称保存失败', String(error)) }
    finally { setSavingName(false) }
  }, [backend, nameDraft, notify, selected, setProjects])

  const saveCommand = useCallback(async () => {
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
    setProjects((items) => items.map((item) => item.id === selected.id
      ? { ...item, command: commandDraft.trim(), runnable: true, manual: true, issue: undefined }
      : item))
    setCommandOpen(false)
    notify('启动命令已保存', `${selected.name} 将使用手动配置运行`)
  }, [backend, commandDraft, notify, selected, setProjects])

  const removeProject = useCallback(async () => {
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
  }, [backend, notify, selected, setProjects])

  const scan = useCallback(async () => {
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
  }, [backend, notify, setProjects])

  const addScanRoot = useCallback(async () => {
    if (!backend) return notify('添加扫描目录', '浏览器原型不会访问真实文件系统')
    try {
      const updated = await backend.addScanRoot()
      if (updated) {
        setProjects(updated)
        await refreshBootstrap?.()
        notify('扫描目录已添加', '已完成第一次扫描')
      }
    } catch (error) { notify('添加目录失败', String(error)) }
  }, [backend, notify, refreshBootstrap, setProjects])

  const addManualProject = useCallback(async () => {
    if (!backend) return notify('手动添加项目', '浏览器原型不会访问真实文件系统')
    try {
      const updated = await backend.addProject()
      if (updated) { setProjects(updated); notify('项目已添加', '请确认或配置启动命令') }
    } catch (error) { notify('添加项目失败', String(error)) }
  }, [backend, notify, setProjects])

  const togglePin = useCallback(async (project: Project) => {
    try {
      if (backend) setProjects(await backend.pinProject(project.id, !project.pinned))
      else setProjects((items) => items.map((item) => item.id === project.id ? { ...item, pinned: !item.pinned } : item))
      notify(project.pinned ? '已取消置顶' : '已置顶', project.name)
    } catch (error) { notify('置顶设置失败', String(error)) }
  }, [backend, notify, setProjects])

  const copyPath = useCallback(async (project: Project) => {
    try {
      if (backend) await backend.copyText(project.path)
      else await navigator.clipboard.writeText(project.path)
      notify('项目路径已复制')
    } catch (error) { notify('复制失败', String(error)) }
  }, [backend, notify])

  const openTarget = useCallback(async (project: Project, target: string) => {
    if (backend) {
      try { await backend.openProject(project.id, target) }
      catch (error) { notify(`无法使用 ${target} 打开`, String(error)) }
    } else notify(`使用 ${target} 打开`, project.path)
  }, [backend, notify])

  const clearLogs = useCallback((project: Project) => {
    if (backend) {
      clearNativeLogs?.(project.id)
      void backend.clearLogs(project.id)
    } else setLogs([])
  }, [backend, clearNativeLogs])

  return {
    selectedId, setSelectedId, selected, scanning, logs,
    commandOpen, setCommandOpen, logsOpen, setLogsOpen, commandDraft, setCommandDraft,
    nameOpen, setNameOpen, nameDraft, setNameDraft, savingName,
    removeOpen, setRemoveOpen,
    folderName, selectProject, runProject, runQuick, stopProject, restartProject,
    openCommand, openRename, saveName, saveCommand, removeProject, scan,
    addScanRoot, addManualProject, togglePin, copyPath, openTarget, clearLogs,
  }
}
