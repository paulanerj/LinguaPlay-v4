#!/usr/bin/env node
/**
 * PURPOSE: Phase 56 — Stream Health Verifier CLI (`npm run curate:verify`).
 * WHY THIS EXISTS: Probes every primary and fallback media URL in sources.json and
 *                  public/data/catalog.json via HTTP HEAD / Range GET (following redirects)
 *                  to guarantee zero broken streams before publishing.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const SOURCES_PATH = path.join(__dirname, 'sources.json');
const CATALOG_PATH = path.join(ROOT_DIR, 'public/data/catalog.json');

const VALID_MEDIA_CT = /^(video\/|audio\/|application\/octet-stream|binary\/octet-stream)/i;

export async function probeMediaUrl(url, { timeoutMs = 15000, retries = 1, fetchImpl = fetch } = {}) {
  const started = Date.now();
  const attempt = async (method, headers = {}) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        method,
        redirect: 'follow',
        headers,
        signal: controller.signal
      });
      const contentType = res.headers?.get?.('content-type') || '';
      const contentLength = res.headers?.get?.('content-length') || '';
      // Cancel body immediately on Range GET so we don't download full films
      try {
        await res.body?.cancel?.();
      } catch {
        // Ignore stream cancel errors
      }
      return {
        status: res.status,
        ok: res.status === 200 || res.status === 206,
        contentType,
        contentLength,
        finalUrl: res.url || url
      };
    } finally {
      clearTimeout(timer);
    }
  };

  let lastResult = null;
  for (let tryIdx = 0; tryIdx <= retries; tryIdx++) {
    try {
      let probe = await attempt('HEAD');
      if (!probe.ok || !probe.contentType) {
        probe = await attempt('GET', { Range: 'bytes=0-1023' });
      }
      const ctValid = VALID_MEDIA_CT.test(probe.contentType.split(';')[0].trim());
      lastResult = {
        url,
        ok: probe.ok && ctValid,
        status: probe.status,
        contentType: probe.contentType || 'unknown',
        contentLength: probe.contentLength || '-',
        latencyMs: Date.now() - started,
        error: !probe.ok
          ? `HTTP ${probe.status}`
          : !ctValid
            ? `Unexpected Content-Type: ${probe.contentType || 'none'}`
            : null
      };
      if (lastResult.ok) return lastResult;
    } catch (err) {
      lastResult = {
        url,
        ok: false,
        status: 0,
        contentType: 'error',
        contentLength: '-',
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }
  return lastResult;
}

function collectStreamTargets() {
  const targets = [];
  const seen = new Set();

  const addTarget = (source, id, role, url) => {
    if (!url || !/^https?:\/\//i.test(url)) return;
    const key = `${id}:${role}:${url}`;
    if (seen.has(key)) return;
    seen.add(key);
    targets.push({ source, id, role, url });
  };

  if (fs.existsSync(SOURCES_PATH)) {
    const sourcesJson = JSON.parse(fs.readFileSync(SOURCES_PATH, 'utf8'));
    for (const item of sourcesJson.items || []) {
      if (item.format === 'youtube') continue;
      addTarget('sources.json', item.id, 'primary', item.videoUrl);
      if (item.fallbackVideoUrl) {
        addTarget('sources.json', item.id, 'fallback', item.fallbackVideoUrl);
      }
    }
  }

  if (fs.existsSync(CATALOG_PATH)) {
    const catalogJson = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
    for (const entry of catalogJson.entries || []) {
      if (entry.format === 'youtube') continue;
      addTarget('catalog.json', entry.id, 'primary', entry.videoUrl);
      if (entry.fallbackVideoUrl) {
        addTarget('catalog.json', entry.id, 'fallback', entry.fallbackVideoUrl);
      }
    }
  }

  return targets;
}

function printTable(rows) {
  const cols = [
    ['STATUS', 6],
    ['ID', 24],
    ['ROLE', 8],
    ['HTTP', 5],
    ['CONTENT-TYPE', 24],
    ['MS', 6]
  ];
  const header = cols.map(([label, w]) => label.padEnd(w)).join('  ');
  const sep = cols.map(([, w]) => '-'.repeat(w)).join('  ');
  console.log(header);
  console.log(sep);
  for (const r of rows) {
    const line = [
      (r.ok ? 'PASS' : 'FAIL').padEnd(6),
      String(r.id).slice(0, 24).padEnd(24),
      String(r.role).padEnd(8),
      String(r.status || 'ERR').padEnd(5),
      String(r.contentType || '-').split(';')[0].slice(0, 24).padEnd(24),
      String(r.latencyMs).padEnd(6)
    ].join('  ');
    console.log(line);
    if (!r.ok && r.error) {
      console.log(`        └─ ${r.error} (${r.url})`);
    }
  }
}

const isMainModule =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const jsonMode = process.argv.includes('--json');
  const targets = collectStreamTargets();
  const uniqueUrls = new Map();
  const results = [];

  for (const t of targets) {
    let probe = uniqueUrls.get(t.url);
    if (!probe) {
      probe = await probeMediaUrl(t.url);
      uniqueUrls.set(t.url, probe);
    }
    results.push({ ...t, ...probe });
  }

  const passedCount = results.filter((r) => r.ok).length;
  const failedCount = results.length - passedCount;

  if (jsonMode) {
    console.log(JSON.stringify({ passedCount, failedCount, total: results.length, results }, null, 2));
  } else {
    console.log(`\nLinguaPlay Stream Health Verifier — ${results.length} stream checks (${uniqueUrls.size} unique URLs)\n`);
    printTable(results);
    console.log(`\nSummary: ${passedCount}/${results.length} streams healthy (${failedCount} failed)\n`);
  }

  process.exit(failedCount === 0 ? 0 : 1);
}
