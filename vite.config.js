import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// GitHub Pages serve i project site da /<nome-repo>/.
// `base` DEVE coincidere col nome esatto del repository, altrimenti in
// produzione gli asset non vengono trovati e la pagina resta bianca.
// Il componente legge graph.json via import.meta.env.BASE_URL, quindi
// questo valore vale sia in dev sia in build.
const base = '/new-release-atlas/'

export default defineConfig({
  base,
  plugins: [
    react(),
    // PWA: genera manifest + service worker (Workbox) e inietta da solo la
    // registrazione nel bundle. Rispetta `base`, quindi scope/start_url e i
    // path degli asset restano sotto /new-release-atlas/.
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['favicon.svg', 'apple-touch-icon-180.png'],
      // Manifest icons are precached through globPatterns below (minus the
      // 1024s), not all of them by the plugin.
      includeManifestIcons: false,
      manifest: {
        id: base,
        name: 'New Release Atlas',
        short_name: 'Atlas',
        description: 'Interactive force-directed map of my music archive.',
        lang: 'en',
        dir: 'ltr',
        start_url: base,
        scope: base,
        display: 'standalone',
        orientation: 'any',
        theme_color: '#2b2724',
        background_color: '#f4f1ea',
        categories: ['music', 'entertainment'],
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'pwa-1024.png', sizes: '1024x1024', type: 'image/png', purpose: 'any' },
          { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'pwa-maskable-1024.png', sizes: '1024x1024', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Precarica l'app shell e i dati: graph.json incluso così la mappa
        // funziona anche offline dopo la prima visita.
        globPatterns: ['**/*.{js,css,html,svg,png,ico,json,webmanifest,woff2}'],
        // The 1024px icons are only fetched when the app is installed: not
        // worth precaching for every visitor.
        globIgnores: ['**/pwa-*1024.png'],
        navigateFallback: `${base}index.html`,
        cleanupOutdatedCaches: true,
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        // I font Google sono cross-origin: cache-first a runtime.
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.origin === 'https://fonts.googleapis.com',
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'google-fonts-stylesheets' },
          },
          {
            urlPattern: ({ url }) => url.origin === 'https://fonts.gstatic.com',
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-webfonts',
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
})
