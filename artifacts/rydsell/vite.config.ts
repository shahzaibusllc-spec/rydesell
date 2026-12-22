import fs from 'node:fs';
import path from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';

import runtimeErrorOverlay from '@replit/vite-plugin-runtime-error-modal';

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function injectShareMetaTags(
  baseHtml: string,
  data: {
    slug: string;
    title: string;
    description: string;
    shortDescription?: string;
    priceCents?: number | null;
    currencySymbol?: string;
    city?: string | null;
    photos?: { url: string }[];
  } | null,
  origin: string,
): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const stripped = baseHtml
    .replace(/<title>[\s\S]*?<\/title>/i, '')
    .replace(/<meta\s+[^>]*name=["'](?:description|robots|twitter:[^"']+)["'][^>]*\/?>/gi, '')
    .replace(/<meta\s+[^>]*property=["']og:[^"']+["'][^>]*\/?>/gi, '');

  if (!data) {
    const tags = [
      `<title>Listing Unavailable — RydeSell</title>`,
      `<meta name="robots" content="noindex, nofollow" />`,
      `<meta name="description" content="This private vehicle listing is no longer available." />`,
    ].join('\n    ');
    return stripped.replace(/<\/head>/i, `    ${tags}\n  </head>`);
  }

  const pricePrefix =
    typeof data.priceCents === 'number' && data.priceCents > 0
      ? `${data.currencySymbol || '$'}${Math.round(data.priceCents / 100).toLocaleString()} · `
      : '';
  const rawDesc =
    data.shortDescription || data.description?.slice(0, 180) || data.title;
  const fullDesc = `${pricePrefix}${rawDesc}`.slice(0, 200);
  const escapedTitle = escapeHtmlAttr(data.title);
  const escapedDesc = escapeHtmlAttr(fullDesc);
  const shareUrl = `${cleanOrigin}/car/${encodeURIComponent(data.slug)}`;
  const firstPhoto = data.photos?.[0]?.url ? `${cleanOrigin}${data.photos[0].url}` : null;

  const tags = [
    `<title>${escapedTitle} — RydeSell</title>`,
    `<meta name="robots" content="noindex, nofollow" />`,
    `<meta name="description" content="${escapedDesc}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${escapedTitle}" />`,
    `<meta property="og:description" content="${escapedDesc}" />`,
    `<meta property="og:url" content="${escapeHtmlAttr(shareUrl)}" />`,
    ...(firstPhoto ? [`<meta property="og:image" content="${escapeHtmlAttr(firstPhoto)}" />`] : []),
    `<meta name="twitter:card" content="${firstPhoto ? 'summary_large_image' : 'summary'}" />`,
    `<meta name="twitter:title" content="${escapedTitle}" />`,
    `<meta name="twitter:description" content="${escapedDesc}" />`,
    ...(firstPhoto ? [`<meta name="twitter:image" content="${escapeHtmlAttr(firstPhoto)}" />`] : []),
  ].join('\n    ');

  return stripped.replace(/<\/head>/i, `    ${tags}\n  </head>`);
}

function sharePageOgPlugin(): Plugin {
  const fetchPublicShareData = async (slug: string) => {
    const apiPort = process.env.API_PORT || '8080';
    const candidates = [
      `http://127.0.0.1:${apiPort}/api/public/car/${encodeURIComponent(slug)}?metaOnly=1`,
      `http://127.0.0.1:80/api/public/car/${encodeURIComponent(slug)}?metaOnly=1`,
    ];
    for (const url of candidates) {
      try {
        const resp = await fetch(url);
        if (resp.ok) {
          return await resp.json();
        }
        if (resp.status === 404) {
          return null;
        }
      } catch {
        // try next candidate
      }
    }
    return null;
  };

  return {
    name: 'rydesell-share-page-og',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.method !== 'GET' || !req.url) return next();
        const urlPath = req.url.split('?')[0];
        const match = urlPath.match(/^\/car\/([A-Za-z0-9_-]{6,64})\/?$/);
        if (!match) return next();

        try {
          const slug = match[1];
          res.setHeader('X-Robots-Tag', 'noindex, nofollow');
          const rawHtml = fs.readFileSync(
            path.resolve(import.meta.dirname, 'index.html'),
            'utf8',
          );
          const transformed = await server.transformIndexHtml(req.url, rawHtml);
          const proto =
            String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim() || 'https';
          const host =
            String(req.headers['x-forwarded-host'] || req.headers.host || 'rydesell.cc')
              .split(',')[0]
              .trim();
          const origin = `${proto}://${host}`;
          const data = await fetchPublicShareData(slug);
          const finalHtml = injectShareMetaTags(transformed, data, origin);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(finalHtml);
        } catch (err) {
          next(err as Error);
        }
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.method !== 'GET' || !req.url) return next();
        const urlPath = req.url.split('?')[0];
        const match = urlPath.match(/^\/car\/([A-Za-z0-9_-]{6,64})\/?$/);
        if (!match) return next();

        try {
          const slug = match[1];
          res.setHeader('X-Robots-Tag', 'noindex, nofollow');
          const rawHtml = fs.readFileSync(
            path.resolve(import.meta.dirname, 'dist/public/index.html'),
            'utf8',
          );
          const proto =
            String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim() || 'https';
          const host =
            String(req.headers['x-forwarded-host'] || req.headers.host || 'rydesell.cc')
              .split(',')[0]
              .trim();
          const origin = `${proto}://${host}`;
          const data = await fetchPublicShareData(slug);
          const finalHtml = injectShareMetaTags(rawHtml, data, origin);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(finalHtml);
        } catch (err) {
          next(err as Error);
        }
      });
    },
  };
}

const rawPort = process.env.PORT;

if (!rawPort) {
  throw new Error(
    'PORT environment variable is required but was not provided.',
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const basePath = process.env.BASE_PATH;

if (!basePath) {
  throw new Error(
    'BASE_PATH environment variable is required but was not provided.',
  );
}

export default defineConfig({
  base: basePath,
  plugins: [
    sharePageOgPlugin(),
    react(),
    tailwindcss({ optimize: false }),
    runtimeErrorOverlay(),
    ...(process.env.NODE_ENV !== 'production' &&
    process.env.REPL_ID !== undefined
      ? [
          await import('@replit/vite-plugin-cartographer').then((m) =>
            m.cartographer({
              root: path.resolve(import.meta.dirname, '..'),
            }),
          ),
          await import('@replit/vite-plugin-dev-banner').then((m) =>
            m.devBanner(),
          ),
        ]
      : []),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@assets': path.resolve(
        import.meta.dirname,
        '..',
        '..',
        'attached_assets',
      ),
    },
    dedupe: ['react', 'react-dom'],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/public'),
    emptyOutDir: true,
  },
  server: {
    port,
    strictPort: true,
    host: '0.0.0.0',
    allowedHosts: true,
    fs: {
      strict: true,
    },
  },
  preview: {
    port,
    host: '0.0.0.0',
    allowedHosts: true,
  },
});
