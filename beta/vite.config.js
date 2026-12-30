import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// the test site (VITE_STAGING=1) gets its own home-screen name, so it isn't mistaken for the real app
const STAGING = process.env.VITE_STAGING === '1'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // the admin site (/admin) and the test site (/staging) live beside the app on GitHub Pages:
      // the app's offline cache must not answer for them
      workbox: { navigateFallbackDenylist: STAGING ? [/\/admin(\/|$)/] : [/\/admin(\/|$)/, /\/staging(\/|$)/] },
      includeAssets: ['talent-apple2-180.png', 'talent-favicon2-64.png'],
      manifest: {
        name: STAGING ? 'טאלנט בדיקות' : 'טאלנט',
        short_name: STAGING ? 'בדיקות' : 'טאלנט',
        description: 'כישרונות מהקהילה, קרוב לבית',
        lang: 'he',
        dir: 'rtl',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#FEFEFE',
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
