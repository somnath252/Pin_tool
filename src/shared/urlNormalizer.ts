import type { NormalizeResult } from './types';

/**
 * Strict SSRF allowlist regex mandated by security specification:
 * Only HTTPS URLs targeting pinterest.*, pin.it, or pinimg.com subdomains.
 */
export const ALLOWLIST_HOST_REGEX =
  /^https:\/\/([a-z0-9-]+\.)?(pinterest\.[a-z.]+|pin\.it|pinimg\.com)\//i;

const BARE_PIN_ID_REGEX = /^\d{6,24}$/;

const RESERVED_BOARD_FIRST_SEGMENTS = new Set([
  'pin',
  'ideas',
  'search',
  'today',
  'explore',
  'settings',
  'login',
  'logout',
  'signup',
  'business',
  'resource',
  'url_shortener',
  'redirect',
  'offsite',
  'oauth',
  'sent',
  'source',
  'v3',
  'v5',
  '_',
  'api',
]);

/**
 * Checks whether a hostname is an IP literal, localhost, or private/link-local target.
 */
export function isPrivateOrIpHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  // IPv6 literal
  if (lower.includes(':')) {
    return true;
  }
  // IPv4 literal (decimal, hex, octal, or integer)
  if (/^\d+(\.\d+){0,3}$/.test(lower) || /^0x[0-9a-f]+$/i.test(lower)) {
    return true;
  }
  return false;
}

/**
 * Strictly validates that an outbound URL is safe against SSRF:
 * - HTTPS only
 * - No credentials (username/password)
 * - No custom non-standard ports
 * - Not an IP literal, localhost, or private hostname
 * - Matches ALLOWLIST_HOST_REGEX
 */
export function validateAllowlistedUrl(rawUrl: string): {
  ok: true;
  parsed: URL;
} | {
  ok: false;
  reason: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Malformed URL format.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only HTTPS URLs are permitted.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Embedded URL credentials are not permitted.' };
  }

  if (parsed.port && parsed.port !== '443') {
    return { ok: false, reason: 'Non-standard ports are blocked.' };
  }

  if (isPrivateOrIpHostname(parsed.hostname)) {
    return { ok: false, reason: 'IP literals, localhost, and private hosts are blocked.' };
  }

  // Ensure path starts with "/" so ALLOWLIST_HOST_REGEX evaluates consistently
  const href = parsed.toString();
  if (!ALLOWLIST_HOST_REGEX.test(href)) {
    return {
      ok: false,
      reason: 'Host is outside the allowlisted Pinterest and Pinimg domains.',
    };
  }

  // Additional safeguard: prevent spoofed TLDs like pinterest.com.evil.org
  const hostParts = parsed.hostname.toLowerCase().split('.');
  const isPinIt =
    parsed.hostname.toLowerCase() === 'pin.it' ||
    parsed.hostname.toLowerCase().endsWith('.pin.it');
  const isPinimg =
    parsed.hostname.toLowerCase() === 'pinimg.com' ||
    parsed.hostname.toLowerCase().endsWith('.pinimg.com');

  if (!isPinIt && !isPinimg) {
    // Must have "pinterest" immediately followed by 1 or 2 short TLD labels (e.g. .com, .co.uk, .de, .jp, .fr, .ca)
    const pinIdx = hostParts.lastIndexOf('pinterest');
    const trailingLabels = pinIdx >= 0 ? hostParts.slice(pinIdx + 1) : [];
    const validTldShape =
      pinIdx >= 0 &&
      trailingLabels.length >= 1 &&
      trailingLabels.length <= 2 &&
      trailingLabels.every((label) => /^[a-z]{2,4}$/.test(label));
    if (!validTldShape) {
      return {
        ok: false,
        reason: 'Host domain suffix is not a recognized Pinterest TLD.',
      };
    }
  }

  return { ok: true, parsed };
}

/**
 * URL Normalization Pipeline:
 * Accepts:
 *  - Bare numeric Pin ID (e.g. 1098174690415756357)
 *  - Short links (https://pin.it/code)
 *  - Standard & localized pin URLs (https://sub.pinterest.tld/pin/id/)
 *  - Public board URLs (https://sub.pinterest.tld/user/board/)
 */
export function normalizePinterestInput(rawInput: string): NormalizeResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      ok: false,
      code: 'error.extract.empty_input',
      message: 'Enter a Pinterest Pin link, pin.it short URL, public board URL, or numeric Pin ID.',
    };
  }

  if (trimmed.length > 512) {
    return {
      ok: false,
      code: 'error.extract.invalid_url',
      message: 'Input URL exceeds maximum permitted length.',
    };
  }

  // Case 1: Bare numeric Pin ID
  if (BARE_PIN_ID_REGEX.test(trimmed)) {
    return {
      ok: true,
      target: {
        kind: 'pin',
        pinId: trimmed,
        normalizedUrl: `https://www.pinterest.com/pin/${trimmed}/`,
      },
    };
  }

  // Reject explicit non-HTTPS schemes immediately as SSRF protection
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https:\/\//i.test(trimmed)) {
    return {
      ok: false,
      code: 'error.security.ssrf_blocked',
      message: 'Blocked by SSRF policy: only HTTPS Pinterest URLs are allowed.',
      hint: 'Replace http:// or local schemes with https://www.pinterest.com/... or https://pin.it/...',
    };
  }

  // Allow users to omit "https://" for pinterest.com or pin.it domains
  const candidate = /^https:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  const check = validateAllowlistedUrl(candidate);
  if (!check.ok) {
    return {
      ok: false,
      code: 'error.security.ssrf_blocked',
      message: `Blocked by SSRF policy: ${check.reason}`,
      hint: 'Only public https://pinterest.*, https://pin.it/*, and https://*.pinimg.com/* URLs are accepted.',
    };
  }

  const parsed = check.parsed;
  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split('/').filter(Boolean);

  // Case 2: pin.it short link
  if (host === 'pin.it' || host.endsWith('.pin.it')) {
    const shortCode = segments[0];
    if (!shortCode || !/^[a-zA-Z0-9_-]{3,32}$/.test(shortCode)) {
      return {
        ok: false,
        code: 'error.extract.invalid_url',
        message: 'Short pin.it link is missing a valid pin code.',
      };
    }
    return {
      ok: true,
      target: {
        kind: 'shortlink',
        shortCode,
        normalizedUrl: `https://pin.it/${shortCode}`,
      },
    };
  }

  // Reject direct pinimg.com asset URLs in the extractor input (they belong to /api/stream, not /api/extract)
  if (host === 'pinimg.com' || host.endsWith('.pinimg.com')) {
    return {
      ok: false,
      code: 'error.extract.invalid_url',
      message: 'Paste the Pinterest Pin page URL (pinterest.com/pin/...) rather than a direct pinimg CDN URL.',
    };
  }

  // Case 2B: api.pinterest.com/url_shortener/<code>/redirect/ intermediate shortlink hop
  if (segments[0]?.toLowerCase() === 'url_shortener' && segments[1]) {
    return {
      ok: true,
      target: {
        kind: 'shortlink',
        shortCode: segments[1],
        normalizedUrl: parsed.toString(),
      },
    };
  }

  // Case 3: Standard or localized Pin URL (/pin/<id>/ or /pin/<slug>--<id>/)
  const pinIdx = segments.findIndex((seg) => seg.toLowerCase() === 'pin');
  if (pinIdx !== -1 && segments[pinIdx + 1]) {
    const rawSegment = segments[pinIdx + 1];
    const idMatch = rawSegment.match(/(\d{6,24})(?:\/|$)/);
    if (!idMatch) {
      return {
        ok: false,
        code: 'error.extract.invalid_url',
        message: 'Could not locate a numeric Pin ID inside the URL path.',
      };
    }
    const pinId = idMatch[1];
    return {
      ok: true,
      target: {
        kind: 'pin',
        pinId,
        normalizedUrl: `https://www.pinterest.com/pin/${pinId}/`,
      },
    };
  }

  // Case 4: Public board URL (/<username>/<boardSlug>/) — never on api.* subdomains
  if (!host.startsWith('api.') && segments.length >= 2) {
    const [username, boardSlug] = segments;
    if (
      !RESERVED_BOARD_FIRST_SEGMENTS.has(username.toLowerCase()) &&
      /^[a-zA-Z0-9._-]{2,64}$/.test(username) &&
      /^[a-zA-Z0-9._-]{2,128}$/.test(boardSlug)
    ) {
      return {
        ok: true,
        target: {
          kind: 'board',
          username,
          boardSlug,
          normalizedUrl: `https://www.pinterest.com/${username}/${boardSlug}/`,
        },
      };
    }
  }

  return {
    ok: false,
    code: 'error.extract.invalid_url',
    message: 'Unrecognized Pinterest URL structure. Paste a Pin link, pin.it short URL, or public board link.',
  };
}
