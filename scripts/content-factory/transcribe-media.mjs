#!/usr/bin/env node
/**
 * PURPOSE: Phase 56 — Resumable Chunked Verbatim Mandarin Transcription & Bilingual Gloss CLI.
 * WHY THIS EXISTS: Converts public-domain Mandarin film/podcast URLs into verbatim Hanzi +
 *                  plain English bilingual .srt tracks using ffmpeg + Gemini Audio API
 *                  (gemini-3.5-transcribe + gemini-helium via @google/genai Interactions API),
 *                  validates them through quality-gate.mjs, and publishes into catalog.json.
 * SECURITY: Reads GEMINI_API_KEY strictly from process.env; never hardcoded, never bundled.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  auditSubtitleSrt,
  formatSecondsToSrtTimestamp,
  publishToCatalog
} from './quality-gate.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const SOURCES_PATH = path.join(__dirname, 'sources.json');
const CATALOG_PATH = path.join(ROOT_DIR, 'public/data/catalog.json');
const SUBTITLES_OUT_DIR = path.join(ROOT_DIR, 'public/data/subtitles');
const WORK_CACHE_DIR = path.join(ROOT_DIR, '.cache/content-factory');

const VERBATIM_MANDARIN_PROMPT = `You are a precision Mandarin Chinese film & audio transcriber for language learners.
Transcribe ONLY the actual spoken Mandarin dialogue in this audio clip into Simplified Chinese (简体中文).
STRICT RULES:
1. Verbatim speech only — keep spoken particles (吧、呢、啊、吗、嘛、呀), hesitations, and natural phrasing. Never paraphrase or polish into formal prose.
2. NEVER hallucinate dialogue during music, silence, title cards, or sound effects. If there is no speech in a segment, output nothing for that period.
3. Return ONLY valid JSON matching this schema:
   { "cues": [ { "startSec": 12.4, "endSec": 16.1, "zh": " verbatim Mandarin line " } ] }
4. Timestamps (startSec, endSec) are relative to the start of THIS audio clip in seconds (0.0 upward), strictly monotonic, and each cue must be 1 to 7 seconds long.`;

const ENGLISH_GLOSS_SYSTEM = `You are translating verbatim Mandarin subtitle lines into plain, natural, learner-friendly English.
Keep translations concise (1 short line per cue), faithful to spoken meaning, and free of brackets or translator notes.`;

/**
 * Pure deterministic chunk stitcher & overlap deduplicator (unit-tested in Jest).
 */
export function stitchChunkCues(chunkResults, overlapSec = 8) {
  const merged = [];

  const normalize = (s) =>
    String(s || '')
      .replace(/[\s\p{P}\p{S}]+/gu, '')
      .trim();

  for (const chunk of chunkResults) {
    const offsetSec = Number(chunk.offsetSec || 0);
    const cues = Array.isArray(chunk.cues) ? chunk.cues : [];

    for (const raw of cues) {
      const zh = String(raw.zh || '').trim();
      if (!zh) continue;
      const startSec = Number((offsetSec + Number(raw.startSec || 0)).toFixed(3));
      const endSec = Number((offsetSec + Number(raw.endSec || 0)).toFixed(3));
      if (!(endSec > startSec)) continue;

      // Deduplicate overlap window against the trailing cues of the previous chunk
      if (merged.length > 0 && offsetSec > 0 && startSec <= offsetSec + overlapSec + 1) {
        const normZh = normalize(zh);
        const recent = merged.slice(-6);
        const isDuplicate = recent.some(
          (prev) =>
            Math.abs(prev.startSec - startSec) <= Math.max(4, overlapSec) &&
            (normalize(prev.zh) === normZh ||
              (normZh.length >= 4 &&
                (normalize(prev.zh).includes(normZh) || normZh.includes(normalize(prev.zh)))))
        );
        if (isDuplicate) continue;
      }

      const prev = merged[merged.length - 1];
      const clampedStart = prev ? Math.max(startSec, Number((prev.startSec + 0.05).toFixed(3))) : startSec;
      const clampedEnd = Math.max(endSec, Number((clampedStart + 0.35).toFixed(3)));

      // Coalesce rapid back-to-back identical short calls (e.g. "章大哥！" x2 within 2.5s)
      // into a single readable cue without dropping authentic dialogue.
      const normZh = normalize(zh);
      if (
        prev &&
        !prev._coalesced &&
        normZh.length > 0 &&
        normZh.length <= 4 &&
        normalize(prev.zh) === normZh &&
        clampedStart - prev.endSec <= 2.5 &&
        clampedEnd - prev.startSec <= 6.5
      ) {
        prev.endSec = clampedEnd;
        prev.zh = `${prev.zh}${zh}`;
        const enText = String(raw.en || '').trim();
        if (enText) {
          prev.en = prev.en ? `${prev.en} ${enText}` : enText;
        }
        prev._coalesced = true;
        continue;
      }

      if (prev && prev.endSec > clampedStart) {
        prev.endSec = Number(Math.max(prev.startSec + 0.25, clampedStart - 0.02).toFixed(3));
      }

      merged.push({
        startSec: clampedStart,
        endSec: clampedEnd,
        zh,
        en: String(raw.en || '').trim()
      });
    }
  }

  return merged.map(({ startSec, endSec, zh, en }) => ({ startSec, endSec, zh, en }));
}

export function formatBilingualSrt(cues) {
  return (
    cues
      .map((cue, idx) => {
        const start = formatSecondsToSrtTimestamp(cue.startSec);
        const end = formatSecondsToSrtTimestamp(cue.endSec);
        const lines = cue.en ? `${cue.zh}\n${cue.en}` : cue.zh;
        return `${idx + 1}\n${start} --> ${end}\n${lines}`;
      })
      .join('\n\n') + '\n'
  );
}

function checkFfmpegInstalled() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function probeDurationWithFfprobe(mediaUrl) {
  try {
    const out = execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        mediaUrl
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    const sec = Number(out);
    return Number.isFinite(sec) && sec > 0 ? Math.round(sec) : 0;
  } catch {
    return 0;
  }
}

async function downloadMediaFast(mediaUrl, outPath, streams = 4) {
  if (fs.existsSync(outPath)) {
    fs.unlinkSync(outPath);
  }
  try {
    const headRes = await fetch(mediaUrl, { method: 'HEAD', redirect: 'follow' });
    const finalUrl = headRes.url || mediaUrl;
    const totalBytes = Number(headRes.headers.get('content-length') || 0);
    const acceptRanges = (headRes.headers.get('accept-ranges') || '').toLowerCase();

    if (headRes.ok && totalBytes > 10 * 1024 * 1024 && acceptRanges.includes('bytes')) {
      const fd = fs.openSync(outPath, 'w');
      fs.ftruncateSync(fd, totalBytes);
      fs.closeSync(fd);

      const partSize = Math.ceil(totalBytes / streams);
      const ranges = [];
      for (let i = 0; i < streams; i++) {
        const start = i * partSize;
        const end = Math.min(totalBytes - 1, (i + 1) * partSize - 1);
        if (start <= end) ranges.push({ index: i, start, end });
      }

      await Promise.all(
        ranges.map(async (r) => {
          for (let attempt = 1; attempt <= 3; attempt++) {
            try {
              const controller = new AbortController();
              const timer = setTimeout(() => controller.abort(), 180000);
              const res = await fetch(finalUrl, {
                headers: { Range: `bytes=${r.start}-${r.end}` },
                signal: controller.signal
              });
              if (res.status !== 206 && res.status !== 200) {
                clearTimeout(timer);
                throw new Error(`HTTP ${res.status} for part ${r.index}`);
              }
              const reader = res.body.getReader();
              const partFd = fs.openSync(outPath, 'r+');
              let offset = r.start;
              try {
                while (true) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  fs.writeSync(partFd, value, 0, value.length, offset);
                  offset += value.length;
                }
              } finally {
                fs.closeSync(partFd);
                clearTimeout(timer);
              }
              const expected = r.end - r.start + 1;
              if (offset - r.start < expected) {
                throw new Error(`Short read on part ${r.index}: ${offset - r.start}/${expected}`);
              }
              return;
            } catch (err) {
              if (attempt === 3) throw err;
              await new Promise((res) => setTimeout(res, 1000 * attempt));
            }
          }
        })
      );
      return;
    }
  } catch (err) {
    console.warn(`  [info] Parallel download fallback to curl: ${err?.message || err}`);
    if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
  }

  execFileSync(
    'curl',
    [
      '-fSL',
      '--retry',
      '3',
      '--retry-delay',
      '1',
      '--connect-timeout',
      '15',
      '--speed-limit',
      '200000',
      '--speed-time',
      '15',
      '--max-time',
      '320',
      '-o',
      outPath,
      mediaUrl
    ],
    { stdio: ['ignore', 'ignore', 'inherit'] }
  );
}

async function extractAudioChunks({ mediaUrl, durationSec, workDir, chunkSec = 600, overlapSec = 8 }) {
  fs.mkdirSync(workDir, { recursive: true });
  const totalSec = durationSec > 0 ? durationSec : probeDurationWithFfprobe(mediaUrl);
  if (!(totalSec > 0)) {
    throw new Error(`Could not determine duration for ${mediaUrl}. Provide durationSec in sources.json.`);
  }

  const plan = [];
  let index = 0;
  for (let offsetSec = 0; offsetSec < totalSec; offsetSec += chunkSec) {
    const clipDuration = Math.min(chunkSec + overlapSec, totalSec - offsetSec);
    if (clipDuration < 2) break;
    const chunkPath = path.join(workDir, `chunk_${String(index).padStart(3, '0')}.mp3`);
    plan.push({ index, offsetSec, clipDuration, chunkPath });
    index += 1;
  }

  const missingChunks = plan.filter((c) => !fs.existsSync(c.chunkPath) || fs.statSync(c.chunkPath).size < 1024);
  if (missingChunks.length > 0) {
    const fullAudioPath = path.join(workDir, 'full_audio.mp3');
    const existingDur = fs.existsSync(fullAudioPath) ? probeDurationWithFfprobe(fullAudioPath) : 0;
    const isCompleteAudio = existingDur >= totalSec * 0.9;
    if (!isCompleteAudio) {
      const tmpAudioPath = path.join(workDir, 'full_audio.tmp.mp3');
      let localInput = mediaUrl;
      let tmpDownloadPath = '';
      if (/^https?:\/\//i.test(mediaUrl)) {
        const ext = /\.mp3(\?|$)/i.test(mediaUrl) ? '.mp3' : '.mp4';
        tmpDownloadPath = path.join(workDir, `source_media.tmp${ext}`);
        const t0 = Date.now();
        await downloadMediaFast(mediaUrl, tmpDownloadPath, 4);
        const dlMb = (fs.statSync(tmpDownloadPath).size / (1024 * 1024)).toFixed(1);
        console.log(`  Downloaded ${dlMb} MB in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
        localInput = tmpDownloadPath;
      }
      try {
        execFileSync(
          'ffmpeg',
          [
            '-y',
            '-loglevel',
            'error',
            '-i',
            localInput,
            '-vn',
            '-ac',
            '1',
            '-ar',
            '16000',
            '-b:a',
            '48k',
            tmpAudioPath
          ],
          { stdio: ['ignore', 'ignore', 'inherit'] }
        );
        const extractedDur = probeDurationWithFfprobe(tmpAudioPath);
        if (extractedDur < totalSec * 0.85) {
          throw new Error(
            `Extracted audio too short (${extractedDur}s vs expected ${totalSec}s) — download was truncated.`
          );
        }
        fs.renameSync(tmpAudioPath, fullAudioPath);
      } finally {
        if (tmpDownloadPath && fs.existsSync(tmpDownloadPath)) {
          fs.unlinkSync(tmpDownloadPath);
        }
      }
    }

    for (const chunk of missingChunks) {
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          '-ss',
          String(chunk.offsetSec),
          '-t',
          String(chunk.clipDuration),
          '-i',
          fullAudioPath,
          '-c',
          'copy',
          chunk.chunkPath
        ],
        { stdio: ['ignore', 'ignore', 'inherit'] }
      );
    }
  }

  return plan;
}

function isDailyQuotaError(err) {
  const status = err?.statusCode ?? err?.cause?.statusCode;
  const msg = String(err?.cause?.body || err?.message || '');
  return status === 429 || /too_many_requests|RESOURCE_EXHAUSTED|Rate limit exceeded/i.test(msg);
}

export function parseFlexibleTimestampSec(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  const s = String(val || '').trim();
  if (!s) return NaN;
  const parts = s.split(':').map((p) => Number(p.replace(',', '.')));
  if (parts.some((n) => !Number.isFinite(n))) return NaN;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0];
}

async function withRetry(fn, attempts = 3) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (isDailyQuotaError(err)) {
        throw err;
      }
      if (i < attempts - 1) {
        const waitMs = 1500 * Math.pow(2, i);
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }
  }
  throw lastErr;
}

function parseJsonFromModelText(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

const QUOTA_BACKOFF_PATH = path.join(WORK_CACHE_DIR, 'quota_backoff.json');
const QUOTA_TTL_MS = 2 * 60 * 60 * 1000;

function readQuotaBackoff() {
  try {
    const raw = JSON.parse(fs.readFileSync(QUOTA_BACKOFF_PATH, 'utf8'));
    const now = Date.now();
    return {
      asr: typeof raw?.asr === 'number' && now - raw.asr < QUOTA_TTL_MS,
      helium: typeof raw?.helium === 'number' && now - raw.helium < QUOTA_TTL_MS
    };
  } catch {
    return { asr: false, helium: false };
  }
}

function markQuotaBackoff(key) {
  try {
    fs.mkdirSync(WORK_CACHE_DIR, { recursive: true });
    let cur = {};
    try {
      cur = JSON.parse(fs.readFileSync(QUOTA_BACKOFF_PATH, 'utf8'));
    } catch {
      cur = {};
    }
    cur[key] = Date.now();
    fs.writeFileSync(QUOTA_BACKOFF_PATH, JSON.stringify(cur, null, 2), 'utf8');
  } catch {
    // Non-fatal cache write failure
  }
}

const initialQuota = readQuotaBackoff();
let asrQuotaExhausted = initialQuota.asr;
let heliumQuotaExhausted = initialQuota.helium;

async function createGeminiClients() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not set. Export GEMINI_API_KEY in your shell (or pass --whisper for local Whisper CLI).'
    );
  }
  const { GoogleGenAI } = await import('@google/genai');
  const httpOptions = { headers: { 'User-Agent': 'aistudio-build' } };
  // Pre-recorded audio transcription (gemini-3.5-transcribe) requires v1beta
  const audioAi = new GoogleGenAI({ apiKey, apiVersion: 'v1beta', httpOptions });
  const textAi = new GoogleGenAI({ apiKey, httpOptions });
  return { audioAi, textAi };
}

async function transcribeChunkWithGemini(audioAi, textAi, chunkPath, clipDuration, title, subtitleHint = '') {
  const base64Audio = fs.readFileSync(chunkPath).toString('base64');
  let asrText = '';

  // Stage A: Dedicated ASR model produces clean verbatim Mandarin lexical anchor when quota allows
  if (!asrQuotaExhausted) {
    try {
      const asrInteraction = await withRetry(() =>
        audioAi.interactions.create({
          model: 'gemini-3.5-transcribe',
          input: [
            {
              type: 'audio',
              data: base64Audio,
              mime_type: 'audio/mp3'
            },
            {
              type: 'text',
              text: 'Transcribe all spoken Mandarin Chinese dialogue verbatim in Simplified Chinese. Ignore music and silence.'
            }
          ],
          store: false
        })
      );
      asrText = String(asrInteraction.output_text || '').trim();
    } catch (err) {
      if (isDailyQuotaError(err)) {
        asrQuotaExhausted = true;
        markQuotaBackoff('asr');
        console.warn('  [info] gemini-3.5-transcribe daily quota reached; using direct multimodal Gemini audio transcription.');
      } else {
        throw err;
      }
    }
  }

  // Stage B: Multimodal Gemini audio model listens directly to the audio clip (+ optional ASR anchor)
  // and outputs strictly time-aligned "MM:SS.S" verbatim Mandarin cues + natural English glosses.
  const maxSec = Number(clipDuration || 608);
  const maxMin = Math.floor(maxSec / 60);
  const maxRemSec = (maxSec % 60).toFixed(1).padStart(4, '0');
  const maxClock = `${String(maxMin).padStart(2, '0')}:${maxRemSec}`;
  const contextLine = subtitleHint ? `Context: ${subtitleHint}` : '';

  const alignPrompt = `You are a precision Mandarin film subtitle engineer working on "${title || 'Mandarin film'}".
${contextLine}
Listen carefully to this ${maxClock} audio clip (00:00.0 to ${maxClock}) and transcribe all spoken Mandarin dialogue verbatim into time-aligned bilingual subtitle cues.

STRICT RULES:
1. Output "start" and "end" strictly in "MM:SS.S" format (e.g. "00:12.4", "09:45.2"), relative to the start of THIS clip (00:00.0 to ${maxClock}), strictly monotonic, matching when each line is actually spoken in the audio.
2. NEVER hallucinate dialogue during music, silence, sound effects, or title cards. Skip non-speech stretches completely.
3. Keep verbatim spoken Mandarin in Simplified Chinese (简体中文) with natural Chinese punctuation and spoken particles (吧、呢、啊、吗、嘛、呀). Split long utterances into natural 1–6 second subtitle lines.
4. Provide a concise, natural, learner-friendly English gloss in "en" for every cue (no brackets or translator notes).
${asrText ? `5. Reference verbatim ASR text from this clip (verify spoken Mandarin words accurately):\n${asrText}` : ''}`;

  const callMultimodal = (model) => {
    const req = {
      model,
      input: [
        {
          type: 'audio',
          data: base64Audio,
          mime_type: 'audio/mp3'
        },
        {
          type: 'text',
          text: alignPrompt
        }
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            cues: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  start: { type: 'string' },
                  end: { type: 'string' },
                  zh: { type: 'string' },
                  en: { type: 'string' }
                },
                required: ['start', 'end', 'zh', 'en']
              }
            }
          },
          required: ['cues']
        }
      },
      store: false
    };
    if (model === 'gemini-helium') {
      req.generation_config = { thinking_level: 'low' };
    }
    return textAi.interactions.create(req);
  };

  let alignedInteraction;
  if (!heliumQuotaExhausted) {
    try {
      alignedInteraction = await withRetry(() => callMultimodal('gemini-helium'));
    } catch (err) {
      if (isDailyQuotaError(err)) {
        heliumQuotaExhausted = true;
        markQuotaBackoff('helium');
        console.warn('  [info] gemini-helium daily quota reached; falling back to gemini-3.5-flash-lite multimodal audio.');
      } else {
        throw err;
      }
    }
  }

  if (!alignedInteraction) {
    alignedInteraction = await withRetry(() => callMultimodal('gemini-3.5-flash-lite'));
  }

  const parsed = parseJsonFromModelText(alignedInteraction.output_text || '{"cues":[]}');
  const rawCues = Array.isArray(parsed?.cues) ? parsed.cues : [];
  return rawCues
    .map((c) => {
      const parsedStart = parseFlexibleTimestampSec(c.start ?? c.startSec);
      const parsedEnd = parseFlexibleTimestampSec(c.end ?? c.endSec);
      if (!Number.isFinite(parsedStart)) return null;
      const startSec = Math.max(0, Math.min(maxSec - 0.3, parsedStart));
      const rawEnd = Number.isFinite(parsedEnd) ? parsedEnd : startSec + 2.0;
      const endSec = Math.max(startSec + 0.3, Math.min(maxSec, rawEnd));
      return {
        startSec: Number(startSec.toFixed(3)),
        endSec: Number(endSec.toFixed(3)),
        zh: String(c.zh || '').trim(),
        en: String(c.en || '').trim()
      };
    })
    .filter((c) => c && c.zh.length > 0 && c.endSec > c.startSec);
}

function transcribeChunkWithWhisper(chunkPath, workDir) {
  execFileSync(
    'whisper',
    [
      chunkPath,
      '--language',
      'zh',
      '--task',
      'transcribe',
      '--output_format',
      'json',
      '--output_dir',
      workDir
    ],
    { stdio: 'inherit' }
  );
  const jsonPath = chunkPath.replace(/\.mp3$/i, '.json');
  const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  return (data.segments || []).map((seg) => ({
    startSec: Number(seg.start || 0),
    endSec: Number(seg.end || 0),
    zh: String(seg.text || '').trim()
  }));
}

async function addPlainEnglishGlosses(textAi, cues, batchSize = 40) {
  const enriched = cues.map((c) => ({ ...c }));
  const missingIndices = enriched
    .map((c, idx) => (!c.en || !c.en.trim() ? idx : -1))
    .filter((idx) => idx >= 0);

  if (missingIndices.length === 0) {
    return enriched;
  }

  for (let i = 0; i < missingIndices.length; i += batchSize) {
    const batchIdx = missingIndices.slice(i, i + batchSize);
    const payload = batchIdx.map((idx) => ({ idx, zh: enriched[idx].zh }));

    const glossModel = heliumQuotaExhausted ? 'gemini-3.5-flash-lite' : 'gemini-helium';
    const glossReq = {
      model: glossModel,
      system_instruction: ENGLISH_GLOSS_SYSTEM,
      input: `Translate each verbatim Mandarin line into concise, natural English. Return JSON matching the schema.\n${JSON.stringify(payload)}`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              idx: { type: 'integer' },
              en: { type: 'string' }
            },
            required: ['idx', 'en']
          }
        }
      },
      store: false
    };
    if (glossModel === 'gemini-helium') {
      glossReq.generation_config = { thinking_level: 'low' };
    }
    const interaction = await withRetry(() => textAi.interactions.create(glossReq));

    const rows = parseJsonFromModelText(interaction.output_text || '[]');
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (typeof row?.idx === 'number' && enriched[row.idx] && typeof row.en === 'string') {
          enriched[row.idx].en = row.en.trim();
        }
      }
    }
  }
  return enriched;
}

async function processSourceItem(item, options) {
  const startedAt = Date.now();
  console.log(`\n=== Processing: ${item.id} (${item.title}) ===`);
  const workDir = path.join(WORK_CACHE_DIR, item.id);
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(SUBTITLES_OUT_DIR, { recursive: true });

  if (options.dryRun) {
    const chunks = Math.ceil((item.durationSec || 600) / options.chunkSec);
    console.log(
      `[dry-run] Would extract ${chunks} chunks (${options.chunkSec}s + ${options.overlapSec}s overlap) from ${item.videoUrl}, transcribe via ${options.useWhisper ? 'Whisper CLI' : 'Gemini gemini-3.5-transcribe + gemini-helium'}, quality-gate, and publish to public/data/subtitles/${item.id}.srt`
    );
    return;
  }

  if (!checkFfmpegInstalled()) {
    throw new Error(
      'ffmpeg is required for audio extraction & chunking. Install via: brew install ffmpeg (macOS) or apt-get install ffmpeg (Linux).'
    );
  }

  const clients = options.useWhisper && !process.env.GEMINI_API_KEY ? null : await createGeminiClients();

  console.log(`1/4 Extracting 16kHz mono audio chunks (${options.chunkSec}s each, ${options.overlapSec}s overlap)...`);
  const preferFallbackForExtraction =
    Boolean(item.fallbackVideoUrl) && /_512kb\.mp4(\?|$)/i.test(item.videoUrl);
  const extractPrimaryUrl = preferFallbackForExtraction ? item.fallbackVideoUrl : item.videoUrl;
  const extractSecondaryUrl = preferFallbackForExtraction ? item.videoUrl : item.fallbackVideoUrl;
  let chunks;
  try {
    chunks = await extractAudioChunks({
      mediaUrl: extractPrimaryUrl,
      durationSec: item.durationSec,
      workDir,
      chunkSec: options.chunkSec,
      overlapSec: options.overlapSec
    });
  } catch (primaryErr) {
    if (!extractSecondaryUrl) throw primaryErr;
    console.warn(`Primary extraction stream failed, retrying alternate mirror: ${extractSecondaryUrl}`);
    chunks = await extractAudioChunks({
      mediaUrl: extractSecondaryUrl,
      durationSec: item.durationSec,
      workDir,
      chunkSec: options.chunkSec,
      overlapSec: options.overlapSec
    });
  }

  const concurrency = Math.max(1, Math.min(6, Number(options.concurrency || 3)));
  console.log(
    `2/4 Transcribing ${chunks.length} chunks (concurrency=${concurrency}, resumable checkpoints in ${workDir})...`
  );
  const orderedResults = new Array(chunks.length);
  let nextCursor = 0;

  const worker = async () => {
    while (true) {
      const idx = nextCursor;
      nextCursor += 1;
      if (idx >= chunks.length) break;
      const chunk = chunks[idx];
      const checkpointPath = path.join(workDir, `chunk_${String(chunk.index).padStart(3, '0')}.cues.json`);
      if (fs.existsSync(checkpointPath)) {
        const cached = JSON.parse(fs.readFileSync(checkpointPath, 'utf8'));
        orderedResults[idx] = { offsetSec: chunk.offsetSec, cues: cached };
        console.log(`  - Chunk ${chunk.index + 1}/${chunks.length}: resumed (${cached.length} cues)`);
        continue;
      }

      const cues = options.useWhisper
        ? transcribeChunkWithWhisper(chunk.chunkPath, workDir)
        : await transcribeChunkWithGemini(
            clients.audioAi,
            clients.textAi,
            chunk.chunkPath,
            chunk.clipDuration,
            item.title,
            item.subtitle
          );

      fs.writeFileSync(checkpointPath, JSON.stringify(cues, null, 2), 'utf8');
      orderedResults[idx] = { offsetSec: chunk.offsetSec, cues };
      console.log(`  - Chunk ${chunk.index + 1}/${chunks.length}: transcribed ${cues.length} cues`);
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, chunks.length) }, () => worker()));
  const chunkResults = orderedResults;

  let stitched = stitchChunkCues(chunkResults, options.overlapSec);
  const missingGlossCount = stitched.filter((c) => !c.en || !c.en.trim()).length;
  console.log(
    `3/4 Stitched ${stitched.length} unique Mandarin cues (${missingGlossCount} missing English glosses)...`
  );
  if (clients?.textAi && missingGlossCount > 0) {
    stitched = await addPlainEnglishGlosses(clients.textAi, stitched);
  }

  const srtContent = formatBilingualSrt(stitched);
  const outSrtPath = path.join(SUBTITLES_OUT_DIR, `${item.id}.srt`);
  fs.writeFileSync(outSrtPath, srtContent, 'utf8');

  console.log('4/4 Running automated Quality Gate & publishing to public/data/catalog.json...');
  const minFullLineCount =
    item.durationSec && item.durationSec < 1500
      ? Math.min(50, Math.max(15, Math.floor(item.durationSec / 25)))
      : 50;
  const audit = auditSubtitleSrt(srtContent, {
    durationSec: item.durationSec,
    minFullLineCount
  });
  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(
    `  Quality Gate: passed=${audit.passed} | lines=${audit.lineCount} | hanzi=${(audit.hanziRatio * 100).toFixed(1)}% | coverage=${(audit.coverageRatio * 100).toFixed(1)}% -> ${audit.recommendedCoverage} (elapsed ${elapsedSec}s)`
  );
  if (!audit.passed) {
    throw new Error(`Quality Gate rejected ${item.id}: ${audit.reasons.join('; ')}`);
  }

  publishToCatalog({
    catalogPath: CATALOG_PATH,
    entryId: item.id,
    srtPath: `/data/subtitles/${item.id}.srt`,
    audit,
    subtitleSource: 'ai-transcribed',
    entryMetadata: {
      title: item.title,
      subtitle: item.subtitle,
      format: item.format,
      category: item.category,
      level: item.level,
      hskMin: item.hskMin,
      hskMax: item.hskMax,
      durationSec: item.durationSec,
      durationLabel: item.durationLabel,
      videoUrl: item.videoUrl,
      fallbackVideoUrl: item.fallbackVideoUrl,
      coverImage: item.coverImage,
      tags: item.tags
    }
  });
  console.log(`Published verified ${audit.recommendedCoverage} subtitles for "${item.id}" to catalog.json.`);
}

const isMainModule =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };

  const targetId = getArg('--id');
  const runAll = args.includes('--all');
  const useWhisper = args.includes('--whisper');
  const dryRun = args.includes('--dry-run');
  const chunkMinutes = Math.max(1, Number(getArg('--chunk-minutes') || 10));
  const overlapSec = Math.max(0, Number(getArg('--overlap-sec') || 8));
  const concurrency = Math.max(1, Math.min(6, Number(getArg('--concurrency') || 3)));

  if (!targetId && !runAll) {
    console.error(
      'Usage: npm run curate:media -- --id <lessonId> | --all [--chunk-minutes 10] [--overlap-sec 8] [--concurrency 3] [--whisper] [--dry-run]'
    );
    process.exit(1);
  }

  const sourcesJson = JSON.parse(fs.readFileSync(SOURCES_PATH, 'utf8'));
  const items = runAll
    ? sourcesJson.items || []
    : (sourcesJson.items || []).filter((item) => item.id === targetId);

  if (items.length === 0) {
    console.error(`No matching source found for id="${targetId}" in scripts/content-factory/sources.json`);
    process.exit(1);
  }

  for (const item of items) {
    await processSourceItem(item, {
      useWhisper,
      dryRun,
      chunkSec: chunkMinutes * 60,
      overlapSec,
      concurrency
    });
  }
}
