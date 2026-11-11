import { useEffect, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { Check, CircleAlert, LoaderCircle, Sparkles } from 'lucide-react'
import { Button, FieldLabel, Modal } from '../../../components/ui'
import type { AiSuggestion, AppBackend } from '../../../lib/backend'
import type { Notify, Project } from '../../../types'

export interface CommandAssistantProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  project: Project
  backend?: AppBackend
  notify: Notify
  setProjects: Dispatch<SetStateAction<Project[]>>
}

/** 项目详情的 AI 命令助手：描述需求 → 生成候选 → 采用其中一条写入启动命令。 */
export function CommandAssistant({ open, onOpenChange, project, backend, notify, setProjects }: CommandAssistantProps) {
  const [description, setDescription] = useState('')
  const [suggestions, setSuggestions] = useState<AiSuggestion[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [adopting, setAdopting] = useState<string | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    setDescription('')
    setSuggestions([])
    setError('')
    setLoading(false)
    setAdopting(null)
  }, [project.id])

  useEffect(() => {
    if (open) window.setTimeout(() => inputRef.current?.focus(), 60)
  }, [open])

  const generate = async () => {
    if (!backend || loading) return
    setLoading(true)
    setError('')
    try {
      setSuggestions(await backend.aiSuggestCommands(project.id, description.trim()))
    } catch (failure) {
      setSuggestions([])
      setError(String(failure))
    } finally {
      setLoading(false)
    }
  }

  const adopt = async (suggestion: AiSuggestion) => {
    if (!backend || adopting) return
    setAdopting(suggestion.command)
    setError('')
    try {
      setProjects(await backend.saveCommand(project.id, suggestion.command))
      notify('启动命令已更新', suggestion.command)
      onOpenChange(false)
    } catch (failure) {
      setError(String(failure))
      notify('保存命令失败', String(failure))
    } finally {
      setAdopting(null)
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="AI 生成命令"
      description={`${project.name} · 会读取项目目录与各层 package.json 脚本`}
      wide
    >
      <div className="dialog-body ai-assistant">
        <FieldLabel htmlFor="ai-command-request">描述你的需求（可选）</FieldLabel>
        <textarea
          id="ai-command-request"
          ref={inputRef}
          className="command-input ai-assistant-input"
          value={description}
          maxLength={2000}
          spellCheck={false}
          placeholder={'例如：pnpm 的 Vite 项目，开发时固定 4100 端口；再给我一条打包命令。'}
          onChange={(event) => setDescription(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault()
              void generate()
            }
          }}
        />
        <div className="ai-assistant-toolbar">
          <span>{backend ? '⌘↵ 快速生成 · 命令在项目根目录执行，子目录会自动带 cd' : 'AI 命令建议需要在 Dockyard 桌面端使用'}</span>
          <Button variant="primary" disabled={!backend || loading} aria-busy={loading} onClick={() => void generate()}>
            {loading ? <LoaderCircle size={14} className="spin" /> : <Sparkles size={14} />}
            {loading ? '正在生成…' : suggestions.length ? '重新生成' : '生成命令'}
          </Button>
        </div>
        {!backend && (
          <p className="ai-assistant-note">浏览器原型不会连接 DeepSeek；在桌面端设置中配置 API Key 后即可使用。</p>
        )}
        {error && (
          <div className="ai-assistant-error" role="alert">
            <CircleAlert size={14} />
            <span>{error}</span>
          </div>
        )}
        {suggestions.length > 0 && (
          <ul className="ai-suggestions">
            {suggestions.map((suggestion) => (
              <li className="ai-suggestion" key={suggestion.command}>
                <div className="ai-suggestion-head">
                  <span className="ai-suggestion-label">{suggestion.label}</span>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={adopting !== null || !backend}
                    aria-label={`采用 ${suggestion.label} 命令`}
                    onClick={() => void adopt(suggestion)}
                  >
                    {adopting === suggestion.command ? <LoaderCircle size={13} className="spin" /> : <Check size={13} />}
                    {adopting === suggestion.command ? '正在保存…' : '采用这条命令'}
                  </Button>
                </div>
                <code className="ai-suggestion-command">{suggestion.command}</code>
                {suggestion.reason && <p>{suggestion.reason}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  )
}
