import { useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, Play, Settings2, Square } from 'lucide-react'
import type { Project, QuickCommand } from '../../../types'

export default function ProjectRunControl({ project, onRunDev, onRunQuick, onStop, onConfigure }: {
  project: Project
  onRunDev: () => void
  onRunQuick: (command: QuickCommand) => void
  onStop: () => void
  onConfigure: () => void
}) {
  const [choice, setChoice] = useState('dev')
  const commands = project.quickCommands ?? []
  const selected = commands.find((command) => command.id === choice)
  const selectedId = selected?.id ?? 'dev'
  const label = selected?.name ?? 'Dev'
  const busy = ['running', 'starting', 'stopping'].includes(project.status)
  const ready = Boolean(selected || project.runnable)
  // 运行=绿、停止=红、待配置=琥珀，让操作按钮自带状态语义。
  const state = busy ? 'stop' : ready ? 'run' : 'config'
  const run = () => {
    if (busy) onStop()
    else if (selected) onRunQuick(selected)
    else if (project.runnable) onRunDev()
    else onConfigure()
  }
  const actionLabel = busy ? `${project.status === 'stopping' ? '停止中' : project.status === 'starting' ? '启动中' : '停止'} ${project.name}` : ready ? `运行 ${label}` : '配置 Dev'

  return <div className="run-command-control" data-state={state} role="group" aria-label={`${project.name} 运行操作`}>
    <button type="button" className="run-control-main" aria-label={actionLabel} title={busy ? '停止当前运行的命令' : selected?.command ?? project.command ?? '配置启动命令'} disabled={busy && project.status !== 'running'} onClick={run}>
      {busy ? <Square size={12} /> : ready ? <Play size={12} /> : <Settings2 size={12} />}
      <span>{busy ? project.status === 'stopping' ? '停止中' : project.status === 'starting' ? '启动中' : '停止' : ready ? label : '配置'}</span>
    </button>
    {commands.length > 0 && <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild><button type="button" className="run-command-picker" aria-label={`选择 ${project.name} 运行命令`} title="选择命令，点击左侧按钮运行" disabled={busy}><ChevronDown size={12} /></button></DropdownMenu.Trigger>
      <DropdownMenu.Portal><DropdownMenu.Content className="dropdown-content run-command-menu" align="end" sideOffset={5} collisionPadding={10}>
        <DropdownMenu.Label className="run-command-menu-heading">选择运行命令</DropdownMenu.Label>
        <DropdownMenu.RadioGroup value={selectedId} onValueChange={setChoice}>
          <DropdownMenu.RadioItem value="dev" className="run-command-option"><span className="run-option-indicator"><DropdownMenu.ItemIndicator><Check size={12} /></DropdownMenu.ItemIndicator></span><span>Dev</span>{!project.runnable && <small>待配置</small>}</DropdownMenu.RadioItem>
          {commands.map((command) => <DropdownMenu.RadioItem key={command.id} value={command.id} className="run-command-option" title={command.command}><span className="run-option-indicator"><DropdownMenu.ItemIndicator><Check size={12} /></DropdownMenu.ItemIndicator></span><span>{command.name}</span></DropdownMenu.RadioItem>)}
        </DropdownMenu.RadioGroup>
        <DropdownMenu.Separator />
        <div className="run-command-menu-hint">选择后，点击左侧按钮运行</div>
      </DropdownMenu.Content></DropdownMenu.Portal>
    </DropdownMenu.Root>}
  </div>
}
