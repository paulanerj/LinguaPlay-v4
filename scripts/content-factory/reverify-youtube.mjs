#!/usr/bin/env node
/**
 * PURPOSE: Phase 59 — YouTube Verified Index Link-Rot Sweeper (`npm run curate:reverify-youtube`).
 * WHY THIS EXISTS: Validates schema integrity of public/data/youtube-index.json and live-checks
 *                  every videoId against YouTube oEmbed (HTTP 200). Exits non-zero if any entry
 *                  fails schema validation or live embeddability verification.
 *
 * USAGE:
 *   node --experimental-strip-types scripts/content-factory/reverify-youtube.mjs [--quarantine]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateYouTubeIndexManifest } from '../../js/engine/youtubeIndexStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');

const INDEX_PATH = path.join(ROOT, 'public/data/youtube-index.json');
const QUARANTINE_PATH = path.join(__dirname, 'quarantined-youtube.json');

const CONCURRENCY = 6;

async function verifyOEmbed(videoId) {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(oembedUrl, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000)
      });
      if (res.ok) {
        return { ok: true, status: res.status };
      }
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        return { ok: false, status: res.status, reason: `HTTP ${res.status}` };
      }
      if (attempt === 2) {
        return { ok: false, status: res.status, reason: `HTTP ${res.status}` };
      }
    } catch (err) {
      if (attempt === 2) {
        return { ok: false, status: 0, reason: err.message || 'network_error' };
      }
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return { ok: false, status: 0, reason: 'unknown' };
}

async function main() {
  const quarantine = process.argv.includes('--quarantine');

  if (!fs.existsSync(INDEX_PATH)) {
    console.error(`❌ Missing verified index at ${INDEX_PATH}`);
    process.exit(1);
  }

  const raw = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'));
  const manifest = validateYouTubeIndexManifest(raw);
  if (!manifest || !Array.isArray(raw.entries) || manifest.entries.length !== raw.entries.length) {
    console.error(
      `❌ Schema validation failed for public/data/youtube-index.json (valid ${manifest?.entries.length ?? 0} vs raw ${Array.isArray(raw?.entries) ? raw.entries.length : 0}).`
    );
    process.exit(1);
  }

  const entries = manifest.entries;
  console.log(`\n🔍 Reverifying ${entries.length} entries in public/data/youtube-index.json via live YouTube oEmbed...\n`);

  const passed = [];
  const failed = [];
  let cursor = 0;

  async function worker() {
    while (cursor < entries.length) {
      const entry = entries[cursor++];
      const check = await verifyOEmbed(entry.videoId);
      if (check.ok) {
        passed.push(entry);
      } else {
        failed.push({ entry, reason: check.reason });
        console.error(`   ❌ DEAD/UNEMBEDDABLE: ${entry.videoId} (${check.reason}) — ${entry.title}`);
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  const hskCounts = {};
  const trackCounts = { manual_zh: 0, auto_zh: 0 };
  const fpCounts = { transcript: 0, metadata_estimated: 0 };
  const topicCounts = {};
  for (const e of passed) {
    hskCounts[e.hskBand] = (hskCounts[e.hskBand] || 0) + 1;
    trackCounts[e.captionTrackType] = (trackCounts[e.captionTrackType] || 0) + 1;
    fpCounts[e.fingerprintSource] = (fpCounts[e.fingerprintSource] || 0) + 1;
    for (const t of e.topics) topicCounts[t] = (topicCounts[t] || 0) + 1;
  }

  console.log(`══════════════════════════════════════════════════════════════`);
  console.log(`✅ Live oEmbed HTTP 200: ${passed.length}/${entries.length} passed (${failed.length} failed)`);
  console.log(`   HSK Breakdown:   ${['HSK 1', 'HSK 2', 'HSK 3', 'HSK 4', 'HSK 5', 'HSK 6'].map((h) => `${h}=${hskCounts[h] || 0}`).join(' | ')}`);
  console.log(`   Caption Tracks:  manual_zh=${trackCounts.manual_zh} | auto_zh=${trackCounts.auto_zh}`);
  console.log(`   Fingerprints:    transcript=${fpCounts.transcript} | metadata_estimated=${fpCounts.metadata_estimated}`);
  console.log(`   Topics:          ${Object.entries(topicCounts).map(([k, v]) => `${k}=${v}`).join(' | ')}`);
  console.log(`══════════════════════════════════════════════════════════════\n`);

  if (failed.length > 0 && quarantine) {
    const quarantinedPayload = {
      quarantinedAt: new Date().toISOString(),
      entries: failed.map((f) => ({ videoId: f.entry.videoId, title: f.entry.title, reason: f.reason }))
    };
    fs.writeFileSync(QUARANTINE_PATH, JSON.stringify(quarantinedPayload, null, 2) + '\n', 'utf8');
    fs.writeFileSync(
      INDEX_PATH,
      JSON.stringify({ schemaVersion: 1, updatedAt: new Date().toISOString(), entries: passed }, null, 2) + '\n',
      'utf8'
    );
    console.log(`🧹 Quarantined ${failed.length} dead entries to ${path.relative(ROOT, QUARANTINE_PATH)}.`);
  }

  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('❌ Reverify fatal error:', err);
  process.exit(1);
});
