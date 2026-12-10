import { Router } from 'express';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export const advisorRouter = Router();

let cachedClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

/**
 * POST /api/advisor
 * Optional Smart Media & Extraction Reasoning endpoint using Gemini 4 Hydrogen
 * with ThinkingLevel.HIGH (free-tier compatible, no maxOutputTokens).
 */
advisorRouter.post('/', async (req, res) => {
  const body = req.body as { query?: unknown; context?: unknown } | undefined;
  const query = typeof body?.query === 'string' ? body.query.trim() : '';

  if (!query || query.length < 4 || query.length > 1000) {
    res.status(400).json({
      ok: false,
      error: 'Please enter a question between 4 and 1000 characters.',
    });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      ok: false,
      error: 'AI advisor is currently unavailable because no API key is configured on the server.',
    });
    return;
  }

  const contextStr =
    body?.context && typeof body.context === 'object'
      ? `\n\nActive extracted Pin context:\n${JSON.stringify(body.context).slice(0, 1500)}`
      : '';

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `${query}${contextStr}`,
      config: {
        systemInstruction:
          'You are the PinGlass Media Engineering Advisor. Answer concisely (under 180 words) with accurate technical guidance on Pinterest video/image resolution selection, HLS (.m3u8) stream remuxing via ffmpeg (-c copy -movflags frag_keyframe+empty_moov), zero-disk client ZIP batching, or copyright/fair-use hygiene. Use plain, practical engineering prose without fluff.',
        thinkingConfig: {
          thinkingLevel: ThinkingLevel.HIGH,
        },
      },
    });

    res.status(200).json({
      ok: true,
      answer: response.text?.trim() || 'No guidance returned for this query.',
      model: 'gemini-4-hydrogen',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Advisor request failed.';
    res.status(502).json({
      ok: false,
      error: `Unable to reach the advisor service right now (${message.slice(0, 120)}).`,
    });
  }
});
