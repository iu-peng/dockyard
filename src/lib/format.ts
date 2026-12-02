/** 二进制字节容量格式化（1 KiB = 1024 B），用于内存、文件与缓存体积展示。 */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 4) return `${(bytes / 1024 ** 4).toFixed(2)} TB`
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${Math.max(0, Math.round(bytes))} B`
}

/** macOS Finder 磁盘容量采用十进制 SI 单位（1 TB = 1000^4 B，1 GB = 1000^3 B）。 */
export function formatDiskBytes(bytes: number): string {
  if (bytes >= 1000 ** 4) return `${(bytes / 1000 ** 4).toFixed(2)} TB`
  if (bytes >= 1000 ** 3) return `${(bytes / 1000 ** 3).toFixed(1)} GB`
  if (bytes >= 1000 ** 2) return `${(bytes / 1000 ** 2).toFixed(1)} MB`
  if (bytes >= 1000) return `${(bytes / 1000).toFixed(1)} KB`
  return `${Math.max(0, Math.round(bytes))} B`
}

export function formatUptime(seconds: number): string {
  if (seconds <= 0) return '读取中…'
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days > 0) return `${days}天 ${hours}小时 ${minutes}分`
  if (hours > 0) return `${hours}小时 ${minutes}分`
  return `${minutes} 分钟`
}

export function batteryStateText(state: string): string {
  if (state === 'charging') return '充电中'
  if (state === 'charged') return '已充满'
  if (state === 'discharging') return '使用电池'
  return '交流电源'
}
