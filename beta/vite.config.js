import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // the admin site lives under /admin on GitHub Pages: the app's offline cache must not answer for it
      workbox: { navigateFallbackDenylist: [/\/admin(\/|$)/] },
      includeAssets: ['talent-apple2-180.png', 'talent-favicon2-64.png'],
      manifest: {
        name: 'טאלנט',
        short_name: 'טאלנט',
        description: 'כישרונות מהקהילה, קרוב לבית',
        lang: 'he',
        dir: 'rtl',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#FFFFFF',
        theme_color: '#0B7F86',
        icons: [
          { src: 'talent-icon2-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'talent-icon2-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'talent-maskable2-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      }
    })
  ]
})
