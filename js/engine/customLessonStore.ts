/**
 * PURPOSE: Custom Lesson Store, Paste-to-SRT Auto-Timing Engine & Scene Vocab Briefing (Phase 15).
 * WHY THIS EXISTS: Lets learners paste any Mandarin dialogue, article, or bilingual SRT/VTT
 *                  directly on phone or desktop to create persistent playable lessons, and
 *                  computes an i+1 pre-study vocabulary briefing for any active lesson.
 */

import { Subtitle } from '../state.ts';
import type { CuratedLesson } from '../data/lessonCatalog.ts';
import { dictionaryEngine } from '../dictionaryEngine.ts';
import { classifyToken } from '../frequencyHeatmap.ts';
import { getSubtitleTokens } from '../subtitleRenderer.ts';
import { analyzeComprehension } from './comprehensibleInput.ts';
import { convertLrcToSrt, isLrcText } from './lrcParser.ts';
import { formatSrtTimestamp, HANZI_RE, readStorageJson, writeStorageJson } from './sharedUtils.ts';
import { buildYouTubeThumbnailUrl, isValidYouTubeVideoId } from './youtubeUrlParser.ts';

const STORAGE_KEY = 'linguaplay_custom_lessons_v1';
const DEFAULT_VIDEO = 'https://archive.org/download/princess_iron_fan/princess_iron_fan_512kb.mp4';

export interface CustomLessonRecord extends CuratedLesson {
  isCustom: true;
  createdAt: string;
  mediaKind?: 'video' | 'audio' | 'youtube';
  audioFileName?: string;
  durationSec?: number;
  youtubeVideoId?: string;
  youtubeStartSec?: number;
}

export interface SceneVocabItem {
  token: string;
  pinyin: string;
  meaning: string;
  hsk?: number;
  occurrences: number;
  isSaved: boolean;
}

export interface SceneVocabBriefing {
  currentFamiliarPercent: number;
  projectedFamiliarPercent: number;
  totalNewUnique: number;
  items: SceneVocabItem[];
}

/**
 * Converts either raw Mandarin text/dialogue OR pasted SRT/VTT into valid SRT.
 * Supports optional bilingual pipe syntax on plain text lines:
 *   "你好！今天天气真好。 | Hello! The weather is great today."
 */
export function buildSrtFromPastedInput(rawInput: string): { srt: string; lineCount: number } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { srt: '', lineCount: 0 };
  }

  // Already SRT or WebVTT?
  if (/-->/.test(trimmed)) {
    const cueMatches = trimmed.match(/-->/g);
    return { srt: trimmed, lineCount: cueMatches ? cueMatches.length : 1 };
  }

  // Synced LRC podcast / lyrics transcript?
  if (isLrcText(trimmed)) {
    const { srt, lineCount } = convertLrcToSrt(trimmed);
    if (srt && lineCount > 0) {
      return { srt, lineCount };
    }
  }

  // Plain Chinese text or line-by-line dialogue
  const rawParagraphs = trimmed
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const utterances: Array<{ zh: string; en?: string }> = [];

  for (const para of rawParagraphs) {
    // Support explicit bilingual delimiter: "Chinese | English" or "Chinese\tEnglish"
    if (para.includes('|') || para.includes('\t')) {
      const sep = para.includes('|') ? '|' : '\t';
      const [left, ...rest] = para.split(sep);
      const zh = left.trim();
      const en = rest.join(sep).trim();
      if (zh) utterances.push({ zh, en: en || undefined });
      continue;
    }

    // Split long paragraphs cleanly at Chinese sentence punctuation while keeping punctuation attached
    const parts = para
      .split(/(?<=[。！？!?])/)
      .map((p) => p.trim())
      .filter(Boolean);

    if (parts.length === 0) {
      utterances.push({ zh: para });
    } else {
      for (const p of parts) {
        utterances.push({ zh: p });
      }
    }
  }

  let cursor = 0.5;
  const blocks: string[] = [];

  utterances.forEach((utt, index) => {
    const charCount = utt.zh.replace(/\s+/g, '').length;
    const duration = Math.max(2.2, Math.min(8.5, Number((charCount / 3.4).toFixed(2))));
    const start = cursor;
    const end = start + duration;
    cursor = end + 0.45;

    const body = utt.en ? `${utt.zh}\n${utt.en}` : utt.zh;
    blocks.push(`${index + 1}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(end)}\n${body}`);
  });

  return {
    srt: blocks.join('\n\n'),
    lineCount: blocks.length
  };
}

class CustomLessonStore {
  private lessons: CustomLessonRecord[] = [];
  private listeners: Array<() => void> = [];

  constructor() {
    this.lessons = this.load();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  private load(): CustomLessonRecord[] {
    const parsed = readStorageJson<unknown>(STORAGE_KEY, []);
    return Array.isArray(parsed) ? (parsed as CustomLessonRecord[]) : [];
  }

  private persist() {
    writeStorageJson(STORAGE_KEY, this.lessons);
    this.listeners.forEach((fn) => fn());
  }

  getAll(): CustomLessonRecord[] {
    return [...this.lessons];
  }

  createLesson(params: {
    title: string;
    level: string;
    category: string;
    rawInput: string;
    mediaKind?: 'video' | 'audio' | 'youtube';
    audioFileName?: string;
    durationSec?: number;
    mediaUrl?: string;
    youtubeVideoId?: string;
    youtubeStartSec?: number;
  }): CustomLessonRecord {
    const { srt, lineCount } = buildSrtFromPastedInput(params.rawInput);
    if (!srt || lineCount === 0) {
      throw new Error('Paste at least one Chinese sentence, LRC, or SRT subtitle cue.');
    }

    const mediaKind: 'video' | 'audio' | 'youtube' =
      params.mediaKind === 'audio'
        ? 'audio'
        : params.mediaKind === 'youtube'
          ? 'youtube'
          : 'video';

    let validatedYouTubeId: string | undefined;
    let validatedStartSec: number | undefined;
    if (mediaKind === 'youtube') {
      const candidateId = (params.youtubeVideoId || '').trim();
      if (!isValidYouTubeVideoId(candidateId)) {
        throw new Error('Paste a valid YouTube link or 11-character video ID.');
      }
      validatedYouTubeId = candidateId;
      if (
        typeof params.youtubeStartSec === 'number' &&
        Number.isFinite(params.youtubeStartSec) &&
        params.youtubeStartSec > 0
      ) {
        validatedStartSec = Math.floor(params.youtubeStartSec);
      }
    }

    const cleanTitle = params.title.trim() || `Custom Lesson ${this.lessons.length + 1}`;
    const durationLabel =
      params.durationSec && Number.isFinite(params.durationSec) && params.durationSec > 0
        ? `${Math.max(1, Math.round(params.durationSec / 60))} min`
        : undefined;

    const record: CustomLessonRecord = {
      id: `custom_${Date.now()}`,
      title: cleanTitle,
      subtitle:
        mediaKind === 'youtube'
          ? 'YouTube immersion · Paired transcript'
          : mediaKind === 'audio'
            ? `Audio immersion${params.audioFileName ? ` · ${params.audioFileName}` : ''}`
            : 'Custom imported Mandarin study script',
      level: params.level || 'Custom',
      category:
        params.category ||
        (mediaKind === 'youtube'
          ? 'YouTube'
          : mediaKind === 'audio'
            ? 'Audio Podcast'
            : 'My Script'),
      videoUrl: mediaKind === 'youtube' ? '' : params.mediaUrl || DEFAULT_VIDEO,
      coverImage: validatedYouTubeId ? buildYouTubeThumbnailUrl(validatedYouTubeId) : undefined,
      inlineSrt: srt,
      lineCount,
      durationLabel,
      durationSec: params.durationSec,
      mediaKind,
      audioFileName: params.audioFileName,
      youtubeVideoId: validatedYouTubeId,
      youtubeStartSec: validatedStartSec,
      isCustom: true,
      createdAt: new Date().toISOString()
    };

    this.lessons.unshift(record);
    this.persist();
    return record;
  }

  deleteLesson(id: string) {
    this.lessons = this.lessons.filter((l) => l.id !== id);
    this.persist();
  }

  clearAll() {
    this.lessons = [];
    this.persist();
  }

  importLessons(incoming: CustomLessonRecord[]): number {
    let added = 0;
    const existingIds = new Set(this.lessons.map((l) => l.id));
    for (const item of incoming) {
      if (!item || typeof item.id !== 'string' || typeof item.inlineSrt !== 'string') continue;
      if (existingIds.has(item.id)) continue;
      existingIds.add(item.id);

      const hasValidYtId =
        typeof item.youtubeVideoId === 'string' && isValidYouTubeVideoId(item.youtubeVideoId.trim());
      const mediaKind: 'video' | 'audio' | 'youtube' =
        item.mediaKind === 'youtube' && hasValidYtId
          ? 'youtube'
          : item.mediaKind === 'audio'
            ? 'audio'
            : 'video';

      const youtubeVideoId = mediaKind === 'youtube' ? item.youtubeVideoId!.trim() : undefined;
      const youtubeStartSec =
        mediaKind === 'youtube' &&
        typeof item.youtubeStartSec === 'number' &&
        Number.isFinite(item.youtubeStartSec) &&
        item.youtubeStartSec > 0
          ? Math.floor(item.youtubeStartSec)
          : undefined;

      const rawUrl = typeof item.videoUrl === 'string' ? item.videoUrl : '';
      const isTransientBlob = rawUrl.startsWith('blob:');
      const safeUrl =
        mediaKind === 'youtube'
          ? ''
          : isTransientBlob
            ? mediaKind === 'audio'
              ? ''
              : DEFAULT_VIDEO
            : rawUrl || (mediaKind === 'audio' ? '' : DEFAULT_VIDEO);

      this.lessons.push({
        ...item,
        isCustom: true,
        mediaKind,
        videoUrl: safeUrl,
        coverImage:
          item.coverImage ||
          (youtubeVideoId ? buildYouTubeThumbnailUrl(youtubeVideoId) : undefined),
        audioFileName: typeof item.audioFileName === 'string' ? item.audioFileName : undefined,
        youtubeVideoId,
        youtubeStartSec,
        durationSec:
          typeof item.durationSec === 'number' && Number.isFinite(item.durationSec) && item.durationSec > 0
            ? item.durationSec
            : undefined
      });
      added += 1;
    }
    if (added > 0) this.persist();
    return added;
  }

  applyMergedLessons(merged: CustomLessonRecord[]): boolean {
    if (!Array.isArray(merged)) return false;
    const prevSerialized = JSON.stringify(this.lessons);
    const localById = new Map(this.lessons.map((l) => [l.id, l]));
    const next = merged.map((lesson) => {
      const local = localById.get(lesson.id);
      if (local && typeof local.videoUrl === 'string' && local.videoUrl.startsWith('blob:')) {
        return { ...lesson, videoUrl: local.videoUrl };
      }
      return lesson;
    });
    if (JSON.stringify(next) === prevSerialized) {
      return false;
    }
    this.lessons = next;
    this.persist();
    return true;
  }
}

export const customLessonStore = new CustomLessonStore();

/**
 * Extracts the top high-value unfamiliar (i+1) vocabulary in the active scene
 * and calculates how much comprehension jumps when mastering them.
 */
export function extractSceneVocabBriefing(
  subtitles: Subtitle[],
  savedWords: Set<string>,
  limit = 8
): SceneVocabBriefing {
  const sample = subtitles.length > 300 ? subtitles.slice(0, 300) : subtitles;
  const baseline = analyzeComprehension(sample, savedWords);

  const counts = new Map<string, number>();
  for (const sub of sample) {
    const tokens = getSubtitleTokens(sub);
    for (const token of tokens) {
      const res = dictionaryEngine.getEntry(token);
      if (res.truthStatus === 'NON_LEXICAL') continue;
      if (!HANZI_RE.test(token)) continue;
      counts.set(token, (counts.get(token) || 0) + 1);
    }
  }

  const unfamiliar: SceneVocabItem[] = [];
  for (const [token, occurrences] of counts.entries()) {
    const res = dictionaryEngine.getEntry(token);
    const band = classifyToken(token, savedWords);
    const isAlreadyFamiliar =
      band === 'known' || band === 'common' || (res.entry?.hsk !== undefined && res.entry.hsk <= 2);

    if (!isAlreadyFamiliar || savedWords.has(token)) {
      // Prioritize unfamiliar words first, or multi-char high-value words
      if (!isAlreadyFamiliar) {
        unfamiliar.push({
          token,
          pinyin: res.entry?.pinyin || '',
          meaning: res.entry?.meaning ? res.entry.meaning.split(/[;|]/)[0].trim() : 'Expression',
          hsk: res.entry?.hsk,
          occurrences,
          isSaved: savedWords.has(token)
        });
      }
    }
  }

  // If the scene is already 100% HSK 1-2, surface top multi-character words from the scene
  let ranked = unfamiliar;
  if (ranked.length === 0) {
    ranked = Array.from(counts.entries())
      .filter(([token]) => token.length >= 2)
      .map(([token, occurrences]) => {
        const entry = dictionaryEngine.getEntry(token).entry;
        return {
          token,
          pinyin: entry?.pinyin || '',
          meaning: entry?.meaning ? entry.meaning.split(/[;|]/)[0].trim() : 'Expression',
          hsk: entry?.hsk,
          occurrences,
          isSaved: savedWords.has(token)
        };
      });
  }

  ranked.sort((a, b) => {
    const scoreA = a.occurrences * 3 + (a.token.length >= 2 ? 2 : 0) + (a.hsk ? 5 - a.hsk : 0);
    const scoreB = b.occurrences * 3 + (b.token.length >= 2 ? 2 : 0) + (b.hsk ? 5 - b.hsk : 0);
    return scoreB - scoreA;
  });

  const topItems = ranked.slice(0, limit);
  const simulatedSaved = new Set(savedWords);
  topItems.forEach((item) => simulatedSaved.add(item.token));
  const projected = analyzeComprehension(sample, simulatedSaved);

  return {
    currentFamiliarPercent: baseline.familiarPercent,
    projectedFamiliarPercent: Math.max(baseline.familiarPercent, projected.familiarPercent),
    totalNewUnique: baseline.newUniqueCount,
    items: topItems
  };
}
