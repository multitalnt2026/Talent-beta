// The admin site (talent-admin): a separate build from the same code, without the PWA.
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  root: resolve(here, 'admin'),
  envDir: here,
  publicDir: resolve(here, 'admin/public'), // its own home-screen icon
  plugins: [react()],
  build: { outDir: resolve(here, 'dist-admin'), emptyOutDir: true },
  server: { port: 5174 },
  preview: { port: 4174 }
})
