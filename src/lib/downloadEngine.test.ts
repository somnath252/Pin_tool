import test from 'node:test';
import assert from 'node:assert/strict';
import { planByteSegments } from './downloadManager';
import { deduplicateZipFilenames } from './zipBuilder';

test('Ghost-Downloader-3 segment planner divides byte ranges seamlessly with no gaps or overlaps', () => {
  const total = 1_000_000;
  const segments = planByteSegments(total, 4);
  assert.equal(segments.length, 4);
  assert.equal(segments[0].start, 0);
  assert.equal(segments[segments.length - 1].end, total - 1);

  for (let i = 1; i < segments.length; i++) {
    assert.equal(segments[i].start, segments[i - 1].end + 1);
  }

  // Small files use single segment
  const small = planByteSegments(16_384, 4);
  assert.equal(small.length, 1);
  assert.equal(small[0].start, 0);
  assert.equal(small[0].end, 16_383);
});

test('ZIP filename deduplicator produces collision-free sanitized entry names', () => {
  const names = deduplicateZipFilenames([
    { baseName: 'Ceramic Bowl', ext: 'jpg' },
    { baseName: 'Ceramic Bowl', ext: 'jpg' },
    { baseName: 'Ceramic Bowl', ext: 'jpg' },
    { baseName: 'Studio Video', ext: 'mp4' },
  ]);

  assert.deepEqual(names, [
    'Ceramic_Bowl.jpg',
    'Ceramic_Bowl_2.jpg',
    'Ceramic_Bowl_3.jpg',
    'Studio_Video.mp4',
  ]);
});
