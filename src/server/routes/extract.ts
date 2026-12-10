import { Router } from 'express';
import { runPinterestExtraction } from '../extractors/pinterestExtractor';

export const extractRouter = Router();

/**
 * Optional Cloudflare Turnstile verification when TURNSTILE_SECRET_KEY is configured.
 */
async function verifyTurnstileIfConfigured(token: unknown, remoteIp?: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return true;
  if (typeof token !== 'string' || !token.trim()) return false;

  try {
    const body = new URLSearchParams({
      secret,
      response: token.trim(),
      ...(remoteIp ? { remoteip: remoteIp } : {}),
    });
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body,
    });
    const data = (await res.json()) as { success?: boolean };
    return Boolean(data.success);
  } catch {
    return false;
  }
}

extractRouter.post('/', async (req, res) => {
  const body = req.body as { url?: unknown; turnstileToken?: unknown; bypassCache?: unknown } | undefined;

  if (!body || typeof body.url !== 'string') {
    res.status(400).json({
      ok: false,
      code: 'error.extract.empty_input',
      message: 'Request body must include a string "url" field.',
    });
    return;
  }

  const turnstileOk = await verifyTurnstileIfConfigured(body.turnstileToken, req.ip);
  if (!turnstileOk) {
    res.status(403).json({
      ok: false,
      code: 'error.security.turnstile_failed',
      message: 'Human verification check failed. Please retry.',
    });
    return;
  }

  const result = await runPinterestExtraction(body.url, {
    bypassCache: Boolean(body.bypassCache),
  });

  if (!result.ok) {
    const status =
      result.code === 'error.security.ssrf_blocked'
        ? 403
        : result.code === 'error.upstream.not_found'
          ? 404
          : result.code === 'error.upstream.rate_limited'
            ? 429
            : result.code.startsWith('error.extract.')
              ? 400
              : 502;
    res.status(status).json(result);
    return;
  }

  res.status(200).json(result);
});
