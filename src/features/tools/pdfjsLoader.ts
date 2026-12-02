let workerConfigured = false

/**
 * 统一加载 pdfjs-dist legacy 构建并只初始化一次 Worker。
 * legacy 构建自带 Map.prototype.getOrInsertComputed 等 polyfill，兼容 macOS WKWebView。
 */
export async function getPdfJs() {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  if (!workerConfigured) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString()
    workerConfigured = true
  }
  return pdfjs
}
