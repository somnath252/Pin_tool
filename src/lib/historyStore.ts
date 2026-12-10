import type { ExtractionHistoryEntry, ExtractSuccessResponse } from '../shared/types';

const HISTORY_STORAGE_KEY = 'pinglass_recent_extractions_v1';
const MAX_HISTORY_ITEMS = 8;

export function loadExtractionHistory(): ExtractionHistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

export function saveToExtractionHistory(result: ExtractSuccessResponse): ExtractionHistoryEntry[] {
  const entry: ExtractionHistoryEntry = {
    pin_id: result.pin_id,
    title: result.title,
    media_type: result.media_type,
    thumbnail_url: result.thumbnail_url,
    source_url: result.source_url,
    item_count: result.items.length,
    extracted_at: Date.now(),
  };

  const existing = loadExtractionHistory().filter((item) => item.pin_id !== entry.pin_id);
  const next = [entry, ...existing].slice(0, MAX_HISTORY_ITEMS);
  try {
    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function clearExtractionHistory(): void {
  try {
    window.localStorage.removeItem(HISTORY_STORAGE_KEY);
  } catch {
    // Ignore
  }
}
