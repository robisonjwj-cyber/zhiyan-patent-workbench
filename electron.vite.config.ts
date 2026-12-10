import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
export default defineConfig({
  main: { build: { emptyOutDir: true, externalizeDeps: true, rollupOptions: { input: resolve('src/main/index.ts') } } },
  preload: { build: { emptyOutDir: true, externalizeDeps: true, rollupOptions: { input: resolve('src/preload/index.ts'), output: { format: 'cjs' } } } },
  renderer: { plugins: [react()], define: { global: 'globalThis' }, resolve: { alias: { '@': resolve('src/renderer/src'), events: resolve('node_modules/events/events.js'), paper: resolve('node_modules/paper/dist/paper-core.js') } } }
})
