/**
 * Strict domain contracts for PinGlass extraction, streaming, queue management,
 * and legal compliance — structured after Cobalt's service response contract
 * and Ghost-Downloader-3's segmented task architecture.
 */

export type MediaType = 'video' | 'image' | 'gif' | 'board';

export type ExtractionSourceLayer =
  | 'layer1_html'
  | 'layer2_resource_api'
  | 'layer2_oembed'
  | 'showcase_fixture';

export type ExtractorErrorCode =
  | 'error.extract.empty_input'
  | 'error.extract.invalid_url'
  | 'error.security.ssrf_blocked'
  | 'error.security.turnstile_failed'
  | 'error.upstream.not_found'
  | 'error.upstream.private_pin'
  | 'error.upstream.rate_limited'
  | 'error.upstream.parse_failed'
  | 'error.upstream.network'
  | 'error.stream.invalid_signature'
  | 'error.stream.expired';

export interface DownloadItem {
  index: number;
  type: 'video' | 'image' | 'gif';
  label: string;
  width: number;
  height: number;
  ext: 'mp4' | 'jpg' | 'png' | 'webp' | 'gif' | 'm3u8';
  approx_bytes: number;
  direct_url: string;
  signed_proxy_url: string;
  is_hls?: boolean;
  duration_sec?: number;
  /** Present for multi-pin board items */
  pin_id?: string;
  title?: string;
  creator?: string;
  thumbnail_url?: string;
}

export interface ExtractSuccessResponse {
  ok: true;
  pin_id: string;
  media_type: MediaType;
  title: string;
  creator: string;
  board_name: string;
  thumbnail_url: string;
  source_url: string;
  source_layer: ExtractionSourceLayer;
  cached: boolean;
  cache_ttl_sec: number;
  hls_only: boolean;
  hls_ffmpeg_command?: string;
  items: DownloadItem[];
}

export interface ExtractErrorResponse {
  ok: false;
  code: ExtractorErrorCode;
  message: string;
  hint?: string;
}

export type ExtractResponse = ExtractSuccessResponse | ExtractErrorResponse;

export interface NormalizedTarget {
  kind: 'pin' | 'shortlink' | 'board';
  normalizedUrl: string;
  pinId?: string;
  shortCode?: string;
  username?: string;
  boardSlug?: string;
}

export type NormalizeResult =
  | { ok: true; target: NormalizedTarget }
  | { ok: false; code: ExtractorErrorCode; message: string; hint?: string };

export interface SegmentProgress {
  id: number;
  start: number;
  end: number;
  received: number;
  done: boolean;
}

export type DownloadTaskStatus =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'assembling'
  | 'completed'
  | 'error'
  | 'cancelled';

export interface DownloadTask {
  id: string;
  filename: string;
  label: string;
  ext: string;
  kind: 'single' | 'zip';
  proxyUrl?: string;
  itemCount?: number;
  status: DownloadTaskStatus;
  progress: number; // 0 to 100
  receivedBytes: number;
  totalBytes: number;
  speedBps: number;
  etaSec: number | null;
  segments: SegmentProgress[];
  retryCount: number;
  createdAt: number;
  completedAt?: number;
  errorMessage?: string;
}

export interface ExtractionHistoryEntry {
  pin_id: string;
  title: string;
  media_type: MediaType;
  thumbnail_url: string;
  source_url: string;
  item_count: number;
  extracted_at: number;
}

export interface DmcaNoticePayload {
  reporterName: string;
  reporterEmail: string;
  targetUrl: string;
  description: string;
  goodFaithConfirmed: boolean;
}

export interface DmcaNoticeResponse {
  ok: boolean;
  referenceId?: string;
  receivedAt?: string;
  message: string;
}

export interface AdvisorResponse {
  ok: boolean;
  answer?: string;
  model?: string;
  error?: string;
}
