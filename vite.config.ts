import tailwindcss from '@tailwindcss/vite';
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import {defineConfig, Plugin} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

function resolveBuildStamp() {
  let appVersion = '1.4.0';
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')) as {
      version?: string;
    };
    if (pkg.version) appVersion = String(pkg.version);
  } catch {
    // Fallback to default version
  }

  let gitBranch = process.env.VERCEL_GIT_COMMIT_REF || 'local';
  try {
    const out = execSync('git rev-parse --abbrev-ref HEAD', {
      cwd: __dirname,
      stdio: ['ignore', 'pipe', 'ignore']
    })
      .toString()
      .trim();
    if (out) gitBranch = out;
  } catch {
    // Non-git container fallback
  }

  let gitSha = process.env.VERCEL_GIT_COMMIT_SHA ? process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 7) : 'nogit';
  try {
    const out = execSync('git rev-parse --short HEAD', {
      cwd: __dirname,
      stdio: ['ignore', 'pipe', 'ignore']
    })
      .toString()
      .trim();
    if (out) gitSha = out;
  } catch {
    // Non-git container fallback
  }

  const buildTime = `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  return { appVersion, gitBranch, gitSha, buildTime };
}

function compressPublicDataPlugin(): Plugin {
  const gzCache = new Map<string, { mtimeMs: number; size: number; etag: string; gz: Buffer }>();

  const attachMiddleware = (middlewares: {
    use: (fn: (req: any, res: any, next: () => void) => void) => void;
  }) => {
    middlewares.use((req, res, next) => {
      const method = String(req.method || 'GET').toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') {
        next();
        return;
      }
      if (req.headers.range) {
        next();
        return;
      }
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
        if (!cached || cached.mtimeMs !== stat.mtimeMs || cached.size !== stat.size) {
          const raw = fs.readFileSync(filePath);
          const gz = zlib.gzipSync(raw, { level: 6 });
          const etag = `W/"${stat.size}-${Math.trunc(stat.mtimeMs)}-gz"`;
          cached = { mtimeMs: stat.mtimeMs, size: stat.size, etag, gz };
          gzCache.set(filePath, cached);
        }

        const ifNoneMatch = String(req.headers['if-none-match'] || '');
        if (ifNoneMatch && ifNoneMatch === cached.etag) {
          res.statusCode = 304;
          res.setHeader('ETag', cached.etag);
          res.setHeader('Vary', 'Accept-Encoding');
          res.setHeader('Cache-Control', 'public, max-age=3600');
          res.end();
          return;
        }

        res.statusCode = 200;
        res.setHeader(
          'Content-Type',
          reqUrl.endsWith('.json') ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8'
        );
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('ETag', cached.etag);
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('Content-Length', String(cached.gz.length));
        if (method === 'HEAD') {
          res.end();
        } else {
          res.end(cached.gz);
        }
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

export default defineConfig(() => {
  const buildStamp = resolveBuildStamp();
  return {
    define: {
      __APP_VERSION__: JSON.stringify(buildStamp.appVersion),
      __GIT_BRANCH__: JSON.stringify(buildStamp.gitBranch),
      __GIT_SHA__: JSON.stringify(buildStamp.gitSha),
      __BUILD_TIME__: JSON.stringify(buildStamp.buildTime),
    },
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
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          navigateFallbackDenylist: [/^\/api\//, /^\/data\//, /^\/posters\//, /^\/assets\//],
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
              urlPattern: /\/data\/catalog\.json$/i,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'linguaplay-catalog-cache',
                networkTimeoutSeconds: 4,
                expiration: {
                  maxEntries: 4,
                  maxAgeSeconds: 60 * 60 * 24 * 7,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /\/data\/youtube-index\.json$/i,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'linguaplay-yt-index-cache',
                networkTimeoutSeconds: 4,
                expiration: {
                  maxEntries: 4,
                  maxAgeSeconds: 60 * 60 * 24 * 7,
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
                  maxEntries: 150,
                  maxAgeSeconds: 60 * 60 * 24 * 90,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /\/posters\/.*\.(jpg|jpeg|png|webp)$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'linguaplay-posters-cache',
                expiration: {
                  maxEntries: 120,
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
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/firebase/') || id.includes('node_modules/@firebase/')) {
              return 'vendor-firebase';
            }
            if (id.includes('node_modules/pdfjs-dist/')) {
              return 'vendor-pdfjs';
            }
            if (id.includes('node_modules/tesseract.js/') || id.includes('node_modules/tesseract.js-core/')) {
              return 'vendor-tesseract';
            }
            return undefined;
          },
        },
      },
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
      allowedHosts: true,
    },
    preview: {
      allowedHosts: true,
    },
  };
});
