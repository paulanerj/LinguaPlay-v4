/**
 * PURPOSE: Phase 63 — Hardened Serverless Gemini Content Generator (`POST /api/content-generate`).
 * WHY THIS EXISTS: Generates structured, PG-13 Mandarin study stories, two-person dialogues,
 *                  micro-news briefs, and rhythmic vocabulary songs tuned to the learner's
 *                  weak target words and HSK band via server-side Gemini (`gemini-helium`),
 *                  enforcing strict payload validation (<= 16 KB), 20s timeout, zero stack-trace
 *                  leakage, and graceful `{ available: false, reason: 'no_api_key' }` degradation.
 */

import { GoogleGenAI } from '@google/genai';
import type { GeneratedContentDraft, GeneratedLine } from '../js/engine/contentTestGate.ts';
import {
  CONTENT_FORMAT_LABELS,
  CONTENT_SETTING_LABELS,
  getTargetLineRange,
  sanitizeTargetWords,
  type ContentBrief,
  type ContentFormat,
  type ContentLength,
  type ContentSetting,
  type HskLevelNumber
} from '../js/engine/parametricBriefEngine.ts';
import type { VercelLikeRequest, VercelLikeResponse } from './youtube-inspect.ts';

const MAX_BODY_BYTES = 16 * 1024; // 16 KB strict payload cap
const UPSTREAM_TIMEOUT_MS = 20_000; // 20s hard timeout
const GEMINI_MODEL = 'gemini-helium';

const VALID_FORMATS = new Set<ContentFormat>(['story', 'dialogue', 'song', 'micro_news']);
const VALID_LENGTHS = new Set<ContentLength>(['short', 'medium', 'long']);
const VALID_SETTINGS = new Set<ContentSetting>([
  'daily-life',
  'cafe',
  'travel',
  'mystery',
  'upbeat-pop',
  'calm-ballad'
]);

export interface ContentGenerateRequest extends VercelLikeRequest {
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
  [Symbol.asyncIterator]?: () => AsyncIterator<Uint8Array | string>;
}

export interface ValidatedContentGeneratePayload {
  brief: ContentBrief;
  repairFeedback: string[];
}

export type ContentGenerateValidationResult =
  | { ok: true; payload: ValidatedContentGeneratePayload }
  | { ok: false; statusCode: number; error: string };

export interface GeminiInteractionLike {
  output_text?: string;
}

export interface GeminiClientLike {
  interactions: {
    create(params: Record<string, unknown>): Promise<GeminiInteractionLike>;
  };
}

export interface GenerateWithGeminiOptions {
  apiKey?: string;
  timeoutMs?: number;
  client?: GeminiClientLike;
}

export type GenerateWithGeminiResult =
  | { ok: true; available: true; draft: GeneratedContentDraft }
  | { ok: true; available: false; reason: 'no_api_key' }
  | { ok: false; statusCode: number; error: string };

function setSecurityHeaders(res: VercelLikeResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

function getHeaderValue(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string
): string | undefined {
  if (!headers) return undefined;
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

async function readRequestBody(
  req: ContentGenerateRequest
): Promise<{ ok: true; body: unknown } | { ok: false; statusCode: number; error: string }> {
  const contentLengthRaw = getHeaderValue(req.headers, 'content-length');
  if (contentLengthRaw) {
    const parsedLen = Number(contentLengthRaw);
    if (Number.isFinite(parsedLen) && parsedLen > MAX_BODY_BYTES) {
      return { ok: false, statusCode: 413, error: 'Request payload exceeds 16 KB limit.' };
    }
  }

  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY_BYTES) {
        return { ok: false, statusCode: 413, error: 'Request payload exceeds 16 KB limit.' };
      }
      try {
        return { ok: true, body: JSON.parse(req.body) };
      } catch {
        return { ok: false, statusCode: 400, error: 'Invalid JSON request body.' };
      }
    }
    try {
      const serialized = JSON.stringify(req.body);
      if (Buffer.byteLength(serialized, 'utf8') > MAX_BODY_BYTES) {
        return { ok: false, statusCode: 413, error: 'Request payload exceeds 16 KB limit.' };
      }
    } catch {
      return { ok: false, statusCode: 400, error: 'Invalid JSON request body.' };
    }
    return { ok: true, body: req.body };
  }

  if (typeof req[Symbol.asyncIterator] === 'function') {
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      for await (const chunk of req as AsyncIterable<Uint8Array | string>) {
        const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk);
        totalBytes += buf.byteLength;
        if (totalBytes > MAX_BODY_BYTES) {
          return { ok: false, statusCode: 413, error: 'Request payload exceeds 16 KB limit.' };
        }
        chunks.push(buf);
      }
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        return { ok: false, statusCode: 400, error: 'Empty request body.' };
      }
      return { ok: true, body: JSON.parse(raw) };
    } catch {
      return { ok: false, statusCode: 400, error: 'Invalid JSON request body.' };
    }
  }

  return { ok: false, statusCode: 400, error: 'Missing request body.' };
}

/**
 * Validates and normalizes incoming POST /api/content-generate payloads.
 */
export function validateContentGeneratePayload(body: unknown): ContentGenerateValidationResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, statusCode: 400, error: 'Request body must be a JSON object.' };
  }

  const record = body as Record<string, unknown>;
  const rawBrief = record.brief;
  if (!rawBrief || typeof rawBrief !== 'object' || Array.isArray(rawBrief)) {
    return { ok: false, statusCode: 400, error: 'Missing required "brief" object.' };
  }

  const b = rawBrief as Record<string, unknown>;
  const format = b.format as ContentFormat;
  if (!VALID_FORMATS.has(format)) {
    return { ok: false, statusCode: 400, error: 'Invalid content format.' };
  }

  const length = b.length as ContentLength;
  if (!VALID_LENGTHS.has(length)) {
    return { ok: false, statusCode: 400, error: 'Invalid content length.' };
  }

  const setting = b.setting as ContentSetting;
  if (!VALID_SETTINGS.has(setting)) {
    return { ok: false, statusCode: 400, error: 'Invalid content setting.' };
  }

  const resolvedHsk = Number(b.resolvedHsk);
  if (!Number.isInteger(resolvedHsk) || resolvedHsk < 1 || resolvedHsk > 6) {
    return { ok: false, statusCode: 400, error: 'Invalid resolvedHsk (must be integer 1–6).' };
  }

  const rawWords = Array.isArray(b.targetWords)
    ? b.targetWords.filter((w): w is string => typeof w === 'string')
    : [];
  const targetWords = sanitizeTargetWords(rawWords, 12);
  if (targetWords.length === 0) {
    return {
      ok: false,
      statusCode: 400,
      error: 'At least 1 valid Mandarin Hanzi target word is required.'
    };
  }

  if (b.pg13Enforced !== true) {
    return { ok: false, statusCode: 400, error: 'PG-13 safety enforcement must be enabled.' };
  }

  const topicHint =
    typeof b.topicHint === 'string' && b.topicHint.trim()
      ? b.topicHint.trim().slice(0, 120)
      : undefined;

  const rawFeedback = Array.isArray(record.repairFeedback) ? record.repairFeedback : [];
  const repairFeedback = rawFeedback
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(0, 8)
    .map((item) => item.trim().slice(0, 240));

  const hskTarget =
    b.hskTarget === 'auto' ||
    (typeof b.hskTarget === 'number' &&
      Number.isInteger(b.hskTarget) &&
      b.hskTarget >= 1 &&
      b.hskTarget <= 6)
      ? (b.hskTarget as ContentBrief['hskTarget'])
      : (resolvedHsk as HskLevelNumber);

  const wordSource =
    b.wordSource === 'fsrs-weak' || b.wordSource === 'custom' || b.wordSource === 'hsk-starter'
      ? b.wordSource
      : 'custom';

  return {
    ok: true,
    payload: {
      brief: {
        format,
        hskTarget,
        resolvedHsk: resolvedHsk as HskLevelNumber,
        length,
        setting,
        targetWords,
        wordSource,
        pg13Enforced: true,
        ...(topicHint ? { topicHint } : {})
      },
      repairFeedback
    }
  };
}

/**
 * Builds the system instruction & user prompt for Gemini structured JSON generation.
 */
export function buildGeminiPrompt(
  brief: ContentBrief,
  repairFeedback: string[] = []
): { systemInstruction: string; userPrompt: string } {
  const range = getTargetLineRange(brief.format, brief.length);
  const formatName = CONTENT_FORMAT_LABELS[brief.format];
  const settingName = CONTENT_SETTING_LABELS[brief.setting];

  const systemInstruction = [
    'You are a master Mandarin Chinese language curriculum writer for LinguaPlay.',
    'Write natural, engaging, strictly PG-13 Simplified Chinese study content.',
    'Every line MUST contain pure Simplified Chinese (Mandarin Hanzi purity >= 92%, no pinyin or English mixed into the zh field) paired with a natural English translation in the en field.',
    'Match the requested HSK level strictly so the learner stays in the comprehensible i+1 zone.',
    'Include ALL requested target vocabulary words verbatim in the zh lines.',
    'Never repeat identical lines consecutively. Return valid JSON matching the schema only.'
  ].join(' ');

  const formatSpecificRules =
    brief.format === 'dialogue'
      ? 'Format as a two-person dialogue alternating speakers "小美" and "阿明". Set the speaker field on every line.'
      : brief.format === 'song'
        ? 'Format as a catchy, rhythmic 4-beat Mandarin vocabulary song with simple end rhymes, bpm between 84 and 108, and monotonic startSec/endSec timestamps (approx 3.5–4.0s per line).'
        : brief.format === 'micro_news'
          ? 'Format as a crisp, optimistic Mandarin micro-news brief with speaker "主播" on each line.'
          : 'Format as a warm, cohesive graded Mandarin short story.';

  const repairSection =
    repairFeedback.length > 0
      ? `\n\nPREVIOUS DRAFT FAILED AUTOMATED QUALITY CHECKS. FIX EVERY ISSUE BELOW:\n- ${repairFeedback.join('\n- ')}`
      : '';

  const userPrompt = [
    `Create a ${formatName} in Simplified Chinese.`,
    `HSK Level Ceiling: HSK ${brief.resolvedHsk} (keep surrounding words at or below HSK ${brief.resolvedHsk}).`,
    `Setting/Mood: ${settingName}.`,
    `Length: ${range.ideal} lines (acceptable range ${range.min}–${range.max} lines).`,
    `Required Target Words (MUST include verbatim in zh): ${brief.targetWords.join('、')}.`,
    brief.topicHint ? `Optional learner topic hint: ${brief.topicHint}.` : '',
    formatSpecificRules,
    'Content must be strictly PG-13 and suitable for all learners.'
  ]
    .filter(Boolean)
    .join('\n') + repairSection;

  return { systemInstruction, userPrompt };
}

const DRAFT_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Short Mandarin title (Simplified Chinese)' },
    titleEn: { type: 'string', description: 'Short English title' },
    bpm: { type: 'number', description: 'Beats per minute (used for song format, 80-112)' },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          speaker: { type: 'string', description: 'Optional speaker name in Chinese' },
          zh: { type: 'string', description: 'Pure Simplified Chinese sentence' },
          en: { type: 'string', description: 'Natural English translation' },
          startSec: { type: 'number', description: 'Optional start time in seconds' },
          endSec: { type: 'number', description: 'Optional end time in seconds' }
        },
        required: ['zh', 'en']
      }
    }
  },
  required: ['title', 'lines']
};

function normalizeGeminiDraft(
  raw: unknown,
  format: ContentFormat
): GeneratedContentDraft | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim().slice(0, 80) : '';
  const titleEn =
    typeof obj.titleEn === 'string' && obj.titleEn.trim()
      ? obj.titleEn.trim().slice(0, 100)
      : undefined;
  const rawLines = Array.isArray(obj.lines) ? obj.lines : [];
  if (!title || rawLines.length === 0) return null;

  const lines: GeneratedLine[] = [];
  let cursor = 0;

  for (let i = 0; i < rawLines.length && lines.length < 24; i++) {
    const item = rawLines[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const zh = typeof rec.zh === 'string' ? rec.zh.trim() : '';
    const en = typeof rec.en === 'string' ? rec.en.trim() : '';
    if (!zh || !en) continue;

    const speaker =
      typeof rec.speaker === 'string' && rec.speaker.trim()
        ? rec.speaker.trim().slice(0, 20)
        : undefined;

    const rawStart = Number(rec.startSec);
    const rawEnd = Number(rec.endSec);
    const span = format === 'song' ? 3.6 : 4.0;
    const startSec =
      Number.isFinite(rawStart) && rawStart >= cursor ? Number(rawStart.toFixed(2)) : Number(cursor.toFixed(2));
    const endSec =
      Number.isFinite(rawEnd) && rawEnd > startSec
        ? Number(rawEnd.toFixed(2))
        : Number((startSec + span).toFixed(2));
    cursor = endSec;

    lines.push({
      ...(speaker ? { speaker } : {}),
      zh,
      en,
      startSec,
      endSec
    });
  }

  if (lines.length === 0) return null;

  const rawBpm = Number(obj.bpm);
  const bpm =
    format === 'song'
      ? Number.isFinite(rawBpm) && rawBpm >= 72 && rawBpm <= 128
        ? Math.round(rawBpm)
        : 96
      : undefined;

  return {
    title,
    ...(titleEn ? { titleEn } : {}),
    format,
    ...(bpm !== undefined ? { bpm } : {}),
    lines
  };
}

/**
 * Generates structured Mandarin content via server-side Gemini Interactions API (`gemini-helium`).
 */
export async function generateWithGemini(
  payload: ValidatedContentGeneratePayload,
  options: GenerateWithGeminiOptions = {}
): Promise<GenerateWithGeminiResult> {
  const apiKey = options.apiKey !== undefined ? options.apiKey : process.env.GEMINI_API_KEY;
  if (!options.client && (!apiKey || !apiKey.trim())) {
    return { ok: true, available: false, reason: 'no_api_key' };
  }

  const client: GeminiClientLike =
    options.client ??
    (new GoogleGenAI({
      apiKey: apiKey!.trim(),
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
    }) as unknown as GeminiClientLike);

  const { systemInstruction, userPrompt } = buildGeminiPrompt(
    payload.brief,
    payload.repairFeedback
  );

  const timeoutMs = options.timeoutMs ?? UPSTREAM_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;

  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller?.abort();
        reject(new Error('UPSTREAM_TIMEOUT'));
      }, timeoutMs);
    });

    const interaction = await Promise.race([
      client.interactions.create({
        model: GEMINI_MODEL,
        input: userPrompt,
        system_instruction: systemInstruction,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: DRAFT_RESPONSE_SCHEMA
        }
      }),
      timeoutPromise
    ]);

    const rawText = String(interaction?.output_text || '').trim();
    if (!rawText) {
      return {
        ok: false,
        statusCode: 502,
        error: 'Content generator returned an empty response.'
      };
    }

    let parsedJson: unknown;
    try {
      const cleaned = rawText
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      parsedJson = JSON.parse(cleaned);
    } catch {
      return {
        ok: false,
        statusCode: 502,
        error: 'Content generator returned malformed JSON.'
      };
    }

    const draft = normalizeGeminiDraft(parsedJson, payload.brief.format);
    if (!draft) {
      return {
        ok: false,
        statusCode: 502,
        error: 'Content generator returned an incomplete draft.'
      };
    }

    return { ok: true, available: true, draft };
  } catch (err) {
    const isTimeout = err instanceof Error && err.message === 'UPSTREAM_TIMEOUT';
    return {
      ok: false,
      statusCode: isTimeout ? 504 : 502,
      error: isTimeout
        ? 'Content generation timed out.'
        : 'Content generation service is temporarily unavailable.'
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export default async function handler(
  req: ContentGenerateRequest,
  res: VercelLikeResponse
): Promise<void> {
  setSecurityHeaders(res);

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ ok: false, error: 'Method not allowed. Use POST.' });
    return;
  }

  const readRes = await readRequestBody(req);
  if ('statusCode' in readRes) {
    res.status(readRes.statusCode).json({ ok: false, error: readRes.error });
    return;
  }

  const validated = validateContentGeneratePayload(readRes.body);
  if ('statusCode' in validated) {
    res.status(validated.statusCode).json({ ok: false, error: validated.error });
    return;
  }

  const result = await generateWithGemini(validated.payload);
  if ('statusCode' in result) {
    res.status(result.statusCode).json({ ok: false, error: result.error });
    return;
  }

  res.status(200).json(result);
}
