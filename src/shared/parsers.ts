import type { DownloadItem, MediaType } from './types';
import { validateAllowlistedUrl } from './urlNormalizer';

export interface ParsedPinMedia {
  pinId: string;
  mediaType: MediaType;
  title: string;
  creator: string;
  boardName: string;
  thumbnailUrl: string;
  hlsOnly: boolean;
  hlsUrl?: string;
  items: Omit<DownloadItem, 'signed_proxy_url'>[];
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function formatDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function sanitizeFilename(rawName: string, ext: string): string {
  const cleanBase = rawName
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 64);
  const safeBase = cleanBase || 'pinglass_media';
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
  return `${safeBase}.${safeExt}`;
}

export function buildFfmpegHlsCommand(m3u8Url: string, outputName = 'output.mp4'): string {
  const safeOut = outputName.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `ffmpeg -i "${m3u8Url}" -c copy -movflags frag_keyframe+empty_moov -f mp4 ${safeOut}`;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&#x27;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x2F;/gi, '/')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function isTrackingBeaconUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  const path = url.pathname.toLowerCase();
  if (host.includes('map-fastly') || host.includes('dualstack')) return true;
  if (path.includes('/_/_/') || path.endsWith('/r20.gif') || path.includes('/pixel')) return true;
  return false;
}

function safeCdnUrl(url: unknown): string | null {
  if (typeof url !== 'string' || !url.startsWith('https://')) return null;
  const check = validateAllowlistedUrl(url);
  if (!check.ok) return null;
  if (isTrackingBeaconUrl(check.parsed)) return null;
  return check.parsed.toString();
}

function inferExtFromUrl(url: string, fallback: DownloadItem['ext']): DownloadItem['ext'] {
  const lower = url.toLowerCase().split('?')[0];
  if (lower.endsWith('.mp4')) return 'mp4';
  if (lower.endsWith('.m3u8')) return 'm3u8';
  if (lower.endsWith('.gif')) return 'gif';
  if (lower.endsWith('.png')) return 'png';
  if (lower.endsWith('.webp')) return 'webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'jpg';
  return fallback;
}

function estimateBytes(type: 'video' | 'image' | 'gif', width: number, height: number, durationSec?: number): number {
  const pixels = Math.max(width * height, 480 * 640);
  if (type === 'video') {
    const dur = Math.max(durationSec ?? 15, 5);
    const bitrateFactor = width >= 1080 ? 380_000 : width >= 720 ? 190_000 : 110_000;
    return Math.round(dur * bitrateFactor);
  }
  if (type === 'gif') {
    return Math.round(pixels * 3.2);
  }
  return Math.round(pixels * 0.45);
}

/**
 * Given any valid i.pinimg.com/<size>/<hash>.<ext> URL (e.g. 236x or 736x from Relay / OG / oEmbed),
 * derives a clean multi-resolution rendition ladder preserving the detected aspect ratio.
 */
export function buildImageRenditionsFromSeed(
  seedUrl: string,
  widthHint?: number,
  heightHint?: number
): Omit<DownloadItem, 'index' | 'signed_proxy_url'>[] {
  const validSeed = safeCdnUrl(seedUrl);
  if (!validSeed) return [];

  const ratio =
    widthHint && heightHint && widthHint > 0 && heightHint > 0
      ? heightHint / widthHint
      : 1.33;

  const pinimgMatch = validSeed.match(
    /^(https:\/\/i\.pinimg\.com\/)(?:originals|\d+x)(\/[a-z0-9]{2}\/[a-z0-9]{2}\/[a-z0-9]{2}\/[^?#]+)$/i
  );

  const ext = inferExtFromUrl(validSeed, 'jpg');
  const isGif = ext === 'gif';
  const type = isGif ? 'gif' : 'image';

  if (!pinimgMatch) {
    const w = widthHint && widthHint > 0 ? Math.round(widthHint) : 1080;
    const h = heightHint && heightHint > 0 ? Math.round(heightHint) : Math.round(w * ratio);
    return [
      {
        type,
        label: isGif ? 'Original Animated GIF' : `Original Resolution ${ext.toUpperCase()}`,
        width: w,
        height: h,
        ext,
        approx_bytes: estimateBytes(type, w, h),
        direct_url: validSeed,
      },
    ];
  }

  const [, hostPrefix, assetPath] = pinimgMatch;
  const origWidth =
    validSeed.includes('/originals/') && widthHint && widthHint > 0
      ? Math.round(widthHint)
      : Math.max(Math.round(widthHint ?? 0), 1440);

  const specs: Array<{ folder: string; label: string; width: number }> = [
    { folder: 'originals', label: 'Original Resolution', width: origWidth },
    { folder: '1200x', label: '1200w High Definition', width: 1200 },
    { folder: '736x', label: '736w Standard', width: 736 },
    { folder: '474x', label: '474w Compact', width: 474 },
  ];

  return specs.map((spec) => {
    const height = Math.max(1, Math.round(spec.width * ratio));
    const url = `${hostPrefix}${spec.folder}${assetPath}`;
    return {
      type,
      label: isGif ? `${spec.label} Animated GIF` : `${spec.label} ${ext.toUpperCase()}`,
      width: spec.width,
      height,
      ext,
      approx_bytes: estimateBytes(type, spec.width, height),
      direct_url: url,
    };
  });
}

/**
 * Recursively finds objects matching a Pin payload inside __PWS_DATA__, __PWS_INITIAL_PROPS__, or Relay blobs.
 */
function extractPinObjectFromTree(node: unknown, pinId: string, depth = 0): Record<string, unknown> | null {
  if (!node || typeof node !== 'object' || depth > 16) return null;
  const obj = node as Record<string, unknown>;

  const hasMediaShape = Boolean(
    obj.images ||
      obj.videos ||
      obj.story_pin_data ||
      obj.storyPinData ||
      obj.image_large_url ||
      obj.images_orig ||
      obj.images_1200x ||
      obj.images_736x ||
      obj.images_564x ||
      obj.images_474x ||
      obj.images_236x ||
      obj.imageSpec_orig ||
      obj.imageSpec_1200x ||
      obj.imageSpec_736x ||
      obj.imageSpec_474x ||
      obj.imageSpec_236x
  );

  if ((String(obj.id ?? '') === pinId || String(obj.entityId ?? '') === pinId) && hasMediaShape) {
    return obj;
  }

  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      const found = extractPinObjectFromTree(val, pinId, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Extracts structured video, image, and GIF candidates from a Pinterest Pin JSON object
 * (shared across Layer 1 __PWS_DATA__ / Relay GraphQL blocks and Layer 2 PinResource API).
 */
export function parsePinJsonObject(pin: Record<string, unknown>, fallbackPinId: string): ParsedPinMedia | null {
  const pinId = String(pin.id ?? pin.entityId ?? fallbackPinId);
  const rawTitle = String(
    pin.title ||
      pin.grid_title ||
      pin.gridTitle ||
      pin.seo_title ||
      pin.seoTitle ||
      pin.description ||
      pin.closeupUnifiedDescription ||
      ''
  );
  const title =
    decodeHtmlEntities(rawTitle)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140) || `Pinterest Pin ${pinId}`;

  const pinner = (pin.pinner ??
    pin.native_creator ??
    pin.nativeCreator ??
    pin.originPinner ??
    pin.creator) as Record<string, unknown> | undefined;
  const rawUsername = String(
    pinner?.username ?? pinner?.full_name ?? pinner?.fullName ?? 'pinterest_creator'
  ).trim();
  const creator = rawUsername.startsWith('@') ? rawUsername : `@${rawUsername}`;

  const board = pin.board as Record<string, unknown> | undefined;
  const boardName = String(board?.name ?? 'Public Pin').trim();

  const items: Omit<DownloadItem, 'signed_proxy_url'>[] = [];
  const seenUrls = new Set<string>();
  let hlsUrl: string | undefined;

  const pushUnique = (item: Omit<DownloadItem, 'index' | 'signed_proxy_url'>) => {
    if (seenUrls.has(item.direct_url)) return;
    seenUrls.add(item.direct_url);
    items.push({ ...item, index: items.length });
  };

  // 1. Extract video renditions from pin.videos.{video_list|videoList} or story_pin_data / storyPinData
  const videoLists: Record<string, unknown>[] = [];
  const videos = pin.videos as Record<string, unknown> | undefined;
  const directVideoList = (videos?.video_list ?? videos?.videoList) as Record<string, unknown> | undefined;
  if (directVideoList && typeof directVideoList === 'object') {
    videoLists.push(directVideoList);
  }

  const storyPinData = (pin.story_pin_data ?? pin.storyPinData) as Record<string, unknown> | undefined;
  if (Array.isArray(storyPinData?.pages)) {
    for (const page of storyPinData.pages) {
      const blocks = (page as Record<string, unknown>)?.blocks;
      if (Array.isArray(blocks)) {
        for (const block of blocks) {
          const v = (block as Record<string, unknown>)?.video as Record<string, unknown> | undefined;
          const vList = (v?.video_list ?? v?.videoList) as Record<string, unknown> | undefined;
          if (vList && typeof vList === 'object') {
            videoLists.push(vList);
          }
        }
      }
    }
  }

  const progressiveVideos: Omit<DownloadItem, 'index' | 'signed_proxy_url'>[] = [];

  for (const list of videoLists) {
    for (const [key, entry] of Object.entries(list)) {
      if (!entry || typeof entry !== 'object') continue;
      const v = entry as Record<string, unknown>;
      const url = safeCdnUrl(v.url);
      if (!url) continue;
      const width = Number(v.width) || 720;
      const height = Number(v.height) || 1280;
      const durationMs = Number(v.duration) || 0;
      const durationSec = durationMs > 1000 ? Math.round(durationMs / 1000) : Math.round(durationMs);
      const ext = inferExtFromUrl(url, key.includes('HLS') ? 'm3u8' : 'mp4');

      if (ext === 'm3u8' || key.toUpperCase().includes('HLS')) {
        if (!hlsUrl) hlsUrl = url;
        continue;
      }

      const resolutionTag = width >= 1080 ? '1080p Full HD' : width >= 720 ? '720p Standard' : `${width}p Compact`;
      progressiveVideos.push({
        type: 'video',
        label: `${resolutionTag} MP4 (Direct)`,
        width,
        height,
        ext: 'mp4',
        approx_bytes: estimateBytes('video', width, height, durationSec),
        direct_url: url,
        duration_sec: durationSec || undefined,
      });
    }
  }

  progressiveVideos.sort((a, b) => b.width * b.height - a.width * a.height);
  for (const v of progressiveVideos) {
    pushUnique(v);
  }

  const hlsOnly = progressiveVideos.length === 0 && Boolean(hlsUrl);
  if (hlsUrl && hlsOnly) {
    pushUnique({
      type: 'video',
      label: 'HLS Adaptive Stream (.m3u8)',
      width: 1080,
      height: 1920,
      ext: 'm3u8',
      approx_bytes: estimateBytes('video', 1080, 1920, 20),
      direct_url: hlsUrl,
      is_hls: true,
    });
  }

  // 2. Extract image & GIF renditions from REST `pin.images` OR Relay flat keys (`images_orig`, `imageSpec_736x`, etc.)
  const images = pin.images as Record<string, Record<string, unknown>> | undefined;
  let thumbnailUrl = '';

  const imageOrder: Array<{ key: string; relayKeys: string[]; label: string; defaultW: number }> = [
    { key: 'orig', relayKeys: ['images_orig', 'imageSpec_orig'], label: 'Original Resolution', defaultW: 1080 },
    { key: '1200x', relayKeys: ['images_1200x', 'imageSpec_1200x'], label: '1200w High Definition', defaultW: 1200 },
    { key: '736x', relayKeys: ['images_736x', 'imageSpec_736x'], label: '736w Standard', defaultW: 736 },
    { key: '474x', relayKeys: ['images_474x', 'imageSpec_474x'], label: '474w Compact', defaultW: 474 },
  ];

  let foundDirectImageCount = 0;

  for (const spec of imageOrder) {
    let img = images?.[spec.key];
    if (!img) {
      for (const rk of spec.relayKeys) {
        const candidate = pin[rk];
        if (candidate && typeof candidate === 'object') {
          img = candidate as Record<string, unknown>;
          break;
        }
      }
    }
    if (!img) continue;
    const url = safeCdnUrl(img.url);
    if (!url) continue;

    foundDirectImageCount++;
    const width = Number(img.width) || spec.defaultW;
    const height = Number(img.height) || Math.round(width * 1.33);
    const ext = inferExtFromUrl(url, 'jpg');
    const isGif = ext === 'gif';

    if (!thumbnailUrl && (spec.key === '736x' || spec.key === 'orig')) {
      thumbnailUrl = url;
    }

    pushUnique({
      type: isGif ? 'gif' : 'image',
      label: isGif
        ? `${spec.label} Animated GIF`
        : `${spec.label} ${ext.toUpperCase()}`,
      width,
      height,
      ext,
      approx_bytes: estimateBytes(isGif ? 'gif' : 'image', width, height),
      direct_url: url,
    });
  }

  // 2B. Modern 2026 Relay responses often only inline `images_236x` or `imageSpec_236x` or `image_large_url`.
  // Derive full originals/1200x/736x/474x rendition ladder from that seed while keeping exact aspect ratio.
  if (foundDirectImageCount === 0) {
    const seedObj = (pin.images_564x ??
      pin.imageSpec_564x ??
      pin.images_236x ??
      pin.imageSpec_236x ??
      images?.['564x'] ??
      images?.['236x']) as Record<string, unknown> | undefined;

    const seedUrl = safeCdnUrl(seedObj?.url ?? pin.image_large_url);
    if (seedUrl) {
      const seedW = Number(seedObj?.width) || undefined;
      const seedH = Number(seedObj?.height) || undefined;
      const expanded = buildImageRenditionsFromSeed(seedUrl, seedW, seedH);
      for (const item of expanded) {
        pushUnique(item);
      }
      const pref736 = expanded.find((i) => i.direct_url.includes('/736x/'));
      thumbnailUrl = pref736?.direct_url ?? expanded[0]?.direct_url ?? seedUrl;
    }
  }

  if (items.length === 0) return null;

  const hasVideo = items.some((item) => item.type === 'video');
  const hasGif = items.some((item) => item.type === 'gif');
  const mediaType: MediaType = hasVideo ? 'video' : hasGif ? 'gif' : 'image';

  if (!thumbnailUrl) {
    const prefImage =
      items.find((i) => (i.type === 'image' || i.type === 'gif') && i.direct_url.includes('/736x/')) ??
      items.find((i) => i.type === 'image' || i.type === 'gif');
    thumbnailUrl = prefImage?.direct_url ?? '';
  }

  return {
    pinId,
    mediaType,
    title,
    creator,
    boardName,
    thumbnailUrl,
    hlsOnly,
    hlsUrl,
    items,
  };
}

/**
 * Parses Pinterest 2026 Relay completed-request script payload:
 * `window.__PWS_RELAY_REGISTER_COMPLETED_REQUEST__("...", { ... });`
 */
function parseRelayCompletedScript(scriptContent: string): unknown | null {
  const trimmed = scriptContent.trim();
  if (!trimmed) return null;

  // Raw JSON block
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return null;
    }
  }

  // JS call wrapper: window.__PWS_RELAY_REGISTER_COMPLETED_REQUEST__("<encoded-key>", <json-payload>)
  const argSepIdx = trimmed.indexOf('",');
  if (argSepIdx === -1) return null;

  const jsonStart = trimmed.indexOf('{', argSepIdx + 2);
  const jsonEnd = trimmed.lastIndexOf('}');
  if (jsonStart === -1 || jsonEnd <= jsonStart) return null;

  try {
    return JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1));
  } catch {
    return null;
  }
}

/**
 * Extracts `<meta>` attribute content regardless of attribute order
 * (Pinterest 2026 emits `content="..."` BEFORE `property="og:image"`).
 */
function extractMetaTagMap(html: string): Map<string, string> {
  const map = new Map<string, string>();
  const metaTagRegex = /<meta\s+([^>]+)>/gi;
  let tagMatch: RegExpExecArray | null;

  while ((tagMatch = metaTagRegex.exec(html)) !== null) {
    const attrs = tagMatch[1];
    const propMatch = attrs.match(/(?:property|name)=["']([^"']+)["']/i);
    const contentMatch = attrs.match(/content=["']([^"']*)["']/i);
    if (propMatch?.[1] && contentMatch?.[1] !== undefined) {
      const key = propMatch[1].toLowerCase().trim();
      if (!map.has(key)) {
        map.set(key, decodeHtmlEntities(contentMatch[1].trim()));
      }
    }
  }
  return map;
}

/**
 * Layer 1 Fast HTML Parser (<400ms path):
 * Parses embedded __PWS_DATA__, __PWS_INITIAL_PROPS__, data-relay-response,
 * data-relay-completed-request, JSON-LD, and attribute-order-agnostic OpenGraph blocks.
 */
export function parseLayer1Html(html: string, pinId: string): ParsedPinMedia | null {
  // 1A: __PWS_DATA__ and __PWS_INITIAL_PROPS__ JSON script blocks
  const jsonScriptIds = ['__PWS_DATA__', '__PWS_INITIAL_PROPS__'];
  for (const scriptId of jsonScriptIds) {
    const match = html.match(
      new RegExp(`<script[^>]*id=["']${scriptId}["'][^>]*>([\\s\\S]*?)<\\/script>`, 'i')
    );
    if (match?.[1]) {
      try {
        const parsed = JSON.parse(match[1]);
        const pinObj = extractPinObjectFromTree(parsed, pinId);
        if (pinObj) {
          const res = parsePinJsonObject(pinObj, pinId);
          if (res) return res;
        }
      } catch {
        // Fall through to relay / JSON-LD blocks
      }
    }
  }

  // 1B: data-relay-response="true" AND data-relay-completed-request="true" script blocks
  const relayRegex =
    /<script[^>]*data-relay-(?:response|completed-request)=["']true["'][^>]*>([\s\S]*?)<\/script>/gi;
  let relayMatch: RegExpExecArray | null;
  while ((relayMatch = relayRegex.exec(html)) !== null) {
    const parsed = parseRelayCompletedScript(relayMatch[1]);
    if (!parsed) continue;
    const pinObj = extractPinObjectFromTree(parsed, pinId);
    if (pinObj) {
      const res = parsePinJsonObject(pinObj, pinId);
      if (res) return res;
    }
  }

  // 1C: JSON-LD (application/ld+json)
  const ldRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let ldMatch: RegExpExecArray | null;
  while ((ldMatch = ldRegex.exec(html)) !== null) {
    try {
      const ld = JSON.parse(ldMatch[1]) as Record<string, unknown>;
      const items: Omit<DownloadItem, 'signed_proxy_url'>[] = [];
      const contentUrl = safeCdnUrl(ld.contentUrl);
      const imageUrl = safeCdnUrl(
        typeof ld.image === 'string' ? ld.image : (ld.image as Record<string, unknown>)?.url
      );
      const thumbUrl = safeCdnUrl(ld.thumbnailUrl) ?? imageUrl ?? '';
      const title = decodeHtmlEntities(String(ld.name || ld.headline || `Pinterest Pin ${pinId}`))
        .trim()
        .slice(0, 140);

      if (contentUrl) {
        const ext = inferExtFromUrl(contentUrl, 'mp4');
        items.push({
          index: items.length,
          type: ext === 'mp4' || ext === 'm3u8' ? 'video' : ext === 'gif' ? 'gif' : 'image',
          label: ext === 'mp4' ? 'Original MP4 Video (Direct)' : `Original ${ext.toUpperCase()}`,
          width: Number(ld.width) || 720,
          height: Number(ld.height) || 1280,
          ext,
          approx_bytes: estimateBytes(ext === 'mp4' ? 'video' : 'image', 720, 1280),
          direct_url: contentUrl,
          is_hls: ext === 'm3u8',
        });
      }
      if (imageUrl && imageUrl !== contentUrl) {
        const expanded = buildImageRenditionsFromSeed(imageUrl, Number(ld.width) || undefined, Number(ld.height) || undefined);
        for (const imgItem of expanded) {
          items.push({ ...imgItem, index: items.length });
        }
      }

      if (items.length > 0) {
        const hasVideo = items.some((i) => i.type === 'video');
        const hasGif = items.some((i) => i.type === 'gif');
        const hlsOnly = items.length === 1 && Boolean(items[0].is_hls);
        return {
          pinId,
          mediaType: hasVideo ? 'video' : hasGif ? 'gif' : 'image',
          title,
          creator: '@pinterest_creator',
          boardName: 'Public Pin',
          thumbnailUrl: thumbUrl,
          hlsOnly,
          hlsUrl: hlsOnly ? items[0].direct_url : undefined,
          items,
        };
      }
    } catch {
      // Continue
    }
  }

  // 1D: Attribute-order-agnostic OpenGraph meta tag fallback
  const metaMap = extractMetaTagMap(html);
  const ogVideo = safeCdnUrl(metaMap.get('og:video:secure_url') ?? metaMap.get('og:video'));
  const ogImage = safeCdnUrl(metaMap.get('og:image'));
  const ogTitle = metaMap.get('og:title') || `Pinterest Pin ${pinId}`;
  const ogWidth = Number(metaMap.get('og:image:width')) || undefined;
  const ogHeight = Number(metaMap.get('og:image:height')) || undefined;

  const ogItems: Omit<DownloadItem, 'signed_proxy_url'>[] = [];
  if (ogVideo) {
    const ext = inferExtFromUrl(ogVideo, 'mp4');
    ogItems.push({
      index: ogItems.length,
      type: 'video',
      label: ext === 'm3u8' ? 'HLS Adaptive Stream (.m3u8)' : 'Direct MP4 Video',
      width: 720,
      height: 1280,
      ext,
      approx_bytes: estimateBytes('video', 720, 1280),
      direct_url: ogVideo,
      is_hls: ext === 'm3u8',
    });
  }
  if (ogImage) {
    const expanded = buildImageRenditionsFromSeed(ogImage, ogWidth, ogHeight);
    for (const imgItem of expanded) {
      ogItems.push({ ...imgItem, index: ogItems.length });
    }
  }

  if (ogItems.length === 0) return null;

  return {
    pinId,
    mediaType: ogVideo ? 'video' : ogItems[0].type,
    title: ogTitle.trim().slice(0, 140),
    creator: '@pinterest_creator',
    boardName: 'Public Pin',
    thumbnailUrl: ogImage ?? ogItems[0].direct_url,
    hlsOnly: Boolean(ogVideo && inferExtFromUrl(ogVideo, 'mp4') === 'm3u8'),
    hlsUrl: ogVideo && inferExtFromUrl(ogVideo, 'mp4') === 'm3u8' ? ogVideo : undefined,
    items: ogItems,
  };
}

/**
 * Layer 2A Resource API Parser (/resource/PinResource/get/)
 */
export function parseLayer2PinResource(payload: unknown, pinId: string): ParsedPinMedia | null {
  if (!payload || typeof payload !== 'object') return null;
  const root = payload as Record<string, unknown>;
  const resourceResponse = root.resource_response as Record<string, unknown> | undefined;
  const data = (resourceResponse?.data ?? root.data ?? root) as Record<string, unknown> | undefined;
  if (!data || typeof data !== 'object') return null;
  return parsePinJsonObject(data, pinId);
}

/**
 * Layer 2B oEmbed API Parser (https://www.pinterest.com/oembed.json?url=...)
 * Reliable cookie-free fallback that supplies author, title, and aspect-accurate thumbnail seed.
 */
export function parseOembedPin(payload: unknown, pinId: string): ParsedPinMedia | null {
  if (!payload || typeof payload !== 'object') return null;
  const data = payload as Record<string, unknown>;
  const thumbUrl = safeCdnUrl(data.thumbnail_url);
  if (!thumbUrl) return null;

  const rawTitle = String(data.title || '').trim();
  const title = decodeHtmlEntities(rawTitle).slice(0, 140) || `Pinterest Pin ${pinId}`;

  let creator = '@pinterest_creator';
  const authorUrl = typeof data.author_url === 'string' ? data.author_url : '';
  const handleMatch = authorUrl.match(/pinterest\.[a-z.]+\/([a-zA-Z0-9._-]+)/i);
  if (handleMatch?.[1]) {
    creator = `@${handleMatch[1]}`;
  } else if (typeof data.author_name === 'string' && data.author_name.trim()) {
    creator = `@${data.author_name.trim().replace(/\s+/g, '_')}`;
  }

  const thumbW = Number(data.thumbnail_width) || undefined;
  const thumbH = Number(data.thumbnail_height) || undefined;
  const expanded = buildImageRenditionsFromSeed(thumbUrl, thumbW, thumbH);
  if (expanded.length === 0) return null;

  const items: Omit<DownloadItem, 'signed_proxy_url'>[] = expanded.map((item, idx) => ({
    ...item,
    index: idx,
  }));
  const pref736 = items.find((i) => i.direct_url.includes('/736x/'));

  return {
    pinId,
    mediaType: items[0].type,
    title,
    creator,
    boardName: 'Public Pin',
    thumbnailUrl: pref736?.direct_url ?? items[0].direct_url,
    hlsOnly: false,
    items,
  };
}

/**
 * Layer 2 Board Feed Parser (/resource/BoardFeedResource/get/)
 * Caps output to maxPins (default 50, hard max 100) for zero-disk browser ZIP safety.
 */
export function parseLayer2BoardResource(
  payload: unknown,
  username: string,
  boardSlug: string,
  maxPins = 50
): ParsedPinMedia | null {
  if (!payload || typeof payload !== 'object') return null;
  const root = payload as Record<string, unknown>;
  const resourceResponse = root.resource_response as Record<string, unknown> | undefined;
  const rawList = resourceResponse?.data ?? root.data;
  if (!Array.isArray(rawList) || rawList.length === 0) return null;

  const clampedLimit = Math.min(Math.max(maxPins, 1), 100);
  const boardItems: Omit<DownloadItem, 'signed_proxy_url'>[] = [];
  let boardTitle = boardSlug.replace(/[-_]+/g, ' ');
  let boardThumb = '';

  for (const entry of rawList.slice(0, clampedLimit)) {
    if (!entry || typeof entry !== 'object') continue;
    const parsed = parsePinJsonObject(
      entry as Record<string, unknown>,
      String((entry as Record<string, unknown>).id ?? boardItems.length)
    );
    if (!parsed || parsed.items.length === 0) continue;

    if (parsed.boardName && parsed.boardName !== 'Public Pin') {
      boardTitle = parsed.boardName;
    }
    if (!boardThumb && parsed.thumbnailUrl) {
      boardThumb = parsed.thumbnailUrl;
    }

    const best = parsed.items[0];
    boardItems.push({
      ...best,
      index: boardItems.length,
      pin_id: parsed.pinId,
      title: parsed.title,
      creator: parsed.creator,
      thumbnail_url: parsed.thumbnailUrl,
    });
  }

  if (boardItems.length === 0) return null;

  return {
    pinId: `${username}/${boardSlug}`,
    mediaType: 'board',
    title: boardTitle.replace(/\b\w/g, (c) => c.toUpperCase()),
    creator: username.startsWith('@') ? username : `@${username}`,
    boardName: `${boardItems.length} public pins`,
    thumbnailUrl: boardThumb,
    hlsOnly: false,
    items: boardItems,
  };
}
