import type {
  AdvisorResponse,
  DmcaNoticePayload,
  DmcaNoticeResponse,
  ExtractResponse,
} from '../shared/types';

export async function extractPinMedia(
  url: string,
  options: { bypassCache?: boolean; turnstileToken?: string } = {}
): Promise<ExtractResponse> {
  const res = await fetch('/api/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url,
      bypassCache: Boolean(options.bypassCache),
      turnstileToken: options.turnstileToken,
    }),
  });

  const data = (await res.json()) as ExtractResponse;
  return data;
}

export async function submitDmcaNotice(payload: DmcaNoticePayload): Promise<DmcaNoticeResponse> {
  const res = await fetch('/api/dmca', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as DmcaNoticeResponse;
}

export async function askMediaAdvisor(
  query: string,
  context?: Record<string, unknown>
): Promise<AdvisorResponse> {
  const res = await fetch('/api/advisor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, context }),
  });
  return (await res.json()) as AdvisorResponse;
}
