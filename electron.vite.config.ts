import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {},
  preload: {
    // A sandboxed preload cannot require other files, so bundle everything into one.
    build: { externalizeDeps: false }
  },
  renderer: {
    plugins: [react(), tailwindcss()],
    server: {
      host: '127.0.0.1',
      // Only these folders are reachable from the dev server. assets/voice is left out on purpose.
      fs: {
        allow: ['src/renderer', 'src/shared', 'assets/character', 'node_modules'].map((p) =>
          resolve(p)
        )
      }
    },
    // Keep images as files, so the CSP does not need data: URLs.
    build: { assetsInlineLimit: 0 }
  }
})
