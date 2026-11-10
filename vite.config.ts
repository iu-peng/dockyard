import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
