import type { DownloadTask, SegmentProgress } from '../shared/types';

export const DEFAULT_SEGMENTS = 4;
const MIN_BYTES_FOR_SEGMENTATION = 64 * 1024; // 64 KB threshold

/**
 * Pure Ghost-Downloader-3 segment byte-range planner.
 * Splits totalBytes into balanced inclusive [start, end] ranges.
 */
export function planByteSegments(totalBytes: number, segmentCount = DEFAULT_SEGMENTS): SegmentProgress[] {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return [];
  const count = totalBytes < MIN_BYTES_FOR_SEGMENTATION ? 1 : Math.min(Math.max(segmentCount, 1), 6);
  const chunkSize = Math.ceil(totalBytes / count);
  const segments: SegmentProgress[] = [];

  for (let i = 0; i < count; i++) {
    const start = i * chunkSize;
    if (start >= totalBytes) break;
    const end = Math.min(totalBytes - 1, (i + 1) * chunkSize - 1);
    segments.push({
      id: i,
      start,
      end,
      received: 0,
      done: false,
    });
  }
  return segments;
}

export function triggerBrowserBlobDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
}

export interface SegmentedDownloadCallbacks {
  onUpdate: (patch: Partial<DownloadTask>) => void;
}

/**
 * Executes a Ghost-Downloader-3 inspired multi-segment HTTP Range download
 * against our signed /api/stream endpoint, with automatic single-stream fallback,
 * AbortController cancellation/pause support, and live speed/ETA metering.
 */
export async function executeSegmentedDownload(
  proxyUrl: string,
  filename: string,
  signal: AbortSignal,
  callbacks: SegmentedDownloadCallbacks,
  preferredSegments = DEFAULT_SEGMENTS
): Promise<{ totalBytes: number }> {
  const startedAt = performance.now();

  // Probe byte 0-0 to discover total Content-Length & Range capability cleanly
  let totalBytes = 0;
  let supportsRanges = false;
  let contentType = 'application/octet-stream';

  try {
    const probe = await fetch(proxyUrl, {
      headers: { Range: 'bytes=0-0' },
      signal,
    });

    if (probe.status === 206) {
      supportsRanges = true;
      contentType = probe.headers.get('content-type') || contentType;
      const cr = probe.headers.get('content-range');
      const match = cr?.match(/\/(\d+)$/);
      if (match) {
        totalBytes = parseInt(match[1], 10);
      }
      // Drain single probe byte
      await probe.arrayBuffer();
    } else if (probe.ok) {
      // Server returned full body directly without range support
      contentType = probe.headers.get('content-type') || contentType;
      const cl = Number(probe.headers.get('content-length') || '0');
      const buf = new Uint8Array(await probe.arrayBuffer());
      const finalSize = buf.byteLength || cl;
      const elapsedSec = Math.max((performance.now() - startedAt) / 1000, 0.05);
      callbacks.onUpdate({
        status: 'completed',
        progress: 100,
        receivedBytes: finalSize,
        totalBytes: finalSize,
        speedBps: Math.round(finalSize / elapsedSec),
        etaSec: 0,
        segments: [{ id: 0, start: 0, end: Math.max(finalSize - 1, 0), received: finalSize, done: true }],
        completedAt: Date.now(),
      });
      triggerBrowserBlobDownload(new Blob([buf], { type: contentType }), filename);
      return { totalBytes: finalSize };
    } else {
      throw new Error(`Stream returned HTTP ${probe.status}`);
    }
  } catch (err) {
    if (signal.aborted) throw err;
    // Fallback to direct full stream if probe fails
    supportsRanges = false;
  }

  // Multi-segment parallel range fetch
  if (supportsRanges && totalBytes > 0) {
    const segments = planByteSegments(totalBytes, preferredSegments);
    const buffers = new Array<Uint8Array>(segments.length);

    callbacks.onUpdate({
      status: 'downloading',
      totalBytes,
      receivedBytes: 0,
      progress: 0,
      segments: segments.map((s) => ({ ...s })),
    });

    const emitMetrics = () => {
      const received = segments.reduce((sum, s) => sum + s.received, 0);
      const elapsedSec = Math.max((performance.now() - startedAt) / 1000, 0.05);
      const speedBps = Math.round(received / elapsedSec);
      const remaining = Math.max(totalBytes - received, 0);
      const etaSec = speedBps > 0 ? Math.ceil(remaining / speedBps) : null;
      const progress = Math.min(99, Math.round((received / totalBytes) * 100));
      callbacks.onUpdate({
        receivedBytes: received,
        totalBytes,
        speedBps,
        etaSec,
        progress,
        segments: segments.map((s) => ({ ...s })),
      });
    };

    await Promise.all(
      segments.map(async (seg, idx) => {
        const res = await fetch(proxyUrl, {
          headers: { Range: `bytes=${seg.start}-${seg.end}` },
          signal,
        });
        if (!res.ok && res.status !== 206) {
          throw new Error(`Segment ${idx + 1} failed with HTTP ${res.status}`);
        }

        const expectedLen = seg.end - seg.start + 1;
        if (!res.body) {
          const chunk = new Uint8Array(await res.arrayBuffer());
          buffers[idx] = chunk;
          seg.received = chunk.byteLength;
          seg.done = true;
          emitMetrics();
          return;
        }

        const reader = res.body.getReader();
        const combined = new Uint8Array(expectedLen);
        let offset = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            const fit = Math.min(value.byteLength, combined.byteLength - offset);
            if (fit > 0) {
              combined.set(value.subarray(0, fit), offset);
              offset += fit;
            }
            seg.received = offset;
            emitMetrics();
          }
        }

        buffers[idx] = offset === combined.byteLength ? combined : combined.subarray(0, offset);
        seg.done = true;
        emitMetrics();
      })
    );

    callbacks.onUpdate({ status: 'assembling', progress: 99 });
    const blobParts = buffers.map((chunk) => new Uint8Array(chunk));
    const finalBlob = new Blob(blobParts, { type: contentType });
    const elapsedSec = Math.max((performance.now() - startedAt) / 1000, 0.05);

    callbacks.onUpdate({
      status: 'completed',
      progress: 100,
      receivedBytes: finalBlob.size,
      totalBytes: finalBlob.size,
      speedBps: Math.round(finalBlob.size / elapsedSec),
      etaSec: 0,
      segments: segments.map((s) => ({ ...s, done: true })),
      completedAt: Date.now(),
    });

    triggerBrowserBlobDownload(finalBlob, filename);
    return { totalBytes: finalBlob.size };
  }

  // Fallback single-stream download
  const res = await fetch(proxyUrl, { signal });
  if (!res.ok) {
    throw new Error(`Download failed with HTTP ${res.status}`);
  }
  const declaredTotal = Number(res.headers.get('content-length') || '0');
  const mime = res.headers.get('content-type') || contentType;
  const chunks: Uint8Array[] = [];
  let received = 0;

  if (res.body) {
    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        const elapsedSec = Math.max((performance.now() - startedAt) / 1000, 0.05);
        const speedBps = Math.round(received / elapsedSec);
        const progress = declaredTotal > 0 ? Math.min(99, Math.round((received / declaredTotal) * 100)) : 50;
        callbacks.onUpdate({
          status: 'downloading',
          receivedBytes: received,
          totalBytes: declaredTotal || received,
          speedBps,
          progress,
          segments: [{ id: 0, start: 0, end: Math.max((declaredTotal || received) - 1, 0), received, done: false }],
        });
      }
    }
  } else {
    const buf = new Uint8Array(await res.arrayBuffer());
    chunks.push(buf);
    received = buf.byteLength;
  }

  const blob = new Blob(
    chunks.map((c) => new Uint8Array(c)),
    { type: mime }
  );
  const elapsedSec = Math.max((performance.now() - startedAt) / 1000, 0.05);
  callbacks.onUpdate({
    status: 'completed',
    progress: 100,
    receivedBytes: blob.size,
    totalBytes: blob.size,
    speedBps: Math.round(blob.size / elapsedSec),
    etaSec: 0,
    segments: [{ id: 0, start: 0, end: Math.max(blob.size - 1, 0), received: blob.size, done: true }],
    completedAt: Date.now(),
  });
  triggerBrowserBlobDownload(blob, filename);
  return { totalBytes: blob.size };
}
