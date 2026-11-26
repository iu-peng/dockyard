import { useMemo, useState } from 'react'
import {
  AlertTriangle, CheckCircle2, CircleAlert, Gauge, Info, Layers, LoaderCircle,
  RefreshCw, Search, Settings2, Sparkles, X,
} from 'lucide-react'
import { Button, EmptyState } from '../../components/ui'
import type { AppBackend } from '../../lib/backend'
import { cn } from '../../lib/cn'
import type { Notify } from '../../types'
import { BenefitsQuickLinks } from './components/BenefitsQuickLinks'
import { MagpieEndpointDialog } from './components/MagpieEndpointDialog'
import { QuotaCard } from './components/QuotaCard'
import { useQuotas } from './hooks/useQuotas'
import {
  computeOverviewStats,
  entrySearchText,
  groupQuotaEntries,
  isAttentionEntry,
} from './quotasModel'

export interface QuotasPageProps {
  backend?: AppBackend
  notify: Notify
}

/** AI 额度页：按 AI 工具清晰分组，以环形仪表盘与大号剩余数值展示本机 Magpie 实时用量，并提供 Google AI Pro 福利快捷入口。 */
export default function QuotasPage({ backend, notify }: QuotasPageProps) {
  const quotas = useQuotas(backend)
  const [query, setQuery] = useState('')
  const [selectedTool, setSelectedTool] = useState<string>('all')
  const [configOpen, setConfigOpen] = useState(false)

  const allEntries = quotas.snapshot?.entries ?? []
  const allGroups = useMemo(() => groupQuotaEntries(allEntries), [allEntries])
  const stats = useMemo(() => computeOverviewStats(allEntries), [allEntries])

  const visibleGroups = useMemo(() => {
    const kw = query.trim().toLowerCase()
    const filtered = allEntries.filter((entry) => {
      if (selectedTool === 'attention' && !isAttentionEntry(entry)) return false
      if (selectedTool !== 'all' && selectedTool !== 'attention') {
        const key = (entry.provider || entry.name || 'unknown').trim().toLowerCase()
        if (key !== selectedTool) return false
      }
      if (kw && !entrySearchText(entry).includes(kw)) return false
      return true
    })
    return groupQuotaEntries(filtered)
  }, [allEntries, selectedTool, query])

  const nowMs = useMemo(
    () => (quotas.snapshot ? Date.parse(quotas.snapshot.fetchedAt) || Date.now() : Date.now()),
    [quotas.snapshot],
  )

  const handleRefresh = async () => {
    await quotas.refresh()
  }

  const handleSaveEndpoint = async (nextEndpoint: string) => {
    const ok = await quotas.saveEndpoint(nextEndpoint)
    if (ok) {
      notify('Magpie 网关已更新', nextEndpoint)
    } else {
      notify('保存或连接失败', '请检查本地 Magpie 是否正在运行')
    }
    return ok
  }

  const handleOpenUrl = (url: string, title: string) => {
    if (backend) {
      void backend.openUrl(url).catch((failure) => notify(`无法打开 ${title}`, String(failure)))
    } else {
      window.open(url, '_blank', 'noopener,noreferrer')
    }
  }

  const sourceLabel = quotas.snapshot
    ? quotas.snapshot.source === 'http'
      ? `网关 ${quotas.snapshot.endpoint}`
      : 'CLI（magpie quota --json）'
    : `默认 ${quotas.endpoint}`

  const updatedLabel = quotas.snapshot
    ? new Date(quotas.snapshot.fetchedAt).toLocaleTimeString('zh-CN', { hour12: false })
    : null

  return (
    <section className="view quotas-view">
      <header className="view-header">
        <div>
          <h1>AI 额度</h1>
        </div>
        <div className="header-actions">
          {quotas.supported && (
            <Button variant="secondary" onClick={() => setConfigOpen(true)}>
              <Settings2 size={14} />
              网关设置
            </Button>
          )}
          <Button variant="primary" disabled={!quotas.supported || quotas.loading} onClick={() => void handleRefresh()}>
            {quotas.loading ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}
            {quotas.loading ? '刷新中' : '刷新额度'}
          </Button>
        </div>
      </header>

      <div className="quotas-scroll" aria-busy={quotas.loading}>
        {!quotas.supported ? (
          <section className="quotas-desktop-notice">
            <EmptyState
              icon={<Gauge size={22} />}
              title="请在 Dockyard 桌面端查看实时额度"
              description="浏览器无法直接访问本机 Magpie 网关（127.0.0.1:3425）或执行 magpie 命令。桌面端会自动拉取真实剩余额度。"
            />
          </section>
        ) : (
          <section className="quotas-live-section">
            {quotas.snapshot && allEntries.length > 0 && (
              <div className="quotas-summary-strip">
                <div className="quotas-stat-card">
                  <span className="quotas-stat-icon is-blue"><Layers size={14} /></span>
                  <div>
                    <small>已接入工具</small>
                    <strong>{stats.toolCount} 个工具 · {stats.accountCount} 个账号</strong>
                  </div>
                </div>
                <div className="quotas-stat-card">
                  <span className="quotas-stat-icon is-mint"><CheckCircle2 size={14} /></span>
                  <div>
                    <small>额度充足</small>
                    <strong>{stats.healthyAccounts} 个账号</strong>
                  </div>
                </div>
                <div className="quotas-stat-card">
                  <span className={cn('quotas-stat-icon', stats.attentionAccounts > 0 ? 'is-amber' : 'is-muted')}>
                    <AlertTriangle size={14} />
                  </span>
                  <div>
                    <small>偏低或已耗尽</small>
                    <strong>{stats.attentionAccounts} 个账号</strong>
                  </div>
                </div>
                <div className="quotas-stat-card">
                  <span className="quotas-stat-icon is-mint"><Sparkles size={14} /></span>
                  <div>
                    <small>{sourceLabel}</small>
                    <strong>{updatedLabel ? `更新于 ${updatedLabel}` : '按需刷新'}</strong>
                  </div>
                </div>
              </div>
            )}

            <div className="quotas-toolbar">
              <div className="search-field">
                <Search size={14} />
                <input
                  aria-label="搜索工具、账号或窗口"
                  placeholder="搜索工具名、邮箱、套餐或窗口…"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query && <button type="button" onClick={() => setQuery('')} aria-label="清除搜索"><X size={13} /></button>}
              </div>

              <div className="quotas-tool-pills" role="tablist" aria-label="按工具筛选">
                <button
                  type="button"
                  role="tab"
                  aria-selected={selectedTool === 'all'}
                  className={cn('quotas-tool-pill', selectedTool === 'all' && 'is-active')}
                  onClick={() => setSelectedTool('all')}
                >
                  全部 <span>{allEntries.length}</span>
                </button>
                {stats.attentionAccounts > 0 && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={selectedTool === 'attention'}
                    className={cn('quotas-tool-pill is-warning-pill', selectedTool === 'attention' && 'is-active')}
                    onClick={() => setSelectedTool('attention')}
                  >
                    偏低/耗尽 <span>{stats.attentionAccounts}</span>
                  </button>
                )}
                {allGroups.map((group) => (
                  <button
                    key={group.key}
                    type="button"
                    role="tab"
                    aria-selected={selectedTool === group.key}
                    className={cn('quotas-tool-pill', selectedTool === group.key && 'is-active')}
                    onClick={() => setSelectedTool(group.key)}
                  >
                    <i className={cn('quotas-pill-dot', `tone-${group.tone}`)} />
                    {group.label}
                    <span>{group.entries.length}</span>
                  </button>
                ))}
              </div>
            </div>

            {quotas.snapshot && allEntries.length > 0 && !stats.hasGoogleEntry && (
              <div className="quotas-info-banner">
                <Info size={14} />
                <span>
                  当前 Magpie 网关返回了 {allGroups.length} 个工具（{allEntries.length} 个账号），暂未包含 <strong>Antigravity / Gemini</strong>。请确认 Magpie 中已登录并启用 Antigravity 账号，刷新后会自动置顶显示。
                </span>
              </div>
            )}

            {quotas.error && (
              <div className="quotas-error-banner" role="alert">
                <CircleAlert size={15} />
                <div>
                  <strong>读取 Magpie 额度失败</strong>
                  <p>{quotas.error}</p>
                </div>
              </div>
            )}

            {quotas.loading && !quotas.snapshot && (
              <div className="inline-empty">
                <LoaderCircle className="spin" size={18} />
                <span>正在从本机 Magpie 读取额度…</span>
              </div>
            )}

            {quotas.snapshot && visibleGroups.length === 0 && (
              <EmptyState
                icon={<Gauge size={22} />}
                title={query || selectedTool !== 'all' ? '没有匹配的额度记录' : 'Magpie 暂未返回任何额度条目'}
                description={
                  query || selectedTool !== 'all'
                    ? '试试清空搜索关键词或切回「全部」。'
                    : '请确认已在 Magpie 中登录对应 AI 订阅账号，然后点击右上角刷新。'
                }
              />
            )}

            {visibleGroups.length > 0 && (
              <div className="quotas-groups-list">
                {visibleGroups.map((group) => (
                  <section
                    key={group.key}
                    className={cn('quota-tool-group', `tone-${group.tone}`, group.isGoogle && 'is-google-group')}
                    aria-label={`${group.label} 额度分组`}
                  >
                    <header className="quota-tool-group-head">
                      <div className="quota-tool-group-title">
                        <span className={cn('quota-tool-avatar', `tone-${group.tone}`)}>{group.monogram}</span>
                        <div>
                          <div className="quota-tool-name-row">
                            <h2>{group.label}</h2>
                            <span className="quota-tool-count">{group.entries.length} 个账号</span>
                            {group.attentionCount > 0 && (
                              <span className="quota-tool-alert-badge">{group.attentionCount} 个需关注</span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className={cn('quota-tool-summary', `is-${group.lowestTone}`)}>
                        {group.summaryText}
                      </div>
                    </header>

                    <div className={cn('quota-accounts-grid', group.entries.length === 1 && 'is-single-account')}>
                      {group.entries.map((entry, index) => (
                        <QuotaCard
                          key={`${entry.provider}-${entry.user ?? ''}-${entry.plan ?? ''}-${index}`}
                          entry={entry}
                          nowMs={nowMs}
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </section>
        )}

        <BenefitsQuickLinks onOpenUrl={handleOpenUrl} />
      </div>

      <MagpieEndpointDialog
        open={configOpen}
        onOpenChange={setConfigOpen}
        endpoint={quotas.endpoint}
        saving={quotas.savingEndpoint}
        onSave={handleSaveEndpoint}
      />
    </section>
  )
}
