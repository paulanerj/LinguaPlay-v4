/**
 * PURPOSE: Phase 62 — Persistent Podcast Subscriptions Store (IndexedDB `linguaplay_podcast_feeds`, Zero DOM).
 * WHY THIS EXISTS: Persists subscribed Mandarin podcast RSS feeds, refreshed episode lists,
 *                  episode played/bookmarked flags, and user-attached or Tap-to-Sync episode
 *                  transcripts locally with Safari-safe IndexedDB timeouts and graceful
 *                  QuotaExceededError / Private Browsing fallbacks.
 */

import type { PodcastFeedPayload } from './podcastRssEngine.ts';
import { readStorageJson, writeStorageJson } from './sharedUtils.ts';

const DB_NAME = 'linguaplay_podcast_feeds';
const DB_VERSION = 1;
const STORE_NAME = 'feeds';
const FALLBACK_KEY = 'linguaplay_podcast_feeds_fallback_v1';
const OPEN_TIMEOUT_MS = 1800;
const TX_TIMEOUT_MS = 2200;

export interface SubscribedPodcastFeed extends PodcastFeedPayload {
  subscribedAt: number;
  lastRefreshedAt: number;
  bookmarkedGuids: string[];
  playedGuids: string[];
  customTranscripts: Record<string, string>;
}

export interface PodcastLibraryStoreOptions {
  openTimeoutMs?: number;
  txTimeoutMs?: number;
}

function normalizeRecord(raw: Partial<SubscribedPodcastFeed>): SubscribedPodcastFeed | null {
  if (!raw || typeof raw.feedUrl !== 'string' || !raw.feedUrl.trim()) return null;
  return {
    feedUrl: raw.feedUrl.trim(),
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : 'Mandarin Podcast',
    author: typeof raw.author === 'string' ? raw.author : '',
    description: typeof raw.description === 'string' ? raw.description : '',
    artworkUrl: typeof raw.artworkUrl === 'string' ? raw.artworkUrl : undefined,
    language: typeof raw.language === 'string' ? raw.language : 'zh',
    episodes: Array.isArray(raw.episodes) ? raw.episodes.slice(0, 80) : [],
    subscribedAt: typeof raw.subscribedAt === 'number' ? raw.subscribedAt : Date.now(),
    lastRefreshedAt: typeof raw.lastRefreshedAt === 'number' ? raw.lastRefreshedAt : Date.now(),
    bookmarkedGuids: Array.isArray(raw.bookmarkedGuids) ? raw.bookmarkedGuids : [],
    playedGuids: Array.isArray(raw.playedGuids) ? raw.playedGuids : [],
    customTranscripts:
      raw.customTranscripts && typeof raw.customTranscripts === 'object' ? raw.customTranscripts : {}
  };
}

export class PodcastLibraryStore {
  private feeds = new Map<string, SubscribedPodcastFeed>();
  private listeners: Array<() => void> = [];
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private readonly options: PodcastLibraryStoreOptions;

  constructor(options: PodcastLibraryStoreOptions = {}) {
    this.options = options;
    this.loadFallbackIntoMemory();
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((fn) => fn !== listener);
    };
  }

  private emit(): void {
    this.listeners.forEach((fn) => fn());
  }

  private loadFallbackIntoMemory(): void {
    const rawList = readStorageJson<unknown>(FALLBACK_KEY, []);
    if (!Array.isArray(rawList)) return;
    for (let i = 0; i < rawList.length; i++) {
      const rec = normalizeRecord(rawList[i] as Partial<SubscribedPodcastFeed>);
      if (rec) this.feeds.set(rec.feedUrl, rec);
    }
  }

  private persistFallback(): void {
    // Store compact snapshot in localStorage as a safe fallback for Private Browsing / non-IDB environments
    const compact = this.getFeeds().map((f) => ({
      ...f,
      episodes: f.episodes.slice(0, 25)
    }));
    writeStorageJson(FALLBACK_KEY, compact);
  }

  private openDB(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    const timeoutMs = this.options.openTimeoutMs ?? OPEN_TIMEOUT_MS;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (db: IDBDatabase | null) => {
        if (settled) {
          if (db) {
            try {
              db.close();
            } catch {
              // Ignore late close
            }
          }
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(db);
      };

      const timer = setTimeout(() => finish(null), timeoutMs);
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'feedUrl' });
          }
        };
        req.onsuccess = () => finish(req.result);
        req.onerror = () => finish(null);
        req.onblocked = () => finish(null);
      } catch {
        finish(null);
      }
    });
  }

  public async init(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const db = await this.openDB();
      if (!db) {
        this.initialized = true;
        return;
      }

      const timeoutMs = this.options.txTimeoutMs ?? TX_TIMEOUT_MS;
      const records = await new Promise<SubscribedPodcastFeed[]>((resolve) => {
        let settled = false;
        const finish = (list: SubscribedPodcastFeed[]) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try {
            db.close();
          } catch {
            // Ignore close error
          }
          resolve(list);
        };

        const timer = setTimeout(() => finish([]), timeoutMs);
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);
          const req = store.getAll();
          req.onsuccess = () => {
            const raw = Array.isArray(req.result) ? req.result : [];
            const valid: SubscribedPodcastFeed[] = [];
            for (let i = 0; i < raw.length; i++) {
              const rec = normalizeRecord(raw[i] as Partial<SubscribedPodcastFeed>);
              if (rec) valid.push(rec);
            }
            finish(valid);
          };
          req.onerror = () => finish([]);
          tx.onerror = () => finish([]);
          tx.onabort = () => finish([]);
        } catch {
          finish([]);
        }
      });

      for (let i = 0; i < records.length; i++) {
        this.feeds.set(records[i].feedUrl, records[i]);
      }
      this.initialized = true;
      if (records.length > 0) this.emit();
    })();

    return this.initPromise;
  }

  private async putRecord(record: SubscribedPodcastFeed): Promise<boolean> {
    this.persistFallback();
    const db = await this.openDB();
    if (!db) return false;

    const timeoutMs = this.options.txTimeoutMs ?? TX_TIMEOUT_MS;
    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          db.close();
        } catch {
          // Ignore close error
        }
        resolve(ok);
      };

      const timer = setTimeout(() => finish(false), timeoutMs);
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const putReq = store.put(record);
        putReq.onerror = () => finish(false);
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch {
        finish(false);
      }
    });
  }

  private async deleteRecord(feedUrl: string): Promise<boolean> {
    this.persistFallback();
    const db = await this.openDB();
    if (!db) return false;

    const timeoutMs = this.options.txTimeoutMs ?? TX_TIMEOUT_MS;
    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          db.close();
        } catch {
          // Ignore close error
        }
        resolve(ok);
      };

      const timer = setTimeout(() => finish(false), timeoutMs);
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const delReq = store.delete(feedUrl);
        delReq.onerror = () => finish(false);
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch {
        finish(false);
      }
    });
  }

  public getFeeds(): SubscribedPodcastFeed[] {
    return Array.from(this.feeds.values()).sort((a, b) => b.subscribedAt - a.subscribedAt);
  }

  public getFeed(feedUrl: string): SubscribedPodcastFeed | null {
    return this.feeds.get(feedUrl) || null;
  }

  public isSubscribed(feedUrl: string): boolean {
    return this.feeds.has(feedUrl);
  }

  public async upsertFeed(payload: PodcastFeedPayload): Promise<SubscribedPodcastFeed> {
    const existing = this.feeds.get(payload.feedUrl);
    const now = Date.now();
    const record: SubscribedPodcastFeed = {
      ...payload,
      episodes: payload.episodes.slice(0, 80),
      subscribedAt: existing ? existing.subscribedAt : now,
      lastRefreshedAt: now,
      bookmarkedGuids: existing ? existing.bookmarkedGuids : [],
      playedGuids: existing ? existing.playedGuids : [],
      customTranscripts: existing ? existing.customTranscripts : {}
    };
    this.feeds.set(record.feedUrl, record);
    this.emit();
    await this.putRecord(record);
    return record;
  }

  public async removeFeed(feedUrl: string): Promise<void> {
    if (!this.feeds.has(feedUrl)) return;
    this.feeds.delete(feedUrl);
    this.emit();
    await this.deleteRecord(feedUrl);
  }

  public async toggleBookmark(feedUrl: string, guid: string): Promise<boolean> {
    const feed = this.feeds.get(feedUrl);
    if (!feed || !guid) return false;
    const set = new Set(feed.bookmarkedGuids);
    let isNowBookmarked: boolean;
    if (set.has(guid)) {
      set.delete(guid);
      isNowBookmarked = false;
    } else {
      set.add(guid);
      isNowBookmarked = true;
    }
    const updated: SubscribedPodcastFeed = {
      ...feed,
      bookmarkedGuids: Array.from(set)
    };
    this.feeds.set(feedUrl, updated);
    this.emit();
    await this.putRecord(updated);
    return isNowBookmarked;
  }

  public async markPlayed(feedUrl: string, guid: string): Promise<void> {
    const feed = this.feeds.get(feedUrl);
    if (!feed || !guid) return;
    if (feed.playedGuids.includes(guid)) return;
    const updated: SubscribedPodcastFeed = {
      ...feed,
      playedGuids: [...feed.playedGuids, guid].slice(-200)
    };
    this.feeds.set(feedUrl, updated);
    this.emit();
    await this.putRecord(updated);
  }

  public async saveEpisodeTranscript(feedUrl: string, guid: string, srt: string): Promise<void> {
    const feed = this.feeds.get(feedUrl);
    if (!feed || !guid || !srt.trim()) return;
    const updated: SubscribedPodcastFeed = {
      ...feed,
      customTranscripts: {
        ...feed.customTranscripts,
        [guid]: srt
      }
    };
    this.feeds.set(feedUrl, updated);
    this.emit();
    await this.putRecord(updated);
  }

  public getEpisodeTranscript(feedUrl: string, guid: string): string | null {
    const feed = this.feeds.get(feedUrl);
    if (!feed || !guid) return null;
    const found = feed.customTranscripts[guid];
    return typeof found === 'string' && found.trim() ? found : null;
  }

  public clearAllMemory(): void {
    this.feeds.clear();
    this.persistFallback();
    this.emit();
  }
}

export const podcastLibraryStore = new PodcastLibraryStore();
