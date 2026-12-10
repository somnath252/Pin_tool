import type {
  DownloadItem,
  ExtractResponse,
  ExtractSuccessResponse,
  NormalizedTarget,
} from '../../shared/types';
import { normalizePinterestInput } from '../../shared/urlNormalizer';
import {
  buildFfmpegHlsCommand,
  parseLayer1Html,
  parseLayer2BoardResource,
  parseLayer2PinResource,
  parseOembedPin,
  sanitizeFilename,
  type ParsedPinMedia,
} from '../../shared/parsers';
import { findShowcaseByPinIdOrCode } from '../../shared/showcase';
import { createSignedProxyUrl } from '../security/hmac';
import { safeAllowlistedFetch } from '../security/ssrf';
import { PIN_CACHE_TTL_SEC, sharedPinCache } from '../cache/pinCache';

function signParsedItems(parsed: ParsedPinMedia): DownloadItem[] {
  return parsed.items.map((item) => {
    const baseName = item.title ?? parsed.title;
    const filename = sanitizeFilename(`${baseName}_${item.width}x${item.height}`, item.ext);
    return {
      ...item,
      signed_proxy_url: createSignedProxyUrl(item.direct_url, filename),
    };
  });
}

function buildSuccessFromShowcase(
  target: NormalizedTarget,
  showcase: NonNullable<ReturnType<typeof findShowcaseByPinIdOrCode>>
): ExtractSuccessResponse {
  const items: DownloadItem[] = showcase.items.map((entry, idx) => {
    const baseName = entry.title ?? showcase.title;
    const filename = sanitizeFilename(`${baseName}_${entry.width}x${entry.height}`, entry.ext);
    // Sign local showcase asset with `showcase:` token verified strictly against src/assets/images/
    const signedProxyUrl = createSignedProxyUrl(`showcase:${entry.localAssetFile}`, filename);
    return {
      index: idx,
      type: entry.type,
      label: entry.label,
      width: entry.width,
      height: entry.height,
      ext: entry.ext,
      approx_bytes: entry.approx_bytes,
      direct_url: entry.direct_url,
      signed_proxy_url: signedProxyUrl,
      duration_sec: entry.duration_sec,
      pin_id: entry.pin_id,
      title: entry.title,
      creator: entry.creator,
      thumbnail_url: entry.thumbnailAsset,
    };
  });

  return {
    ok: true,
    pin_id: showcase.pinId,
    media_type: showcase.mediaType,
    title: showcase.title,
    creator: showcase.creator,
    board_name: showcase.boardName,
    thumbnail_url: showcase.thumbnailAsset,
    source_url: target.normalizedUrl,
    source_layer: 'showcase_fixture',
    cached: false,
    cache_ttl_sec: PIN_CACHE_TTL_SEC,
    hls_only: false,
    items,
  };
}

/**
 * Resolves a pin.it short link safely via SSRF-checked manual redirect hops.
 * Stops immediately once a redirect Location normalizes to a Pin or Board URL
 * so we never waste a full HTML download on `/pin/<id>/sent/...`.
 */
async function resolveShortlinkTarget(shortUrl: string): Promise<NormalizedTarget | null> {
  const { finalUrl } = await safeAllowlistedFetch(shortUrl, {
    timeoutMs: 7000,
    maxRedirects: 5,
    maxRetries: 1,
    headers: { Accept: 'text/html,application/xhtml+xml' },
    stopOnRedirectMatch: (nextUrl) => {
      const check = normalizePinterestInput(nextUrl);
      return check.ok && (check.target.kind === 'pin' || check.target.kind === 'board');
    },
  });
  const normalized = normalizePinterestInput(finalUrl);
  return normalized.ok ? normalized.target : null;
}

/**
 * Layer 1: Fast HTML extraction (<400ms typical)
 * Fetches public pin HTML with modern browser navigation headers.
 */
async function extractViaLayer1Html(pinUrl: string, pinId: string): Promise<ParsedPinMedia | null> {
  const { response } = await safeAllowlistedFetch(pinUrl, {
    timeoutMs: 10000,
    maxRetries: 1,
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': 'none',
      'Upgrade-Insecure-Requests': '1',
    },
  });

  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 404) {
      throw new Error('UPSTREAM_NOT_FOUND');
    }
    if (response.status === 429) {
      throw new Error('UPSTREAM_RATE_LIMITED');
    }
    return null;
  }

  const html = await response.text();
  return parseLayer1Html(html, pinId);
}

/**
 * Layer 2A: Resource API fallback (/resource/PinResource/get/)
 */
async function extractViaLayer2PinResource(pinId: string): Promise<ParsedPinMedia | null> {
  const dataParam = JSON.stringify({
    options: {
      id: pinId,
      field_set_key: 'detailed',
    },
    context: {},
  });

  const apiUrl = `https://www.pinterest.com/resource/PinResource/get/?source_url=${encodeURIComponent(
    `/pin/${pinId}/`
  )}&data=${encodeURIComponent(dataParam)}`;

  const { response } = await safeAllowlistedFetch(apiUrl, {
    timeoutMs: 7000,
    maxRetries: 0,
    headers: {
      Accept: 'application/json, text/javascript, */*; q=0.01',
      'X-Requested-With': 'XMLHttpRequest',
      'X-Pinterest-AppState': 'active',
      Referer: `https://www.pinterest.com/pin/${pinId}/`,
    },
  });

  if (response.status === 404) {
    await response.body?.cancel().catch(() => {});
    throw new Error('UPSTREAM_NOT_FOUND');
  }
  if (response.status === 429) {
    await response.body?.cancel().catch(() => {});
    throw new Error('UPSTREAM_RATE_LIMITED');
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return null;
  }

  const json = await response.json();
  return parseLayer2PinResource(json, pinId);
}

/**
 * Layer 2B: Public oEmbed fallback (https://www.pinterest.com/oembed.json?url=...)
 * Cookie-free public JSON endpoint that remains reliable even when HTML or PinResource is throttled.
 */
async function extractViaLayer2Oembed(pinId: string): Promise<ParsedPinMedia | null> {
  const pinUrl = `https://www.pinterest.com/pin/${pinId}/`;
  const oembedUrl = `https://www.pinterest.com/oembed.json?url=${encodeURIComponent(pinUrl)}`;

  const { response } = await safeAllowlistedFetch(oembedUrl, {
    timeoutMs: 7000,
    maxRetries: 1,
    headers: {
      Accept: 'application/json',
    },
  });

  if (response.status === 404) {
    await response.body?.cancel().catch(() => {});
    throw new Error('UPSTREAM_NOT_FOUND');
  }
  if (response.status === 429) {
    await response.body?.cancel().catch(() => {});
    throw new Error('UPSTREAM_RATE_LIMITED');
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return null;
  }

  const json = await response.json();
  return parseOembedPin(json, pinId);
}

/**
 * Probes candidate CDN media URLs in parallel via SSRF-checked HEAD requests to:
 * 1. Fill real `Content-Length` byte sizes
 * 2. Auto-correct `.jpg` -> `.png` on `/originals/` when Pinterest stored the original as PNG
 * 3. Filter out synthesized renditions that return 404 on pinimg.com
 */
async function verifyAndEnrichItems(parsed: ParsedPinMedia): Promise<ParsedPinMedia> {
  if (parsed.mediaType === 'board' || parsed.items.length === 0) {
    return parsed;
  }

  const probed = await Promise.all(
    parsed.items.map(async (item) => {
      if (item.is_hls || item.ext === 'm3u8') {
        return { keep: true, item };
      }
      try {
        const { response } = await safeAllowlistedFetch(item.direct_url, {
          method: 'HEAD',
          timeoutMs: 2500,
          maxRedirects: 2,
          maxRetries: 0,
        });
        await response.body?.cancel().catch(() => {});

        if (response.ok) {
          const contentLen = Number(response.headers.get('content-length'));
          return {
            keep: true,
            item: {
              ...item,
              approx_bytes: Number.isFinite(contentLen) && contentLen > 0 ? contentLen : item.approx_bytes,
            },
          };
        }

        // Pinterest frequently serves 736x as .jpg even when /originals/ is .png
        if (
          (response.status === 404 || response.status === 403) &&
          item.direct_url.includes('/originals/') &&
          item.direct_url.endsWith('.jpg')
        ) {
          const pngUrl = item.direct_url.replace(/\.jpg$/i, '.png');
          const { response: pngRes } = await safeAllowlistedFetch(pngUrl, {
            method: 'HEAD',
            timeoutMs: 2500,
            maxRedirects: 2,
            maxRetries: 0,
          });
          await pngRes.body?.cancel().catch(() => {});
          if (pngRes.ok) {
            const pngLen = Number(pngRes.headers.get('content-length'));
            return {
              keep: true,
              item: {
                ...item,
                direct_url: pngUrl,
                ext: 'png' as const,
                label: item.label.replace(/\bJPG\b/i, 'PNG'),
                approx_bytes: Number.isFinite(pngLen) && pngLen > 0 ? pngLen : item.approx_bytes,
              },
            };
          }
        }

        if (response.status === 404 || response.status === 403) {
          return { keep: false, item };
        }
        return { keep: true, item };
      } catch {
        // On transient HEAD timeout, keep item rather than dropping valid media
        return { keep: true, item };
      }
    })
  );

  const verified = probed.filter((entry) => entry.keep).map((entry, idx) => ({ ...entry.item, index: idx }));
  if (verified.length === 0) {
    return parsed;
  }

  const bestThumb =
    verified.find((i) => (i.type === 'image' || i.type === 'gif') && i.direct_url.includes('/736x/'))?.direct_url ??
    verified.find((i) => i.type === 'image' || i.type === 'gif')?.direct_url ??
    parsed.thumbnailUrl;

  return {
    ...parsed,
    thumbnailUrl: bestThumb,
    items: verified,
  };
}

/**
 * Layer 2: Board Feed Resource (/resource/BoardFeedResource/get/)
 */
async function extractViaLayer2Board(username: string, boardSlug: string): Promise<ParsedPinMedia | null> {
  const sourcePath = `/${username}/${boardSlug}/`;
  const dataParam = JSON.stringify({
    options: {
      board_url: sourcePath,
      page_size: 50,
      field_set_key: 'react_grid_pin',
    },
    context: {},
  });

  const apiUrl = `https://www.pinterest.com/resource/BoardFeedResource/get/?source_url=${encodeURIComponent(
    sourcePath
  )}&data=${encodeURIComponent(dataParam)}`;

  const { response } = await safeAllowlistedFetch(apiUrl, {
    timeoutMs: 9000,
    headers: {
      Accept: 'application/json, text/javascript, */*; q=0.01',
      'X-Requested-With': 'XMLHttpRequest',
      Referer: `https://www.pinterest.com${sourcePath}`,
    },
  });

  if (response.status === 404) {
    await response.body?.cancel().catch(() => {});
    throw new Error('UPSTREAM_NOT_FOUND');
  }
  if (response.status === 429) {
    await response.body?.cancel().catch(() => {});
    throw new Error('UPSTREAM_RATE_LIMITED');
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return null;
  }

  const json = await response.json();
  return parseLayer2BoardResource(json, username, boardSlug, 50);
}

/**
 * Main Cobalt-inspired extraction pipeline:
 * 1. Normalize & SSRF validate URL
 * 2. Check deterministic showcase samples (instant preview & real local streaming)
 * 3. Resolve pin.it shortlinks without fetching final destination HTML
 * 4. Check 6-hour Pin-ID cache (0 upstream calls on hit, re-signing fresh 10-min proxy URLs)
 * 5. Run Multi-Layer Extractor (Layer 1 HTML -> Layer 2A Resource API -> Layer 2B oEmbed)
 * 6. Probe & verify CDN renditions for real file sizes before signing HMAC proxy URLs
 */
export async function runPinterestExtraction(
  rawUrl: string,
  options: { bypassCache?: boolean } = {}
): Promise<ExtractResponse> {
  const normalized = normalizePinterestInput(rawUrl);
  if (!normalized.ok) {
    return {
      ok: false,
      code: normalized.code,
      message: normalized.message,
      hint: normalized.hint,
    };
  }

  let target = normalized.target;

  // Built-in showcase samples (so Try Sample chips work deterministically offline & online)
  const showcase = findShowcaseByPinIdOrCode(
    target.pinId,
    target.shortCode,
    target.username,
    target.boardSlug
  );
  if (showcase) {
    const cacheKey = `showcase:${showcase.key}`;
    const cachedHit = !options.bypassCache ? sharedPinCache.get(cacheKey) : null;
    if (cachedHit) {
      return {
        ...cachedHit.hit,
        cached: true,
        cache_ttl_sec: cachedHit.ttlRemainingSec,
      };
    }
    const fresh = buildSuccessFromShowcase(target, showcase);
    sharedPinCache.set(cacheKey, fresh);
    return fresh;
  }

  // Resolve pin.it short link safely before extraction (stopping as soon as Location is a Pin/Board)
  if (target.kind === 'shortlink') {
    try {
      const resolved = await resolveShortlinkTarget(target.normalizedUrl);
      if (!resolved || resolved.kind === 'shortlink') {
        return {
          ok: false,
          code: 'error.upstream.not_found',
          message: 'Could not resolve pin.it short link to a public Pin or Board.',
        };
      }
      target = resolved;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Short link resolution failed.';
      if (msg.startsWith('SSRF_BLOCKED')) {
        return {
          ok: false,
          code: 'error.security.ssrf_blocked',
          message: 'Short link redirected to a disallowed host outside Pinterest.',
        };
      }
      return {
        ok: false,
        code: 'error.upstream.network',
        message: 'Unable to resolve pin.it redirect right now.',
        hint: 'Try pasting the full pinterest.com/pin/... URL directly.',
      };
    }
  }

  const cacheKey =
    target.kind === 'pin'
      ? `pin:${target.pinId}`
      : `board:${target.username}/${target.boardSlug}`;

  if (!options.bypassCache) {
    const hit = sharedPinCache.get(cacheKey);
    if (hit) {
      // Re-mint fresh 10-minute HMAC proxy signatures on cache hit
      const resignedItems = hit.hit.items.map((item) => ({
        ...item,
        signed_proxy_url: createSignedProxyUrl(
          item.direct_url,
          sanitizeFilename(`${item.title ?? hit.hit.title}_${item.width}x${item.height}`, item.ext)
        ),
      }));
      return {
        ...hit.hit,
        cached: true,
        cache_ttl_sec: hit.ttlRemainingSec,
        items: resignedItems,
      };
    }
  }

  try {
    if (target.kind === 'board' && target.username && target.boardSlug) {
      const boardData = await extractViaLayer2Board(target.username, target.boardSlug);
      if (!boardData) {
        return {
          ok: false,
          code: 'error.upstream.parse_failed',
          message: 'Could not extract pins from this board. Ensure the board is public.',
        };
      }
      const success: ExtractSuccessResponse = {
        ok: true,
        pin_id: boardData.pinId,
        media_type: 'board',
        title: boardData.title,
        creator: boardData.creator,
        board_name: boardData.boardName,
        thumbnail_url: boardData.thumbnailUrl,
        source_url: target.normalizedUrl,
        source_layer: 'layer2_resource_api',
        cached: false,
        cache_ttl_sec: PIN_CACHE_TTL_SEC,
        hls_only: false,
        items: signParsedItems(boardData),
      };
      sharedPinCache.set(cacheKey, success);
      return success;
    }

    const pinId = target.pinId!;
    let parsed: ParsedPinMedia | null = null;
    let sourceLayer: ExtractSuccessResponse['source_layer'] = 'layer1_html';
    let lastError: Error | null = null;

    // Layer 1: Fast HTML parse (<400ms typical)
    try {
      parsed = await extractViaLayer1Html(target.normalizedUrl, pinId);
      sourceLayer = 'layer1_html';
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('UPSTREAM_NETWORK');
      if (lastError.message.startsWith('SSRF_BLOCKED')) {
        throw lastError;
      }
    }

    // Layer 2A: Resource API fallback
    if (!parsed) {
      try {
        parsed = await extractViaLayer2PinResource(pinId);
        if (parsed) sourceLayer = 'layer2_resource_api';
      } catch (err) {
        if (!lastError) lastError = err instanceof Error ? err : new Error('UPSTREAM_NETWORK');
        if (err instanceof Error && err.message.startsWith('SSRF_BLOCKED')) {
          throw err;
        }
      }
    }

    // Layer 2B: Public oEmbed fallback (resilient against HTML 429 / PinResource 403)
    if (!parsed) {
      try {
        parsed = await extractViaLayer2Oembed(pinId);
        if (parsed) sourceLayer = 'layer2_oembed';
      } catch (err) {
        if (!lastError) lastError = err instanceof Error ? err : new Error('UPSTREAM_NETWORK');
        if (err instanceof Error && err.message.startsWith('SSRF_BLOCKED')) {
          throw err;
        }
      }
    }

    // Also enrich creator handle from oEmbed if Layer 1 HTML lacked author info
    if (parsed && parsed.creator === '@pinterest_creator') {
      try {
        const oembedMeta = await extractViaLayer2Oembed(pinId);
        if (oembedMeta?.creator && oembedMeta.creator !== '@pinterest_creator') {
          parsed = { ...parsed, creator: oembedMeta.creator };
        }
      } catch {
        // Optional creator enrichment; never fail extraction
      }
    }

    if (!parsed) {
      if (lastError) {
        throw lastError;
      }
      return {
        ok: false,
        code: 'error.upstream.private_pin',
        message: 'No public media found on this Pin. It may be private, removed, or region-restricted.',
        hint: 'Verify the Pin opens in an incognito browser tab, or try one of the sample links.',
      };
    }

    const enriched = await verifyAndEnrichItems(parsed);

    const success: ExtractSuccessResponse = {
      ok: true,
      pin_id: enriched.pinId,
      media_type: enriched.mediaType,
      title: enriched.title,
      creator: enriched.creator,
      board_name: enriched.boardName,
      thumbnail_url: enriched.thumbnailUrl,
      source_url: target.normalizedUrl,
      source_layer: sourceLayer,
      cached: false,
      cache_ttl_sec: PIN_CACHE_TTL_SEC,
      hls_only: enriched.hlsOnly,
      hls_ffmpeg_command: enriched.hlsUrl
        ? buildFfmpegHlsCommand(enriched.hlsUrl, sanitizeFilename(enriched.title, 'mp4'))
        : undefined,
      items: signParsedItems(enriched),
    };
    sharedPinCache.set(cacheKey, success);
    return success;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'UPSTREAM_NOT_FOUND') {
      return {
        ok: false,
        code: 'error.upstream.not_found',
        message: 'Pin or board not found (HTTP 404). Check that the URL is complete and public.',
      };
    }
    if (msg === 'UPSTREAM_RATE_LIMITED') {
      return {
        ok: false,
        code: 'error.upstream.rate_limited',
        message: 'Pinterest temporarily rate-limited this request (HTTP 429). Please retry in a few seconds.',
      };
    }
    if (msg.startsWith('SSRF_BLOCKED')) {
      return {
        ok: false,
        code: 'error.security.ssrf_blocked',
        message: 'Blocked upstream redirect outside allowlisted domains.',
      };
    }
    return {
      ok: false,
      code: 'error.upstream.network',
      message: 'Upstream Pinterest fetch timed out or could not be reached from this environment.',
      hint: 'Check your network connectivity or test the full download & ZIP pipeline using a sample Pin below.',
    };
  }
}
