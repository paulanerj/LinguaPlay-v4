/**
 * PURPOSE: Lexical intelligence and dictionary management.
 * WHY THIS EXISTS: Maps raw tokens to meaning, pinyin, and metadata with instant progressive
 *                  boot via Web Worker + IndexedDB binary caching.
 * CONTRACT:
 *   - Input: Token string.
 *   - Output: Synchronous LexiconLookupResult.
 *   - Lexicon Authority Law: Always explicitly declares FALLBACK vs FULL mode.
 */

import { tokenTrie } from './tokenTrie.ts';
import { stateManager, LexiconMode, Subtitle } from './state.ts';
import { lexiconWorkerClient, LexiconSearchHit, WorkerReadyInfo } from './engine/lexiconWorkerClient.ts';
import { segmentationPostProcessor } from './segmentationPostProcessor.ts';

export type { LexiconSearchHit };

export interface DictEntry {
  pinyin: string;
  meaning: string;
  pos?: string;
  hsk?: number;
  frequencyBand?: 'common' | 'mid' | 'rare';
}

export type LexiconTruthStatus = 'CURATED' | 'FOUND' | 'MISSING' | 'NON_LEXICAL';

export interface LexiconLookupResult {
  entry: DictEntry | null;
  truthStatus: LexiconTruthStatus;
  reason: string;
}

class DictionaryEngine {
  private dictionary: Map<string, DictEntry> = new Map();
  private curatedEntries: Map<string, DictEntry> = new Map();
  private upgradeListeners: Set<(info: WorkerReadyInfo) => void> = new Set();
  public ready: boolean = false;
  public workerStats: WorkerReadyInfo | null = null;

  constructor() {
    // High-priority curated learning entries (never overwritten)
    this.curatedEntries.set('你好', { pinyin: 'nǐ hǎo', meaning: 'Hello', hsk: 1, frequencyBand: 'common' });
    this.curatedEntries.set('学习', { pinyin: 'xué xí', meaning: 'To study; to learn', pos: 'verb', hsk: 1, frequencyBand: 'common' });
    this.curatedEntries.set('欢迎', { pinyin: 'huān yíng', meaning: 'Welcome', pos: 'verb', hsk: 1, frequencyBand: 'common' });
    this.curatedEntries.set('来到', { pinyin: 'lái dào', meaning: 'To arrive at; to come to', pos: 'verb', hsk: 1, frequencyBand: 'common' });
    this.curatedEntries.set('我们', { pinyin: 'wǒ men', meaning: 'We; us', pos: 'pronoun', hsk: 1, frequencyBand: 'common' });
    this.curatedEntries.set('一起', { pinyin: 'yì qǐ', meaning: 'Together', pos: 'adverb', hsk: 1, frequencyBand: 'common' });
    this.curatedEntries.set('好久不见', { pinyin: 'hǎo jiǔ bú jiàn', meaning: 'Long time no see', pos: 'phrase', hsk: 2, frequencyBand: 'common' });
    this.curatedEntries.set('不用', { pinyin: 'bú yòng', meaning: 'Need not; no need to', pos: 'verb', hsk: 2, frequencyBand: 'common' });
    this.curatedEntries.set('排队', { pinyin: 'pái duì', meaning: 'To line up; to queue', pos: 'verb', hsk: 3, frequencyBand: 'common' });
    this.curatedEntries.set('饭馆', { pinyin: 'fàn guǎn', meaning: 'Restaurant', pos: 'noun', hsk: 1, frequencyBand: 'common' });
    this.curatedEntries.set('希望', { pinyin: 'xī wàng', meaning: 'To hope; to wish', pos: 'verb', hsk: 2, frequencyBand: 'common' });
    this.curatedEntries.set('觉得', { pinyin: 'jué de', meaning: 'To feel; to think', pos: 'verb', hsk: 2, frequencyBand: 'common' });
    this.curatedEntries.set('怎么样', { pinyin: 'zěn me yàng', meaning: 'How about it; how is it', pos: 'pronoun', hsk: 1, frequencyBand: 'common' });
    this.curatedEntries.set('锻炼', { pinyin: 'duàn liàn', meaning: 'To exercise; to work out', pos: 'verb', hsk: 3, frequencyBand: 'mid' });
    this.curatedEntries.set('地道', { pinyin: 'dì dao', meaning: 'Authentic; genuine', pos: 'adj', hsk: 4, frequencyBand: 'mid' });
    this.curatedEntries.set('LinguaPlay', { pinyin: 'Líng-guǎ-Plāy', meaning: 'The name of this language learning application.', frequencyBand: 'mid' });
    this.curatedEntries.set('学习者', { pinyin: 'xué xí zhě', meaning: 'Learner', pos: 'noun', frequencyBand: 'mid' });
    this.curatedEntries.set('认知', { pinyin: 'rèn zhī', meaning: 'Cognition', pos: 'noun', frequencyBand: 'rare' });
    this.curatedEntries.set('引擎', { pinyin: 'yǐn qíng', meaning: 'Engine', pos: 'noun', frequencyBand: 'rare' });
  }

  private primeCuratedBaseline() {
    this.curatedEntries.forEach((val, key) => {
      this.dictionary.set(key, val);
    });
    this.rebuildTrie();
    this.ready = true;
  }

  /**
   * Instant synchronous (<1ms) curated baseline startup so UI controllers can query
   * dictionaryEngine.getEntry() immediately before the 13MB background Worker starts.
   */
  initializeCuratedBaseline() {
    if (!this.ready) {
      this.primeCuratedBaseline();
    }
    stateManager.setState({ lexiconLoaded: false, lexiconMode: LexiconMode.FALLBACK });
  }

  /**
   * Instant non-blocking boot for browser sessions:
   * 1. Ensures explicit FALLBACK mode (<5ms) with curated lexicon so UI renders instantly.
   * 2. Launches Web Worker to load precompiled IndexedDB binary cache (or fetch & compile off-thread).
   * 3. Upgrades cleanly to LexiconMode.FULL once Worker is ready.
   */
  initializeInstant(): Promise<void> {
    if (!this.ready) {
      this.primeCuratedBaseline();
      stateManager.setState({ lexiconLoaded: false, lexiconMode: LexiconMode.FALLBACK });
    }

    if (!lexiconWorkerClient.isSupported()) {
      return this.initializeMainThread();
    }

    const curatedPayload = Array.from(this.curatedEntries.entries());
    return lexiconWorkerClient
      .init('/data/cn_lexicon_large.json', curatedPayload)
      .then((info) => {
        this.workerStats = info;
        console.log(
          `[Lexicon] Worker ready (${info.source}) — ${info.entryCount.toLocaleString()} entries in ${info.durationMs}ms`
        );
        stateManager.setState({ lexiconLoaded: true, lexiconMode: LexiconMode.FULL });
        this.upgradeListeners.forEach((cb) => cb(info));
      })
      .catch(async (err) => {
        console.warn('[Lexicon] Worker fallback triggered:', err);
        await this.initializeMainThread();
      });
  }

  /**
   * Backward-compatible initialize() used by Node/Jest harnesses and legacy callers.
   */
  async initialize() {
    if (lexiconWorkerClient.isSupported()) {
      await this.initializeInstant();
      return;
    }
    await this.initializeMainThread();
  }

  private async initializeMainThread() {
    this.primeCuratedBaseline();
    try {
      const response = await fetch('/data/cn_lexicon_large.json');
      if (!response.ok) throw new Error(`Lexicon load failed: ${response.statusText}`);

      const data = await response.json();
      if (typeof data === 'object' && data !== null && !Array.isArray(data)) {
        for (const [word, info] of Object.entries(data)) {
          if (this.curatedEntries.has(word)) continue;

          if (typeof info === 'object' && info !== null && !Array.isArray(info)) {
            const entry = info as DictEntry;
            if (entry.pinyin && entry.meaning) {
              this.dictionary.set(word, entry);
            }
          } else if (Array.isArray(info) && info.length >= 2 && typeof info[0] === 'string' && typeof info[1] === 'string') {
            const [pinyin, meaning, pos] = info as [string, string, string | undefined];
            this.dictionary.set(word, { pinyin, meaning, pos: pos !== 'unknown' ? pos : undefined });
          }
        }
      } else {
        throw new Error('Invalid lexicon format: Root is not an object.');
      }

      if (typeof window !== 'undefined') {
        await this.rebuildTrieChunked();
      } else {
        this.rebuildTrie();
      }
      this.ready = true;
      stateManager.setState({ lexiconLoaded: true, lexiconMode: LexiconMode.FULL });
    } catch (e) {
      console.error('Lexicon Error:', e);
      stateManager.setState({ lexiconLoaded: true, lexiconMode: LexiconMode.FALLBACK });
    }
  }

  private async rebuildTrieChunked(chunkSize = 4000) {
    tokenTrie.clear();
    const keys = Array.from(this.dictionary.keys());
    for (let i = 0; i < keys.length; i += chunkSize) {
      const end = Math.min(keys.length, i + chunkSize);
      for (let j = i; j < end; j++) {
        tokenTrie.insert(keys[j]);
      }
      if (end < keys.length) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
  }

  onWorkerFullReady(listener: (info: WorkerReadyInfo) => void) {
    this.upgradeListeners.add(listener);
    if (this.workerStats) {
      listener(this.workerStats);
    }
    return () => this.upgradeListeners.delete(listener);
  }

  /**
   * Hydrates active-film entries returned from the Web Worker into the O(1) synchronous main-thread cache.
   */
  hydrateEntries(entries: Record<string, DictEntry>) {
    for (const [word, entry] of Object.entries(entries)) {
      if (!this.curatedEntries.has(word)) {
        this.dictionary.set(word, entry);
      }
    }
  }

  /**
   * Prepares an entire subtitle track (even 3,000+ lines) off the main thread when Worker is ready,
   * hydrating only the unique entries actually needed by the active video.
   */
  async prepareSubtitles(subtitles: Subtitle[]): Promise<{ durationMs: number; offThread: boolean }> {
    const start = performance.now();
    if (lexiconWorkerClient.isReady()) {
      const payload = await lexiconWorkerClient.prepareSubtitles(
        subtitles.map((s) => ({ id: s.id, text: s.text }))
      );
      this.hydrateEntries(payload.entries);
      for (let i = 0; i < subtitles.length; i++) {
        const sub = subtitles[i];
        if (payload.tokensById[sub.id]) {
          sub.tokens = payload.tokensById[sub.id];
        }
      }
      return { durationMs: payload.durationMs, offThread: true };
    }

    // Synchronous fallback before Worker finishes or in Node tests
    for (let i = 0; i < subtitles.length; i++) {
      const sub = subtitles[i];
      const raw = tokenTrie.segment(sub.text);
      sub.tokens = segmentationPostProcessor.process(raw);
    }
    return { durationMs: Math.round(performance.now() - start), offThread: false };
  }

  /**
   * On-demand lookup into the full 120k Worker lexicon for words not in the active subtitle track.
   */
  async ensureEntry(token: string): Promise<LexiconLookupResult> {
    const current = this.getEntry(token);
    if (current.entry || current.truthStatus === 'NON_LEXICAL') {
      return current;
    }
    if (lexiconWorkerClient.isReady()) {
      const found = await lexiconWorkerClient.lookup(token);
      if (found) {
        this.dictionary.set(token, found);
        return this.getEntry(token);
      }
    }
    return current;
  }

  /**
   * Pleco-grade global search across 120k CC-CEDICT entries (Hanzi, Pinyin, or English).
   * Runs off the main thread when Worker is ready, with synchronous fallback over loaded cache.
   */
  async searchEntries(
    query: string,
    limit = 20
  ): Promise<Array<{ token: string; entry: DictEntry }>> {
    const clean = query.trim();
    if (!clean) return [];

    if (lexiconWorkerClient.isReady()) {
      const hits = await lexiconWorkerClient.search(clean, limit);
      const hydrateMap: Record<string, DictEntry> = {};
      hits.forEach((h) => {
        hydrateMap[h.token] = h.entry;
      });
      this.hydrateEntries(hydrateMap);
      return hits;
    }

    // Fallback search over main-thread cache before Worker finishes booting
    const qLower = clean.toLowerCase();
    const qPlain = qLower.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '');
    const results: Array<{ token: string; entry: DictEntry; score: number }> = [];

    this.dictionary.forEach((entry, token) => {
      const pyPlain = (entry.pinyin || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, '');
      const meaningLower = (entry.meaning || '').toLowerCase();
      let score = 0;
      if (token === clean) score = 1000;
      else if (token.includes(clean)) score = 500 - token.length * 10;
      else if (qPlain.length >= 2 && pyPlain.startsWith(qPlain)) score = 450;
      else if (qLower.length >= 2 && meaningLower.includes(qLower)) score = 300;
      if (score > 0) results.push({ token, entry, score });
    });

    results.sort((a, b) => b.score - a.score || a.token.length - b.token.length);
    return results.slice(0, limit).map(({ token, entry }) => ({ token, entry }));
  }

  getLoadedEntries(): Array<[string, DictEntry]> {
    return Array.from(this.dictionary.entries());
  }

  private rebuildTrie() {
    tokenTrie.clear();
    this.dictionary.forEach((_, word) => {
      tokenTrie.insert(word);
    });
  }

  getEntry(token: string): LexiconLookupResult {
    if (!this.ready) {
      this.primeCuratedBaseline();
    }

    if (!token || token.trim() === '') {
      return { entry: null, truthStatus: 'NON_LEXICAL', reason: 'Empty token' };
    }

    const curated = this.curatedEntries.get(token);
    if (curated) {
      return {
        entry: curated,
        truthStatus: 'CURATED',
        reason: 'From curated learning vocabulary'
      };
    }

    const isChinese = /[\u4e00-\u9fa5]/.test(token);
    const isLatin = /^[a-zA-Z0-9\s]+$/.test(token);
    const isPunctuation = /^[.,!?;:，。！？；：、""''（）《》【】—…\-]+$/.test(token);

    if (!isChinese && (isLatin || isPunctuation)) {
      return {
        entry: null,
        truthStatus: 'NON_LEXICAL',
        reason: 'Not a Chinese lexical token (Latin or Punctuation)'
      };
    }

    const entry = this.dictionary.get(token);
    if (entry) {
      return {
        entry,
        truthStatus: 'FOUND',
        reason: 'From loaded lexicon'
      };
    }

    if (isChinese) {
      return {
        entry: null,
        truthStatus: 'MISSING',
        reason: 'Chinese token missing from lexicon'
      };
    }

    return {
      entry: null,
      truthStatus: 'NON_LEXICAL',
      reason: 'Not a Chinese lexical token'
    };
  }

  getLoadedCount(): number {
    return this.workerStats?.entryCount ?? this.dictionary.size;
  }
}

export const dictionaryEngine = new DictionaryEngine();

if (typeof window !== 'undefined') {
  (window as any).debugDictionary = () => {
    console.log(`Active main-thread cache: ${dictionaryEngine['dictionary'].size}`);
    console.log(`Worker full lexicon: ${dictionaryEngine.getLoadedCount()}`);
    console.log(`Worker stats:`, dictionaryEngine.workerStats);
  };
}
