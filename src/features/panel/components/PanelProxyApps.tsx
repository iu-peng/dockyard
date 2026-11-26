import * as Switch from '@radix-ui/react-switch'
import { LoaderCircle, RotateCw, Shield } from 'lucide-react'
import { IconButton } from '../../../components/ui'
import { proxyAppStatusText, useProxyApps } from '../../../hooks/useProxyApps'
import type { ProxyTelemetry } from '../../../lib/backend'

export interface PanelProxyAppsProps {
  proxy: ProxyTelemetry
  refreshSignal: number
  onFlash: (message: string, description?: string) => void
}

/** 菜单栏悬浮窗「本机」标签页：Antigravity 与 Antigravity IDE 代理启动与退出开关。 */
export function PanelProxyApps({ proxy, refreshSignal, onFlash }: PanelProxyAppsProps) {
  const { apps, busyById, available, handleToggle, handleRestart } = useProxyApps({
    proxy,
    refreshSignal,
    onFeedback: onFlash,
  })

  return (
    <section className="panel-sys-proxy-card" aria-label="代理启动">
      <div className="panel-proxy-head">
        <span className="panel-proxy-title">
          <Shield size={12} />
          <strong>代理启动</strong>
        </span>
        <span className={`panel-proxy-badge ${proxy.enabled ? 'is-on' : 'is-off'}`}>
          <span className="panel-proxy-dot" aria-hidden="true" />
          {proxy.enabled ? `系统代理 ${proxy.summary}` : '系统代理未开启'}
        </span>
      </div>

      <div className="panel-proxy-list">
        {apps.map((app) => {
          const busy = busyById[app.id]
          const switchDisabled = !available || !app.installed || Boolean(busy) || (!app.running && !proxy.enabled)
          const switchTitle = !available
            ? '仅 Dockyard 桌面端支持'
            : !app.installed
              ? `未在 /Applications 中找到 ${app.name}`
              : !app.running && !proxy.enabled
                ? '请先开启系统代理后再启动'
                : app.running
                  ? `关闭以优雅退出 ${app.name}`
                  : `开启以代理启动 ${app.name}`

          return (
            <div key={app.id} className="panel-proxy-row">
              <div className="panel-proxy-info">
                <span
                  className={`status-dot ${busy ? 'is-busy' : app.running ? 'is-running' : 'is-idle'}`}
                  aria-hidden="true"
                />
                <div className="panel-proxy-text">
                  <strong>{app.name}</strong>
                  <span>{proxyAppStatusText(app, busy)}</span>
                </div>
              </div>
              <div className="panel-proxy-controls">
                {busy === 'restarting' || (app.running && !busy) ? (
                  <IconButton
                    label={`以代理重启 ${app.name}`}
                    disabled={!available || !proxy.enabled || Boolean(busy)}
                    onClick={() => void handleRestart(app)}
                    title={proxy.enabled ? `以当前系统代理重启 ${app.name}` : '请先开启系统代理'}
                  >
                    <RotateCw size={12} className={busy === 'restarting' ? 'spin panel-proxy-spin-icon' : undefined} />
                  </IconButton>
                ) : busy ? (
                  <span className="panel-proxy-spinner-slot" aria-hidden="true">
                    <LoaderCircle size={12} className="spin panel-proxy-spin-icon" />
                  </span>
                ) : null}
                <Switch.Root
                  className="switch-root panel-proxy-switch"
                  checked={app.running}
                  disabled={switchDisabled}
                  onCheckedChange={(checked) => void handleToggle(app, checked)}
                  aria-label={`${app.name} 运行开关`}
                  title={switchTitle}
                >
                  <Switch.Thumb className="switch-thumb" />
                </Switch.Root>
              </div>
            </div>
          )
        })}
      </div>

      {!available && (
        <p className="panel-proxy-note">浏览器预览模式仅展示状态，请在 Dockyard 桌面端使用代理启动。</p>
      )}
    </section>
  )
}
