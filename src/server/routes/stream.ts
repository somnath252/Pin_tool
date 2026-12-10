import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { Router } from 'express';
import { verifyStreamSignature } from '../security/hmac';
import { validateAllowlistedUrl } from '../../shared/urlNormalizer';
import { safeAllowlistedFetch } from '../security/ssrf';

export const streamRouter = Router();

const SHOWCASE_ASSETS_DIR = path.resolve(process.cwd(), 'src', 'assets', 'images');

function sanitizeDownloadName(raw: unknown): string {
  if (typeof raw !== 'string') return 'pinglass_media';
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96);
  return cleaned || 'pinglass_media';
}

function contentTypeFromFilename(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl';
  return 'image/jpeg';
}

/**
 * GET /api/stream
 * HMAC-signed, SSRF-protected CORS passthrough proxy supporting HTTP Range
 * requests for Ghost-Downloader-3 segmented client downloads.
 * Zero user media is ever written to server disk.
 */
streamRouter.get('/', async (req, res) => {
  const u = typeof req.query.u === 'string' ? req.query.u : '';
  const exp = typeof req.query.exp === 'string' ? req.query.exp : '';
  const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
  const filename = sanitizeDownloadName(req.query.name);

  const verified = verifyStreamSignature(u, exp, sig);
  if (!verified.ok) {
    res.status(403).json({
      ok: false,
      code: verified.code,
      message: verified.message,
    });
    return;
  }

  const target = verified.target;

  // Path A: Signed local showcase asset (strictly confined inside src/assets/images/)
  if (target.startsWith('showcase:')) {
    const assetName = target.slice('showcase:'.length);
    if (!/^[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp|gif|mp4)$/i.test(assetName)) {
      res.status(400).json({
        ok: false,
        code: 'error.stream.invalid_signature',
        message: 'Invalid showcase asset identifier.',
      });
      return;
    }

    const resolvedPath = path.resolve(SHOWCASE_ASSETS_DIR, assetName);
    if (!resolvedPath.startsWith(SHOWCASE_ASSETS_DIR + path.sep)) {
      res.status(403).json({
        ok: false,
        code: 'error.security.ssrf_blocked',
        message: 'Path traversal attempt blocked.',
      });
      return;
    }

    if (!fs.existsSync(resolvedPath)) {
      res.status(404).json({
        ok: false,
        code: 'error.upstream.not_found',
        message: 'Showcase asset file not found.',
      });
      return;
    }

    const stat = fs.statSync(resolvedPath);
    const totalSize = stat.size;
    const rangeHeader = req.headers.range;
    const contentType = contentTypeFromFilename(filename);

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Type', contentType);

    if (rangeHeader && /^bytes=\d*-\d*$/i.test(rangeHeader)) {
      const [startStr, endStr] = rangeHeader.replace(/^bytes=/i, '').split('-');
      const start = startStr ? parseInt(startStr, 10) : 0;
      const end = endStr ? Math.min(parseInt(endStr, 10), totalSize - 1) : totalSize - 1;

      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
        return;
      }

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(resolvedPath, { start, end }).pipe(res);
      return;
    }

    res.status(200);
    res.setHeader('Content-Length', String(totalSize));
    fs.createReadStream(resolvedPath).pipe(res);
    return;
  }

  // Path B: Remote Pinterest / Pinimg CDN stream with strict SSRF allowlist
  const allowCheck = validateAllowlistedUrl(target);
  if (!allowCheck.ok) {
    res.status(403).json({
      ok: false,
      code: 'error.security.ssrf_blocked',
      message: `Stream target rejected: ${allowCheck.reason}`,
    });
    return;
  }

  try {
    const upstreamHeaders: Record<string, string> = {
      Referer: 'https://www.pinterest.com/',
    };
    if (typeof req.headers.range === 'string' && /^bytes=\d*-\d*$/i.test(req.headers.range)) {
      upstreamHeaders.Range = req.headers.range;
    }

    const { response } = await safeAllowlistedFetch(allowCheck.parsed.toString(), {
      timeoutMs: 15_000,
      maxRedirects: 3,
      headers: upstreamHeaders,
    });

    if (!response.ok && response.status !== 206) {
      res.status(response.status === 404 ? 404 : 502).json({
        ok: false,
        code: 'error.upstream.network',
        message: `Upstream media host returned HTTP ${response.status}.`,
      });
      return;
    }

    const contentType = response.headers.get('content-type') || contentTypeFromFilename(filename);
    const contentLength = response.headers.get('content-length');
    const contentRange = response.headers.get('content-range');
    const acceptRanges = response.headers.get('accept-ranges') || 'bytes';

    res.status(response.status);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', acceptRanges);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    if (contentRange) res.setHeader('Content-Range', contentRange);

    if (!response.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(response.body as unknown as import('node:stream/web').ReadableStream);
    nodeStream.on('error', () => {
      if (!res.headersSent) {
        res.status(502).end();
      } else {
        res.end();
      }
    });
    nodeStream.pipe(res);
  } catch {
    if (!res.headersSent) {
      res.status(502).json({
        ok: false,
        code: 'error.upstream.network',
        message: 'Failed to stream media from upstream CDN.',
      });
    }
  }
});
