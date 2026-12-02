import { useCallback, useEffect, useState } from 'react'
import { Battery, BatteryCharging, Check, Clock3, Copy, Cpu, Globe, HardDrive, MemoryStick, Shield, Wifi } from 'lucide-react'
import { backend, isTauri, type OverviewTelemetry } from '../../../lib/backend'
import { batteryStateText, formatBytes, formatDiskBytes, formatUptime } from '../../../lib/format'
import { demoTelemetry } from '../../overview/overviewModel'
import { PanelProxyApps } from './PanelProxyApps'

export interface PanelSystemProps {
  refreshSignal: number
  onFlash: (message: string, description?: string) => void
}

/** 菜单栏悬浮窗「本机」标签页：紧凑展示 CPU、内存、磁盘、电池健康、Wi-Fi 与局域网 IP。 */
export function PanelSystem({ refreshSignal, onFlash }: PanelSystemProps) {
  const [data, setData] = useState<OverviewTelemetry>(() => demoTelemetry([], []))
  const [copied, setCopied] = useState<string | null>(null)
  const [proxyTick, setProxyTick] = useState(0)

  const load = useCallback(async () => {
    if (!isTauri) return
    try {
      setData(await backend.getOverviewTelemetry())
    } catch (error) {
      onFlash('读取本机状态失败', String(error))
    }
  }, [onFlash])

  useEffect(() => {
    void load()
  }, [load, refreshSignal])

  useEffect(() => {
    if (!isTauri) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void load()
        setProxyTick((v) => v + 1)
      }
    }, 4000)
    return () => window.clearInterval(timer)
  }, [load])

  const copyValue = async (key: string, value: string, label: string) => {
    try {
      if (isTauri) await backend.copyText(value)
      else await navigator.clipboard?.writeText(value)
      setCopied(key)
      onFlash(`已复制${label}`, value)
      window.setTimeout(() => setCopied((cur) => (cur === key ? null : cur)), 1300)
    } catch (error) {
      onFlash('复制失败', String(error))
    }
  }

  return (
    <div className="panel-project-scroll panel-system-scroll">
      <div className="panel-sys-chips">
        <span className="panel-sys-chip panel-sys-chip-wifi" title={data.network.wifiName || undefined}>
          <Wifi size={11} />
          <span>{data.network.wifiName || (data.network.localIp ? `网络 (${data.network.interfaceName ?? 'en0'})` : '未联网')}</span>
        </span>
        {data.network.localIp && (
          <button
            type="button"
            className="panel-sys-chip is-clickable"
            onClick={() => void copyValue('ip', data.network.localIp!, '局域网 IP')}
            title="点击复制局域网 IP"
          >
            <Globe size={11} />
            <code>{data.network.localIp}</code>
            {copied === 'ip' ? <Check size={10} /> : <Copy size={10} />}
          </button>
        )}
        {data.network.proxy.enabled && data.network.proxy.exportCommand ? (
          <button
            type="button"
            className="panel-sys-chip is-clickable is-proxy-on"
            onClick={() => void copyValue('proxy', data.network.proxy.exportCommand!, '终端代理命令')}
            title={`点击复制：${data.network.proxy.exportCommand}`}
          >
            <Shield size={11} />
            <code>{data.network.proxy.summary}</code>
            {copied === 'proxy' ? <Check size={10} /> : <Copy size={10} />}
          </button>
        ) : (
          <span className="panel-sys-chip"><Shield size={11} /><span>代理未开启</span></span>
        )}
      </div>

      <PanelProxyApps proxy={data.network.proxy} refreshSignal={refreshSignal + proxyTick} onFlash={onFlash} />

      <div className="panel-sys-hero">
        <div>
          <strong>{data.chipModel}</strong>
          <span>{data.osVersion} · {data.cpuCores} 核</span>
        </div>
        <span className="panel-sys-uptime"><Clock3 size={11} />{formatUptime(data.uptimeSeconds)}</span>
      </div>

      <div className="panel-sys-meters">
        <div className="panel-meter">
          <div className="panel-meter-head">
            <span><Cpu size={12} />CPU 使用率</span>
            <strong>{data.cpuPercent.toFixed(1)}% · 用户 {data.cpuUserPercent.toFixed(0)}% / 系统 {data.cpuSysPercent.toFixed(0)}%</strong>
          </div>
          <div className="panel-meter-track">
            <div className="panel-meter-fill is-blue" style={{ width: `${Math.min(100, Math.max(2, data.cpuPercent))}%` }} />
          </div>
        </div>

        <div className="panel-meter">
          <div className="panel-meter-head">
            <span><MemoryStick size={12} />物理内存</span>
            <strong>{formatBytes(data.memory.totalBytes - data.memory.freeBytes)} / {formatBytes(data.memory.totalBytes)} ({data.memory.usedPercent.toFixed(0)}%)</strong>
          </div>
          <div className="panel-meter-track">
            <div className="panel-meter-fill is-rose" style={{ width: `${Math.min(100, Math.max(2, data.memory.usedPercent))}%` }} />
          </div>
        </div>

        <div className="panel-meter">
          <div className="panel-meter-head">
            <span><HardDrive size={12} />本机磁盘</span>
            <strong>可用 {formatDiskBytes(data.disk.availableBytes)} / {formatDiskBytes(data.disk.totalBytes)}</strong>
          </div>
          <div className="panel-meter-track">
            <div className={`panel-meter-fill ${data.disk.usedPercent >= 85 ? 'is-amber' : 'is-mint'}`} style={{ width: `${Math.min(100, Math.max(2, data.disk.usedPercent))}%` }} />
          </div>
        </div>
      </div>

      {data.battery && (
        <div className="panel-sys-battery">
          <div className="panel-sys-battery-left">
            {data.battery.state === 'charging' ? <BatteryCharging size={14} /> : <Battery size={14} />}
            <strong>{data.battery.percent}%</strong>
            <span>{batteryStateText(data.battery.state)}{data.battery.remaining ? ` · 剩 ${data.battery.remaining}` : ''}</span>
          </div>
          <div className="panel-sys-battery-right">
            {data.battery.healthPercent != null && <span>健康 {data.battery.healthPercent}%</span>}
            {data.battery.cycleCount != null && <span>{data.battery.cycleCount} 次循环</span>}
          </div>
        </div>
      )}
    </div>
  )
}
