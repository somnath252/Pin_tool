import { validateAllowlistedUrl } from '../../shared/urlNormalizer';

const CHROME_USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
];

let uaCursor = 0;

export function getRotatedUserAgent(): string {
  const ua = CHROME_USER_AGENTS[uaCursor % CHROME_USER_AGENTS.length];
  uaCursor = (uaCursor + 1) % CHROME_USER_AGENTS.length;
  return ua;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface SafeFetchOptions {
  method?: 'GET' | 'HEAD';
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxRedirects?: number;
  maxRetries?: number;
  /**
   * Optional predicate evaluated on each SSRF-validated 3xx Location target.
   * When true, returns immediately with finalUrl without fetching the destination page.
   */
  stopOnRedirectMatch?: (nextUrl: string) => boolean;
}

/**
 * SSRF-hardened outbound fetch:
 * - Validates initial URL and EVERY redirect hop against ALLOWLIST_HOST_REGEX
 * - Enforces AbortController timeout
 * - Applies exponential backoff on 429 / 403 / 503
 */
export async function safeAllowlistedFetch(
  initialUrl: string,
  options: SafeFetchOptions = {}
): Promise<{ response: Response; finalUrl: string }> {
  const method = options.method ?? 'GET';
  const timeoutMs = options.timeoutMs ?? 10000;
  const maxRedirects = options.maxRedirects ?? 5;
  const maxRetries = options.maxRetries ?? 2;

  let currentUrl = initialUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = validateAllowlistedUrl(currentUrl);
    if (!check.ok) {
      throw new Error(`SSRF_BLOCKED: ${check.reason}`);
    }

    let lastResponse: Response | null = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(check.parsed.toString(), {
          method,
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': getRotatedUserAgent(),
            'Accept-Language': 'en-US,en;q=0.9',
            ...options.headers,
          },
        });
        clearTimeout(timer);

        // Handle redirects with strict allowlist check on next hop
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get('location');
          await res.body?.cancel().catch(() => {});
          if (!location) {
            return { response: res, finalUrl: currentUrl };
          }
          const nextUrl = new URL(location, check.parsed).toString();
          const nextCheck = validateAllowlistedUrl(nextUrl);
          if (!nextCheck.ok) {
            throw new Error(`SSRF_BLOCKED: ${nextCheck.reason}`);
          }
          if (options.stopOnRedirectMatch?.(nextCheck.parsed.toString())) {
            return { response: res, finalUrl: nextCheck.parsed.toString() };
          }
          currentUrl = nextCheck.parsed.toString();
          lastResponse = null;
          break;
        }

        if ((res.status === 429 || res.status === 403 || res.status === 503) && attempt < maxRetries) {
          await res.body?.cancel().catch(() => {});
          lastResponse = res;
          await sleep(250 * Math.pow(2, attempt));
          continue;
        }

        return { response: res, finalUrl: currentUrl };
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof Error && err.message.startsWith('SSRF_BLOCKED')) {
          throw err;
        }
        if (attempt === maxRetries) {
          throw err;
        }
        await sleep(250 * Math.pow(2, attempt));
      }
    }

    if (lastResponse) {
      return { response: lastResponse, finalUrl: currentUrl };
    }
  }

  throw new Error('SSRF_REDIRECT_LIMIT: Too many redirects.');
}
