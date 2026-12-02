import type { OverviewTelemetry } from '../../lib/backend'
import type { ClipboardItem, Project } from '../../types'

/** 浏览器原型模式下用于概览页与菜单栏系统面板的演示数据。 */
export function demoTelemetry(projects: Project[], clipboardItems: ClipboardItem[]): OverviewTelemetry {
  const days = ['四', '五', '六', '日', '一', '二', '三']
  const dates = ['11-19', '11-20', '11-21', '11-22', '11-23', '11-24', '11-25']
  return {
    chipModel: 'Apple M1',
    osVersion: 'macOS 15.6.1',
    hostName: 'MacBook-Pro.local',
    uptimeSeconds: 3 * 86400 + 14 * 3600 + 28 * 60,
    cpuLoad1m: 2.42,
    cpuLoad5m: 1.96,
    cpuLoad15m: 1.74,
    cpuCores: 8,
    cpuPercent: 27.0,
    cpuUserPercent: 16.0,
    cpuSysPercent: 11.0,
    memory: {
      totalBytes: 16 * 1024 ** 3,
      activeBytes: 6.2 * 1024 ** 3,
      wiredBytes: 2.8 * 1024 ** 3,
      compressedBytes: 1.9 * 1024 ** 3,
      freeBytes: 5.1 * 1024 ** 3,
      usedPercent: 68.1,
    },
    disk: {
      totalBytes: 1000 * 1024 ** 3,
      usedBytes: 342 * 1024 ** 3,
      availableBytes: 658 * 1024 ** 3,
      usedPercent: 34.2,
    },
    battery: {
      percent: 94,
      state: 'charging',
      powerSource: '交流电源',
      remaining: '0:25',
      healthPercent: 89,
      cycleCount: 170,
    },
    network: {
      localIp: '192.168.1.66',
      wifiName: 'Studio-5G',
      interfaceName: 'en0',
      proxy: {
        enabled: true,
        httpProxy: 'http://127.0.0.1:7890',
        httpsProxy: 'http://127.0.0.1:7890',
        socksProxy: 'socks5://127.0.0.1:7890',
        summary: '127.0.0.1:7890',
        exportCommand: 'export https_proxy=http://127.0.0.1:7890 http_proxy=http://127.0.0.1:7890 all_proxy=socks5://127.0.0.1:7890',
      },
    },
    dailyActivity: [18, 26, 14, 22, 31, 29, 24].map((value, i) => ({ date: dates[i], weekday: days[i], value })),
    dailyRuntimeMinutes: [45, 110, 62, 85, 140, 128, 96].map((value, i) => ({ date: dates[i], weekday: days[i], value })),
    storage: {
      dbBytes: 184 * 1024,
      clipboardBytes: 3.8 * 1024 ** 2,
      memosBytes: 42 * 1024,
      totalBytes: 4.02 * 1024 ** 2,
    },
    workspaceCounts: {
      totalProjects: projects.length,
      runnableProjects: projects.filter((p) => p.runnable).length,
      attentionProjects: projects.filter((p) => !p.runnable).length,
      ignoredProjects: 0,
      pinnedClipboard: clipboardItems.filter((c) => c.pinned).length,
      recentClipboard: clipboardItems.filter((c) => !c.pinned).length,
      remindersEnabled: 2,
      remindersTotal: 3,
      exportedMemos: 4,
    },
  }
}
