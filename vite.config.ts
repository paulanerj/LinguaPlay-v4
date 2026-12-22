import tailwindcss from '@tailwindcss/vite';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import {defineConfig, loadEnv, Plugin} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

function compressPublicDataPlugin(): Plugin {
  const gzCache = new Map<string, { mtimeMs: number; gz: Buffer }>();

  const attachMiddleware = (middlewares: {
    use: (fn: (req: any, res: any, next: () => void) => void) => void;
  }) => {
    middlewares.use((req, res, next) => {
      const reqUrl = typeof req.url === 'string' ? req.url.split('?')[0] : '';
      if (!reqUrl.startsWith('/data/') || !/\.(json|srt)$/i.test(reqUrl)) {
        next();
        return;
      }
      const acceptEncoding = String(req.headers['accept-encoding'] || '');
      if (!acceptEncoding.includes('gzip')) {
        next();
        return;
      }
      const filePath = path.resolve(__dirname, 'public', reqUrl.slice(1));
      if (!filePath.startsWith(path.resolve(__dirname, 'public', 'data'))) {
        next();
        return;
      }
      try {
        const stat = fs.statSync(filePath);
        let cached = gzCache.get(filePath);
        if (!cached || cached.mtimeMs !== stat.mtimeMs) {
          const raw = fs.readFileSync(filePath);
          cached = { mtimeMs: stat.mtimeMs, gz: zlib.gzipSync(raw, { level: 6 }) };
          gzCache.set(filePath, cached);
        }
        res.statusCode = 200;
        res.setHeader(
          'Content-Type',
          reqUrl.endsWith('.json') ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8'
        );
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('Content-Length', String(cached.gz.length));
        res.end(cached.gz);
      } catch {
        next();
      }
    });
  };

  return {
    name: 'linguaplay-compress-public-data',
    configureServer(server) {
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares);
    },
  };
}

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  return {
    plugins: [
      compressPublicDataPlugin(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
        manifest: {
          id: '/',
          name: 'LinguaPlay Mandarin Studio',
          short_name: 'LinguaPlay',
          description: 'Subtitle-driven Mandarin learning studio with tone contour diagnostics, dictation, and spaced repetition.',
          theme_color: '#0b0f17',
          background_color: '#0b0f17',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,srt}'],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /\/data\/.*\.(json|srt)$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'linguaplay-data-cache',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 90,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
    ],
    define: {
      'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
