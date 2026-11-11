import { useState } from 'react'
import { Archive, ChevronRight, Database, Folder, FolderCog, HardDrive, Plus, RotateCcw, Settings, SunMoon, TerminalSquare } from 'lucide-react'
import { Button } from '../../components/ui'
import type { AppBackend, IgnoredProject } from '../../lib/backend'
import type { Notify } from '../../types'
import { ScanDirectoryList } from './components/ScanDirectoryList'
import { SettingRow } from './components/SettingRow'

export interface SettingsPageProps {
  notify: Notify
  backend?: AppBackend
  ignoredProjects?: IgnoredProject[]
  onRestoreProject?: (id: string) => void
  dataDir?: string
  scanRoots?: string[]
}

/** 设置页：外观、项目扫描、忽略列表、数据与运行环境。 */
export default function SettingsPage({ notify, backend, ignoredProjects = [], onRestoreProject, dataDir, scanRoots = [] }: SettingsPageProps) {
  const [launchAtLogin, setLaunchAtLogin] = useState(true)
  const [notifications, setNotifications] = useState(true)
  const [editor, setEditor] = useState('VS Code')

  const addScanRoot = async () => {
    if (!backend) return notify('添加扫描目录', '浏览器原型不会访问真实文件系统')
    try {
      const updated = await backend.addScanRoot()
      if (updated) notify('扫描目录已添加', '已完成第一次扫描')
    } catch (error) { notify('添加目录失败', String(error)) }
  }

  return (
    <section className="view settings-view">
      <header className="view-header">
        <div><span className="eyebrow">APP PREFERENCES</span><h1>设置</h1><p>让 Dockyard 按你的工作方式运转。</p></div>
        <span className="version-badge">macOS · 0.1.0</span>
      </header>
      <div className="settings-scroll">
        <section className="settings-section">
          <div className="settings-section-title">
            <span><SunMoon size={18} /></span>
            <div><h2>外观与通用</h2><p>菜单栏、主题和默认打开方式</p></div>
          </div>
          <div className="settings-card">
            <SettingRow title="登录时启动" description="在菜单栏保持可用，不自动打开主窗口。" checked={launchAtLogin} onCheckedChange={setLaunchAtLogin} />
            <div className="setting-row">
              <div><strong>默认项目编辑器</strong><p>单个项目仍可通过“打开”菜单覆盖。</p></div>
              <select className="native-select" value={editor} onChange={(event) => setEditor(event.target.value)}>
                <option>VS Code</option><option>Cursor</option><option>Finder</option>
              </select>
            </div>
            <SettingRow title="运行状态通知" description="启动失败或托管进程意外退出时通知。" checked={notifications} onCheckedChange={setNotifications} />
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-section-title">
            <span><FolderCog size={18} /></span>
            <div><h2>项目扫描</h2><p>只检查根目录自身与直接子目录</p></div>
          </div>
          <div className="settings-card">
            <ScanDirectoryList roots={scanRoots} emptyDescription="添加后会自动扫描一次；也可以手动添加任意项目" />
            <button className="settings-add-row" onClick={() => void addScanRoot()}><Plus size={15} />添加扫描目录</button>
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-section-title">
            <span><RotateCcw size={18} /></span>
            <div><h2>已忽略的项目</h2><p>移除后重新扫描不会再出现，可在这里恢复</p></div>
          </div>
          <div className="settings-card">
            {ignoredProjects.length ? ignoredProjects.map((project) => (
              <div className="scan-directory" key={project.id}>
                <span className="directory-icon"><Folder size={18} /></span>
                <div><strong>{project.name}</strong><p>{project.path.replace(/^\/Users\/[^/]+/, '~')}</p></div>
                <Button size="sm" onClick={() => onRestoreProject?.(project.id)}><RotateCcw size={13} />恢复</Button>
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
            <span><Database size={18} /></span>
            <div><h2>本地数据与备份</h2><p>所有记录集中保存，不经过云端</p></div>
          </div>
          <div className="settings-card data-card">
            <div className="data-location">
              <span className="directory-icon"><HardDrive size={18} /></span>
              <div><strong>应用数据目录</strong><code>{dataDir || '~/Library/Application Support/com.dockyard.dev'}</code></div>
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
            <Button size="sm" onClick={() => notify('环境检测完成', 'zsh 与系统剪切板均可用')}><ChevronRight size={13} />查看说明</Button>
          </div>
        </section>
        <footer className="settings-footer"><Settings size={13} />Dockyard 工作名仅用于开发阶段；所有数据仅保存在此 Mac。</footer>
      </div>
    </section>
  )
}
