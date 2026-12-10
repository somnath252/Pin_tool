import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { build as astroBuild } from 'astro';
import { extractRouter } from './src/server/routes/extract';
import { streamRouter } from './src/server/routes/stream';
import { dmcaRouter } from './src/server/routes/dmca';
import { advisorRouter } from './src/server/routes/advisor';

const LLMS_TXT_CONTENT = `# PinGlass — Public Pinterest Media Extraction Utility

> Zero-disk Pinterest video (MP4/HLS), HD image, animated GIF, and public board ZIP downloader built with Astro + Tailwind + fflate.

## Core Capabilities
- POST /api/extract: Normalizes pin.it, pinterest.*/pin/<id>, bare Pin IDs, and public board URLs. Uses dual-layer extraction (Layer 1 HTML parse + Layer 2 Resource API fallback) with 6-hour Pin-ID manifest caching.
- GET /api/stream: 10-minute HMAC-SHA256 signed CORS passthrough stream with HTTP Range support and strict SSRF allowlisting (^https://([a-z0-9-]+\\.)?(pinterest\\.[a-z.]+|pin\\.it|pinimg\\.com)/).
- Client-side ZIP Assembly: Uses fflate ZipPassThrough in the browser to bundle multi-pin public boards with 0 MB server disk storage.
- Legal Hygiene: Stores zero user media on server disk; provides a direct DMCA notice submission endpoint at POST /api/dmca.
`;

async function ensureAstroDistBuilt(distDir: string): Promise<void> {
  const indexHtml = path.join(distDir, 'index.html');
  if (fs.existsSync(indexHtml)) return;

  console.log('Building Astro static frontend...');
  await astroBuild({
    root: process.cwd(),
    logLevel: 'warn',
  });
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;
  const distDir = path.resolve(process.cwd(), 'dist');
  const srcAssetsDir = path.resolve(process.cwd(), 'src', 'assets');

  await ensureAstroDistBuilt(distDir);

  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // Static AEO/GEO /llms.txt endpoint
  app.get('/llms.txt', (_req, res) => {
    res.type('text/plain; charset=utf-8').send(LLMS_TXT_CONTENT);
  });

  // API routes
  app.use('/api/extract', extractRouter);
  app.use('/api/stream', streamRouter);
  app.use('/api/dmca', dmcaRouter);
  app.use('/api/advisor', advisorRouter);

  // Serve local generated image assets directly
  if (fs.existsSync(srcAssetsDir)) {
    app.use('/src/assets', express.static(srcAssetsDir, { maxAge: '1h' }));
  }

  // Serve Astro static build output (zero Vite HMR WebSocket injection)
  app.use(express.static(distDir, { index: 'index.html' }));

  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PinGlass Astro + Express server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start PinGlass server:', err);
  process.exit(1);
});
