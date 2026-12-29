/**
 * PURPOSE: 9,000+ Character Hanzi Vector Stroke-Order Loader with IndexedDB Cache (Phase 23).
 * WHY THIS EXISTS: Fetches real Make-Me-a-Hanzi / hanzi-writer-data SVG brush paths,
 *                  directional medians, and radical stroke indices on demand, caching
 *                  them locally in IndexedDB for instant offline reuse across sessions.
 */

import { analyzeCharacter } from './characterBreakdown.ts';
import { isHanziChar } from './sharedUtils.ts';

export interface HanziStrokeData {
  char: string;
  /** Calligraphic SVG path strings in 1024x1024 Make-Me-a-Hanzi coordinate space */
  strokes: string[];
  /** Centerline polylines [x, y] in 1024x1024 Y-up space (y=900 top, y=-124 bottom) */
  medians: Array<Array<[number, number]>>;
  /** Indices of strokes belonging to the character's radical */
  radStrokes: number[];
  source: 'cdn' | 'cache' | 'local';
}

interface RawHanziWriterJson {
  strokes?: unknown;
  medians?: unknown;
  radStrokes?: unknown;
}

const DB_NAME = 'linguaplay_hanzi_strokes_v1';
const STORE_NAME = 'chars';
const DB_VERSION = 1;

const memoryCache = new Map<string, HanziStrokeData>();
const inflightRequests = new Map<string, Promise<HanziStrokeData | null>>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openStrokeDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'char' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

async function readFromIdb(char: string): Promise<HanziStrokeData | null> {
  const db = await openStrokeDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(char);
      req.onsuccess = () => {
        const row = req.result as HanziStrokeData | undefined;
        if (row && Array.isArray(row.strokes) && Array.isArray(row.medians) && row.medians.length > 0) {
          resolve({ ...row, source: 'cache' });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeToIdb(data: HanziStrokeData): Promise<void> {
  const db = await openStrokeDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(data);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function parseRawStrokeJson(char: string, raw: RawHanziWriterJson): HanziStrokeData | null {
  if (!raw || !Array.isArray(raw.strokes) || !Array.isArray(raw.medians)) return null;
  const strokes = raw.strokes.filter((s): s is string => typeof s === 'string' && s.length > 0);
  const medians = raw.medians
    .filter((m): m is Array<[number, number]> => Array.isArray(m) && m.length >= 2)
    .map((m) =>
      m
        .filter((pt) => Array.isArray(pt) && pt.length >= 2)
        .map((pt) => [Number(pt[0]), Number(pt[1])] as [number, number])
    );

  if (strokes.length === 0 || medians.length === 0) return null;

  const radStrokes = Array.isArray(raw.radStrokes)
    ? raw.radStrokes.filter((n): n is number => typeof n === 'number' && n >= 0 && n < strokes.length)
    : [];

  return {
    char,
    strokes,
    medians,
    radStrokes,
    source: 'cdn'
  };
}

async function fetchFromCdn(char: string): Promise<HanziStrokeData | null> {
  const encoded = encodeURIComponent(char);
  const endpoints = [
    `https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0/${encoded}.json`,
    `https://unpkg.com/hanzi-writer-data@2.0/${encoded}.json`
  ];

  for (const url of endpoints) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(url, { signal: controller.signal, mode: 'cors' });
      clearTimeout(timer);
      if (!res.ok) continue;
      const json = (await res.json()) as RawHanziWriterJson;
      const parsed = parseRawStrokeJson(char, json);
      if (parsed) return parsed;
    } catch {
      // Try next CDN endpoint or local fallback
    }
  }

  return null;
}

function buildLocalFallback(char: string): HanziStrokeData | null {
  const analysis = analyzeCharacter(char);
  if (!analysis.strokePaths || analysis.strokePaths.length === 0) return null;

  // Convert local 0..100 (Y-down) coordinates into 1024x1024 (Y-up, top=900) Make-Me-a-Hanzi space
  const medians: Array<Array<[number, number]>> = analysis.strokePaths.map((poly) =>
    poly.map(([x, y]) => [Math.round(x * 10.24), Math.round(900 - y * 10.24)] as [number, number])
  );

  return {
    char,
    strokes: [],
    medians,
    radStrokes: [],
    source: 'local'
  };
}

export function isCjkCharacter(char: string): boolean {
  return isHanziChar(char.trim());
}

/**
 * Loads calligraphic vector stroke data for any Hanzi character.
 * Order: in-memory cache -> IndexedDB cache -> jsDelivr/unpkg CDN -> local offline polylines.
 */
export async function loadHanziStrokeData(rawChar: string): Promise<HanziStrokeData | null> {
  const char = rawChar.trim().slice(0, 1);
  if (!isCjkCharacter(char)) return null;

  const cached = memoryCache.get(char);
  if (cached) return cached;

  const existing = inflightRequests.get(char);
  if (existing) return existing;

  const task = (async () => {
    const idbHit = await readFromIdb(char);
    if (idbHit) {
      memoryCache.set(char, idbHit);
      return idbHit;
    }

    const cdnHit = await fetchFromCdn(char);
    if (cdnHit) {
      memoryCache.set(char, cdnHit);
      void writeToIdb(cdnHit);
      return cdnHit;
    }

    const local = buildLocalFallback(char);
    if (local) {
      memoryCache.set(char, local);
      return local;
    }

    return null;
  })();

  inflightRequests.set(char, task);
  try {
    return await task;
  } finally {
    inflightRequests.delete(char);
  }
}

/**
 * Pre-warms stroke data silently for all characters in a word so tab switches feel instant.
 */
export function prefetchHanziStrokes(chars: string[]): void {
  chars.slice(0, 4).forEach((ch) => {
    if (isCjkCharacter(ch) && !memoryCache.has(ch) && !inflightRequests.has(ch)) {
      void loadHanziStrokeData(ch);
    }
  });
}

/**
 * Reads all locally cached Hanzi stroke medians (in-memory + IndexedDB) with zero network calls.
 * Used by Phase 49 Handwriting Lookup to enrich recognition with any offline-cached characters.
 */
export async function loadAllCachedHanziStrokes(): Promise<HanziStrokeData[]> {
  const byChar = new Map<string, HanziStrokeData>();
  memoryCache.forEach((val, key) => {
    if (val.medians && val.medians.length > 0) {
      byChar.set(key, val);
    }
  });

  const db = await openStrokeDb();
  if (!db) return Array.from(byChar.values());

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as HanziStrokeData[]) : [];
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          if (row?.char && Array.isArray(row.medians) && row.medians.length > 0 && !byChar.has(row.char)) {
            byChar.set(row.char, { ...row, source: 'cache' });
          }
        }
        resolve(Array.from(byChar.values()));
      };
      req.onerror = () => resolve(Array.from(byChar.values()));
    } catch {
      resolve(Array.from(byChar.values()));
    }
  });
}
