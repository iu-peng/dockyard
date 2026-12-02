import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

function resolveManualChunk(id: string): string | undefined {
  if (!id.includes('node_modules')) return undefined
  if (id.includes('/react-dom/') || id.includes('/react/') || id.includes('/scheduler/')) {
    return 'vendor-react'
  }
  if (id.includes('/@radix-ui/')) {
    return 'vendor-radix'
  }
  if (id.includes('/motion/') || id.includes('/framer-motion/') || id.includes('/motion-dom/') || id.includes('/motion-utils/')) {
    return 'vendor-motion'
  }
  if (id.includes('/lucide-react/')) {
    return 'vendor-icons'
  }
  if (id.includes('/@tauri-apps/')) {
    return 'vendor-tauri'
  }
  return undefined
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    target: 'safari16',
    rollupOptions: {
      output: {
        manualChunks: resolveManualChunk,
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    watch: {
      // Rust 构建产物与 release bundle 会频繁变动，排除后避免无意义的整页刷新。
      ignored: ['**/src-tauri/target/**', '**/dist/**', '**/artifacts/**'],
    },
  },
})
