import crypto from 'node:crypto';

export const STREAM_TTL_SECONDS = 600; // 10 minutes

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  return process.env.STREAM_HMAC_SECRET?.trim() || EPHEMERAL_FALLBACK_SECRET;
}

export function encodeTargetUrl(target: string): string {
  return Buffer.from(target, 'utf8').toString('base64url');
}

export function decodeTargetUrl(encoded: string): string | null {
  try {
    const decoded = Buffer.from(encoded, 'base64url').toString('utf8');
    return decoded.length > 0 && decoded.length <= 2048 ? decoded : null;
  } catch {
    return null;
  }
}

export function computeStreamSignature(encodedTarget: string, expUnixSec: number, secretOverride?: string): string {
  const secret = secretOverride ?? getSigningSecret();
  return crypto
    .createHmac('sha256', secret)
    .update(`${encodedTarget}.${expUnixSec}`)
    .digest('hex');
}

export function createSignedProxyUrl(
  target: string,
  filename?: string,
  nowMs = Date.now(),
  secretOverride?: string
): string {
  const encoded = encodeTargetUrl(target);
  const exp = Math.floor(nowMs / 1000) + STREAM_TTL_SECONDS;
  const sig = computeStreamSignature(encoded, exp, secretOverride);
  const params = new URLSearchParams({
    u: encoded,
    exp: String(exp),
    sig,
  });
  if (filename) {
    params.set('name', filename);
  }
  return `/api/stream?${params.toString()}`;
}

export function verifyStreamSignature(
  encodedTarget: string,
  expRaw: string,
  sigRaw: string,
  nowMs = Date.now(),
  secretOverride?: string
): { ok: true; target: string } | { ok: false; code: 'error.stream.invalid_signature' | 'error.stream.expired'; message: string } {
  if (!encodedTarget || !expRaw || !sigRaw) {
    return {
      ok: false,
      code: 'error.stream.invalid_signature',
      message: 'Missing required signature parameters.',
    };
  }

  const exp = Number(expRaw);
  const nowSec = Math.floor(nowMs / 1000);
  if (!Number.isInteger(exp) || exp <= 0) {
    return {
      ok: false,
      code: 'error.stream.invalid_signature',
      message: 'Invalid expiration timestamp.',
    };
  }

  if (exp < nowSec) {
    return {
      ok: false,
      code: 'error.stream.expired',
      message: 'Signed stream link has expired (10-minute window). Re-extract the Pin to mint a fresh link.',
    };
  }

  if (exp - nowSec > STREAM_TTL_SECONDS + 30) {
    return {
      ok: false,
      code: 'error.stream.invalid_signature',
      message: 'Expiration window exceeds permitted TTL.',
    };
  }

  if (!/^[a-f0-9]{64}$/i.test(sigRaw)) {
    return {
      ok: false,
      code: 'error.stream.invalid_signature',
      message: 'Malformed HMAC signature.',
    };
  }

  const expected = computeStreamSignature(encodedTarget, exp, secretOverride);
  const expectedBuf = Buffer.from(expected, 'hex');
  const actualBuf = Buffer.from(sigRaw, 'hex');

  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    return {
      ok: false,
      code: 'error.stream.invalid_signature',
      message: 'HMAC signature verification failed.',
    };
  }

  const decoded = decodeTargetUrl(encodedTarget);
  if (!decoded) {
    return {
      ok: false,
      code: 'error.stream.invalid_signature',
      message: 'Could not decode stream target.',
    };
  }

  return { ok: true, target: decoded };
}
