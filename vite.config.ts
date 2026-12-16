import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

function collectDistUrls(dir: string, rootDir: string): string[] {
  const urls: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      urls.push(...collectDistUrls(fullPath, rootDir))
    } else {
      const rel = path.relative(rootDir, fullPath).split(path.sep).join('/')
      if (rel === 'sw.js' || rel === 'robots.txt' || rel === 'sitemap.xml') {
        continue
      }
      urls.push(`/${rel}`)
    }
  }
  return urls
}

/**
 * Generates a self-hosted, silent offline precache Service Worker (`dist/sw.js`)
 * covering the app shell, lazy worker/JS chunks, and all WASM codecs.
 */
function offlinePrecachePlugin(): Plugin {
  let outDir = 'dist'
  return {
    name: '413-offline-precache',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      if (!fs.existsSync(outDir)) return
      const urls = Array.from(
        new Set(['/', ...collectDistUrls(outDir, outDir)]),
      ).sort()
      const version = crypto
        .createHash('sha256')
        .update(urls.join('\n'))
        .digest('hex')
        .slice(0, 12)

      const swSource = `const CACHE_NAME = '413-offline-${version}';
const PRECACHE_URLS = ${JSON.stringify(urls, null, 2)};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('413-offline-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim())
      .then(() => self.clients.matchAll({ includeUncontrolled: true }))
      .then((clients) => {
        for (const client of clients) {
          client.postMessage({ type: 'OFFLINE_STATUS', ready: true });
        }
      }),
  );
});

self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'CHECK_OFFLINE_READY') return;
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => Promise.all(PRECACHE_URLS.map((u) => cache.match(u))))
      .then((matches) => {
        const ready = matches.every(Boolean);
        if (event.source && 'postMessage' in event.source) {
          event.source.postMessage({ type: 'OFFLINE_STATUS', ready });
        }
      })
      .catch(() => {
        if (event.source && 'postMessage' in event.source) {
          event.source.postMessage({ type: 'OFFLINE_STATUS', ready: false });
        }
      }),
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(() => caches.match('/index.html')),
    );
    return;
  }

  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      });
    }),
  );
});
`
      fs.writeFileSync(path.join(outDir, 'sw.js'), swSource, 'utf8')
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), offlinePrecachePlugin()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  assetsInclude: ['**/*.wasm'],
  optimizeDeps: {
    include: ['@neslinesli93/qpdf-wasm'],
    exclude: [
      '@jsquash/jpeg',
      '@jsquash/oxipng',
      '@jsquash/png',
      '@jsquash/webp',
      '@jsquash/resize',
    ],
  },
  worker: {
    format: 'es',
  },
  server: {
    allowedHosts: ['.trycloudflare.com'],
  },
  preview: {
    allowedHosts: true,
  },
})
