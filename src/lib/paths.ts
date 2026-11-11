/** 把用户主目录折叠为 `~`，用于在界面上缩短冗长的绝对路径。 */
export function shortenHomePath(path: string): string {
  return path.replace(/^\/Users\/[^/]+/, '~')
}

/** 取路径最后一段作为文件夹名。 */
export function folderNameFromPath(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path
}
