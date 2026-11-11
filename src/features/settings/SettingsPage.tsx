import { useEffect, useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Archive, ArrowUpRight, Check, ChevronDown, ChevronRight, CircleAlert, Database, Folder, FolderCog, HardDrive, KeyRound, LoaderCircle, Plus, RotateCcw, ShieldCheck, Sparkles, SunMoon, TerminalSquare, Trash2 } from 'lucide-react'
import { Button, Modal } from '../../components/ui'
import type { AiSettings, AppBackend, IgnoredProject } from '../../lib/backend'
import type { Notify } from '../../types'
import { ScanDirectoryList } from './components/ScanDirectoryList'
import { SettingRow } from './components/SettingRow'

export interface SettingsPageProps {
  notify: Notify
  backend?: AppBackend
  ignoredProjects?: IgnoredProject[]
  onRestoreProject?: (id: string) => void
  onDeleteProject?: (id: string) => Promise<void>
  onScanRootsChanged?: () => Promise<void>
  dataDir?: string
  scanRoots?: string[]
}

/** 设置页：外观、项目扫描、忽略列表、数据与运行环境。 */
export default function SettingsPage({ notify, backend, ignoredProjects = [], onRestoreProject, onDeleteProject, onScanRootsChanged, dataDir, scanRoots = [] }: SettingsPageProps) {
  const [launchAtLogin, setLaunchAtLogin] = useState(true)
  const [notifications, setNotifications] = useState(true)
  const [editor, setEditor] = useState('VS Code')
  const [addingRoot, setAddingRoot] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<IgnoredProject | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [aiSettings, setAiSettings] = useState<AiSettings | null>(null)
  const [aiKey, setAiKey] = useState('')
  const [aiSaving, setAiSaving] = useState(false)
  const [aiClearing, setAiClearing] = useState(false)
  const [aiError, setAiError] = useState('')

  useEffect(() => {
    if (!backend) return
    let active = true
    backend.getAiSettings()
      .then((settings) => { if (active) setAiSettings(settings) })
      .catch((error) => { if (active) setAiError(`读取 AI 设置失败：${String(error)}`) })
    return () => { active = false }
  }, [backend])

  const saveAiKey = async () => {
    if (!backend || aiSaving) return
    const key = aiKey.trim()
    if (!key) return
    setAiSaving(true)
    setAiError('')
    try {
      setAiSettings(await backend.setAiApiKey(key))
      setAiKey('')
      notify('DeepSeek Key 已保存', '在项目详情点击“AI 建议”即可生成命令')
    } catch (error) {
      setAiError(String(error))
    } finally {
      setAiSaving(false)
    }
  }

  const clearAiKey = async () => {
    if (!backend || aiClearing) return
    setAiClearing(true)
    setAiError('')
    try {
      setAiSettings(await backend.clearAiApiKey())
      setAiKey('')
      notify('已清除 DeepSeek Key', 'AI 命令建议会暂停使用')
    } catch (error) {
      setAiError(String(error))
    } finally {
      setAiClearing(false)
    }
  }

  const addScanRoot = async () => {
    if (!backend) return notify('添加扫描目录', '浏览器原型不会访问真实文件系统')
    setAddingRoot(true)
    try {
      const updated = await backend.addScanRoot()
      if (updated) {
        await onScanRootsChanged?.()
        notify('扫描目录已添加', '已完成第一次扫描')
      }
    } catch (error) { notify('添加目录失败', String(error)) }
    finally { setAddingRoot(false) }
  }

  const deleteProject = async () => {
    if (!deleteTarget || !onDeleteProject || deleting) return
    setDeleting(true)
    try {
      await onDeleteProject(deleteTarget.id)
      setDeleteTarget(null)
      notify('项目记录已删除', '后续扫描可重新发现该目录')
    } catch (error) {
      notify('删除项目失败', String(error))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <section className="view settings-view">
      <header className="view-header">
        <h1>设置</h1>
      </header>
      <div className="settings-scroll">
        <section className="settings-section">
          <div className="settings-section-title">
            <span><SunMoon size={18} /></span>
            <div><h2>通用设置</h2><p>启动行为、通知和默认打开方式</p></div>
          </div>
          <div className="settings-card">
            <SettingRow title="登录时启动" description="当前为界面预览，登录启动能力尚未接入。" checked={launchAtLogin} onCheckedChange={setLaunchAtLogin} />
            <SettingRow title="默认项目编辑器" description="当前为本地预览选项；单个项目可通过“打开”菜单选择。" control={
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <Button className="settings-editor-trigger" aria-label={`默认项目编辑器，当前为 ${editor}`}>{editor}<ChevronDown size={13} /></Button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content className="dropdown-content settings-editor-menu" align="end" sideOffset={5} collisionPadding={12}>
                    <DropdownMenu.RadioGroup value={editor} onValueChange={setEditor} aria-label="默认项目编辑器">
                      {['VS Code', 'Cursor', 'Finder'].map((option) => (
                        <DropdownMenu.RadioItem key={option} value={option} className="settings-editor-option">
                          <span className="settings-editor-indicator"><DropdownMenu.ItemIndicator><Check size={14} /></DropdownMenu.ItemIndicator></span>
                          {option}
                        </DropdownMenu.RadioItem>
                      ))}
                    </DropdownMenu.RadioGroup>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            } />
            <SettingRow title="运行状态通知" description="当前为界面预览，运行状态系统通知尚未接入。" checked={notifications} onCheckedChange={setNotifications} />
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-section-title">
            <span><FolderCog size={18} /></span>
            <div><h2>项目扫描</h2><p>只检查根目录自身与直接子目录</p></div>
          </div>
          <div className="settings-card">
            <ScanDirectoryList roots={scanRoots} emptyDescription="添加后会自动扫描一次；也可以手动添加任意项目" />
            <button type="button" className="settings-add-row" disabled={addingRoot} onClick={() => void addScanRoot()}>
              {addingRoot ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />}{addingRoot ? '正在添加…' : '添加扫描目录'}
            </button>
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-section-title">
            <span><RotateCcw size={18} /></span>
            <div><h2>已忽略的项目</h2><p>恢复到项目列表，或删除应用记录后重新扫描发现</p></div>
          </div>
          <div className="settings-card">
            {ignoredProjects.length ? ignoredProjects.map((project) => (
              <div className="scan-directory ignored-project" key={project.id}>
                <span className="directory-icon"><Folder size={18} /></span>
                <div className="directory-details"><strong title={project.name}>{project.name}</strong><p title={project.path}>{project.path.replace(/^\/Users\/[^/]+/, '~')}</p></div>
                <div className="ignored-project-actions">
                  <Button size="sm" disabled={!onRestoreProject || deleting} aria-label={`恢复 ${project.name}`} onClick={() => onRestoreProject?.(project.id)}><RotateCcw size={13} />恢复</Button>
                  <Button size="sm" variant="danger-soft" disabled={!onDeleteProject || deleting} aria-label={`删除 ${project.name} 的应用记录`} onClick={() => setDeleteTarget(project)}><Trash2 size={13} />删除</Button>
                </div>
              </div>
            )) : (
              <div className="scan-directory empty-roots">
                <span className="directory-icon"><Folder size={18} /></span>
                <div><strong>没有被忽略的项目</strong><p>从项目列表移除的条目会显示在这里</p></div>
              </div>
            )}
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-section-title">
            <span><Sparkles size={18} /></span>
            <div><h2>AI 助手</h2><p>用 DeepSeek 根据项目内容生成启动或打包命令</p></div>
          </div>
          <div className="settings-card ai-settings">
            <div className="ai-settings-head">
              <span className="directory-icon"><KeyRound size={18} /></span>
              <div className="ai-settings-copy">
                <strong>DeepSeek API Key</strong>
                <p>只保存在本机应用数据库，不会上传或同步。</p>
              </div>
              <span className={aiSettings?.configured ? 'ai-key-state is-ready' : 'ai-key-state'}>
                {aiSettings?.configured ? '已配置' : '未配置'}
              </span>
            </div>
            <form className="ai-key-form" onSubmit={(event) => { event.preventDefault(); void saveAiKey() }}>
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                aria-label="DeepSeek API Key"
                value={aiKey}
                disabled={!backend || aiSaving}
                placeholder={aiSettings?.configured ? '输入新的 Key 以替换' : 'sk-…'}
                onChange={(event) => setAiKey(event.target.value)}
              />
              <Button type="submit" size="sm" variant="primary" disabled={!backend || aiSaving || !aiKey.trim()}>
                {aiSaving ? <LoaderCircle size={13} className="spin" /> : <Check size={13} />}{aiSaving ? '保存中…' : '保存'}
              </Button>
              {aiSettings?.configured && (
                <Button size="sm" variant="danger-soft" disabled={!backend || aiSaving || aiClearing} onClick={() => void clearAiKey()}>
                  {aiClearing ? <LoaderCircle size={13} className="spin" /> : <Trash2 size={13} />}{aiClearing ? '清除中…' : '清除'}
                </Button>
              )}
            </form>
            {aiError && (
              <div className="ai-settings-error" role="alert"><CircleAlert size={14} /><span>{aiError}</span></div>
            )}
            <div className="ai-settings-note">
              <ShieldCheck size={14} />
              <span>生成命令时会把项目根目录文件名与最多三层内的 package.json 脚本/依赖摘要发送给 DeepSeek；API Key 只用于鉴权，不会写进提示词。</span>
            </div>
            <div className="ai-settings-foot">
              <span>模型 <code>{aiSettings?.model ?? 'deepseek-chat'}</code></span>
              <button
                type="button"
                onClick={() => backend
                  ? void backend.openUrl('https://platform.deepseek.com/api_keys').catch((error) => notify('打开失败', String(error)))
                  : notify('获取 API Key', '请在浏览器打开 platform.deepseek.com/api_keys')}
              >
                获取 API Key <ArrowUpRight size={12} />
              </button>
            </div>
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-section-title">
            <span><Database size={18} /></span>
            <div><h2>本地数据与备份</h2><p>所有记录集中保存，不经过云端</p></div>
          </div>
          <div className="settings-card data-card">
            <div className="data-location">
              <span className="directory-icon"><HardDrive size={18} /></span>
              <div><strong>应用数据目录</strong><code title={dataDir || '~/Library/Application Support/com.dockyard.dev'}>{dataDir || '~/Library/Application Support/com.dockyard.dev'}</code></div>
              <Button size="sm" onClick={() => backend ? void backend.openDataDir().catch((error) => notify('打开失败', String(error))) : notify('打开数据目录', '原型不会访问真实文件系统')}>在 Finder 中显示</Button>
            </div>
            <div className="backup-row">
              <div><Archive size={17} /><span><strong>导出完整备份</strong><small>包含数据库、设置、备忘录与剪切板缓存</small></span></div>
              <Button variant="primary" onClick={() => notify('备份功能', '当前版本尚未实现导出，数据目录可直接复制备份')}>导出备份</Button>
            </div>
          </div>
        </section>

        <section className="settings-section settings-last">
          <div className="settings-section-title">
            <span><TerminalSquare size={18} /></span>
            <div><h2>运行环境</h2><p>使用本机已有工具，不打包 Node.js</p></div>
          </div>
          <div className="settings-card environment-card">
            <div><span>默认 Shell</span><strong>/bin/zsh</strong></div>
            <div><span>菜单栏面板</span><strong>左键点击图标</strong></div>
            <div><span>剪切板监听</span><strong>本机轮询</strong></div>
            <Button size="sm" onClick={() => notify('运行环境说明', '托管命令使用本机 zsh 登录环境，剪切板由 macOS 系统接口读取。')}><ChevronRight size={13} />查看说明</Button>
          </div>
        </section>
      </div>
      <Modal
        open={deleteTarget !== null}
        onOpenChange={(open) => { if (!open && !deleting) setDeleteTarget(null) }}
        title="删除项目记录？"
        description="删除此项目的应用记录与启动配置，后续扫描可重新发现该目录。源文件会保留。"
      >
        <div className="dialog-body settings-delete-target">
          <Folder size={20} />
          <div><strong>{deleteTarget?.name}</strong><p>{deleteTarget?.path}</p></div>
        </div>
        <div className="dialog-actions" aria-busy={deleting}>
          <Button disabled={deleting} onClick={() => setDeleteTarget(null)}>取消</Button>
          <Button variant="danger" disabled={deleting || !onDeleteProject} onClick={() => void deleteProject()}>
            {deleting ? <LoaderCircle size={14} className="spin" /> : <Trash2 size={14} />}{deleting ? '正在删除…' : '删除应用记录'}
          </Button>
        </div>
      </Modal>
    </section>
  )
}
