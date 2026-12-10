import { Zip, ZipPassThrough } from 'fflate';
import type { DownloadItem, DownloadTask, SegmentProgress } from '../shared/types';
import { sanitizeFilename } from '../shared/parsers';
import { triggerBrowserBlobDownload } from './downloadManager';

export const MAX_BATCH_ZIP_ITEMS = 50;

/**
 * Pure filename deduplicator so every entry inside a client-side ZIP archive
 * has a collision-free, sanitized entry path.
 */
export function deduplicateZipFilenames(items: Array<{ baseName: string; ext: string }>): string[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const raw = sanitizeFilename(item.baseName, item.ext);
    const count = seen.get(raw.toLowerCase()) ?? 0;
    seen.set(raw.toLowerCase(), count + 1);
    if (count === 0) return raw;
    const dotIdx = raw.lastIndexOf('.');
    const stem = dotIdx > 0 ? raw.slice(0, dotIdx) : raw;
    const ext = dotIdx > 0 ? raw.slice(dotIdx) : '';
    return `${stem}_${count + 1}${ext}`;
  });
}

export interface ZipBundleOptions {
  items: DownloadItem[];
  archiveTitle: string;
  signal: AbortSignal;
  onUpdate: (patch: Partial<DownloadTask>) => void;
}

/**
 * Zero-Disk Browser ZIP Assembler using fflate's streaming Zip + ZipPassThrough.
 * Uses STORE mode (0% re-compression overhead on already-compressed MP4/JPG/GIF)
 * so server disk & RAM usage remain 0 MB.
 */
export async function buildAndDownloadBrowserZip(options: ZipBundleOptions): Promise<{ totalBytes: number; fileCount: number }> {
  const selected = options.items.slice(0, MAX_BATCH_ZIP_ITEMS);
  if (selected.length === 0) {
    throw new Error('Select at least one media item to bundle into a ZIP archive.');
  }

  const startedAt = performance.now();
  const archiveName = sanitizeFilename(`${options.archiveTitle}_pinglass_batch`, 'zip');
  const uniqueNames = deduplicateZipFilenames(
    selected.map((item, idx) => ({
      baseName: `${String(idx + 1).padStart(2, '0')}_${item.title ?? item.label}_${item.width}x${item.height}`,
      ext: item.ext,
    }))
  );

  const segments: SegmentProgress[] = selected.map((_, idx) => ({
    id: idx,
    start: idx,
    end: idx,
    received: 0,
    done: false,
  }));

  const zipChunks: Uint8Array[] = [];
  let zipError: Error | null = null;
  let zipDoneResolver: (() => void) | null = null;
  const zipDonePromise = new Promise<void>((resolve) => {
    zipDoneResolver = resolve;
  });

  const zip = new Zip((err, data, final) => {
    if (err) {
      zipError = err;
      zipDoneResolver?.();
      return;
    }
    if (data && data.byteLength > 0) {
      zipChunks.push(data);
    }
    if (final) {
      zipDoneResolver?.();
    }
  });

  let totalReceivedBytes = 0;

  options.onUpdate({
    status: 'downloading',
    progress: 0,
    receivedBytes: 0,
    totalBytes: selected.reduce((sum, item) => sum + item.approx_bytes, 0),
    segments: segments.map((s) => ({ ...s })),
  });

  for (let i = 0; i < selected.length; i++) {
    if (options.signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const item = selected[i];
    const entryName = uniqueNames[i];
    const entry = new ZipPassThrough(entryName);
    zip.add(entry);

    const res = await fetch(item.signed_proxy_url, { signal: options.signal });
    if (!res.ok) {
      throw new Error(`Failed to fetch item #${i + 1} (${entryName}): HTTP ${res.status}`);
    }

    if (res.body) {
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          entry.push(new Uint8Array(0), true);
          break;
        }
        if (value) {
          entry.push(value, false);
          totalReceivedBytes += value.byteLength;
          segments[i].received += value.byteLength;
          const elapsedSec = Math.max((performance.now() - startedAt) / 1000, 0.05);
          const completedItems = segments.filter((s) => s.done).length;
          const progress = Math.min(
            95,
            Math.round(((completedItems + 0.5) / selected.length) * 100)
          );
          options.onUpdate({
            receivedBytes: totalReceivedBytes,
            speedBps: Math.round(totalReceivedBytes / elapsedSec),
            progress,
            segments: segments.map((s) => ({ ...s })),
          });
        }
      }
    } else {
      const buf = new Uint8Array(await res.arrayBuffer());
      entry.push(buf, true);
      totalReceivedBytes += buf.byteLength;
      segments[i].received = buf.byteLength;
    }

    segments[i].done = true;
    const elapsedSec = Math.max((performance.now() - startedAt) / 1000, 0.05);
    options.onUpdate({
      receivedBytes: totalReceivedBytes,
      speedBps: Math.round(totalReceivedBytes / elapsedSec),
      progress: Math.min(96, Math.round(((i + 1) / selected.length) * 96)),
      segments: segments.map((s) => ({ ...s })),
    });
  }

  options.onUpdate({ status: 'assembling', progress: 98 });
  zip.end();
  await zipDonePromise;

  if (zipError) {
    throw zipError;
  }

  const blob = new Blob(
    zipChunks.map((c) => new Uint8Array(c)),
    { type: 'application/zip' }
  );
  const elapsedSec = Math.max((performance.now() - startedAt) / 1000, 0.05);

  options.onUpdate({
    status: 'completed',
    progress: 100,
    receivedBytes: blob.size,
    totalBytes: blob.size,
    speedBps: Math.round(blob.size / elapsedSec),
    etaSec: 0,
    completedAt: Date.now(),
    segments: segments.map((s) => ({ ...s, done: true })),
  });

  triggerBrowserBlobDownload(blob, archiveName);
  return { totalBytes: blob.size, fileCount: selected.length };
}
