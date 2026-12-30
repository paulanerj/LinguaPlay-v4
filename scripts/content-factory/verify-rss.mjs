#!/usr/bin/env node
/**
 * LinguaPlay Phase 62 — Podcast RSS Directory Live Verifier
 *
 * Verifies every feed in public/data/podcast-directory.json:
 *  - HTTPS URL + valid schema fields
 *  - Live HTTP 200 response within 10s
 *  - Valid RSS 2.0 (<rss>/<channel>) or Atom (<feed>) XML
 *  - At least 1 episode with a playable audio <enclosure> URL
 *  - Size <= 3 MB (matching /api/rss-proxy safety cap)
 */

import fs from 'node:fs';
import path from 'node:path';

const DIRECTORY_PATH = path.resolve(process.cwd(), 'public/data/podcast-directory.json');
const MAX_FEED_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 10_000;

async function readUpTo(response, maxBytes) {
  if (!response.body) {
    const text = await response.text();
    const bytes = Buffer.byteLength(text, 'utf8');
    if (bytes > maxBytes) {
      throw new Error(`Feed exceeds ${maxBytes} bytes (${bytes} bytes)`);
    }
    return { text, bytes };
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        // Ignore cancel errors
      }
      throw new Error(`Feed exceeds ${maxBytes} bytes (> ${total} bytes)`);
    }
    chunks.push(Buffer.from(value));
  }

  const buf = Buffer.concat(chunks, total);
  return { text: buf.toString('utf8'), bytes: total };
}

function countAudioEnclosures(xml) {
  const enclosureMatches = xml.match(/<enclosure\b[^>]*\burl\s*=\s*["']https?:\/\/[^"']+["'][^>]*>/gi) || [];
  const atomEnclosureMatches =
    xml.match(/<link\b[^>]*\brel\s*=\s*["']enclosure["'][^>]*\bhref\s*=\s*["']https?:\/\/[^"']+["'][^>]*>/gi) || [];
  const mediaMatches = xml.match(/<media:content\b[^>]*\burl\s*=\s*["']https?:\/\/[^"']+["'][^>]*>/gi) || [];
  return enclosureMatches.length + atomEnclosureMatches.length + mediaMatches.length;
}

function countTranscriptTags(xml) {
  const matches = xml.match(/<podcast:transcript\b[^>]*\burl\s*=\s*["']https?:\/\/[^"']+["'][^>]*>/gi) || [];
  return matches.length;
}

async function verifyEntry(entry) {
  const errors = [];
  for (const field of ['id', 'title', 'author', 'hskBand', 'category', 'description', 'feedUrl']) {
    if (!entry[field] || typeof entry[field] !== 'string') {
      errors.push(`Missing required field "${field}"`);
    }
  }
  if (!entry.feedUrl || !entry.feedUrl.startsWith('https://')) {
    errors.push('feedUrl must use https://');
  }
  if (errors.length > 0) {
    return { entry, ok: false, errors };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(entry.feedUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'LinguaPlay-PodcastVerifier/1.2',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
      },
    });

    if (!res.ok) {
      errors.push(`HTTP ${res.status}`);
      return { entry, ok: false, errors };
    }

    const { text, bytes } = await readUpTo(res, MAX_FEED_BYTES);
    const isXmlFeed = /<(rss|feed|rdf:rdf)\b/i.test(text) && /<(channel|entry)\b/i.test(text);
    if (!isXmlFeed) {
      errors.push('Response is not valid RSS/Atom XML');
      return { entry, ok: false, errors };
    }

    const enclosureCount = countAudioEnclosures(text);
    if (enclosureCount < 1) {
      errors.push('No playable audio <enclosure> found');
      return { entry, ok: false, errors };
    }

    const transcriptCount = countTranscriptTags(text);
    return {
      entry,
      ok: true,
      bytes,
      enclosureCount,
      transcriptCount,
      errors: [],
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    errors.push(message);
    return { entry, ok: false, errors };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  if (!fs.existsSync(DIRECTORY_PATH)) {
    console.error(`Missing ${DIRECTORY_PATH}`);
    process.exit(1);
  }

  const entries = JSON.parse(fs.readFileSync(DIRECTORY_PATH, 'utf8'));
  if (!Array.isArray(entries) || entries.length < 10) {
    console.error(`Expected >= 10 podcast directory entries, found ${Array.isArray(entries) ? entries.length : 'non-array'}`);
    process.exit(1);
  }

  const seenIds = new Set();
  const seenUrls = new Set();
  for (const entry of entries) {
    if (seenIds.has(entry.id)) {
      console.error(`Duplicate id: ${entry.id}`);
      process.exit(1);
    }
    if (seenUrls.has(entry.feedUrl)) {
      console.error(`Duplicate feedUrl: ${entry.feedUrl}`);
      process.exit(1);
    }
    seenIds.add(entry.id);
    seenUrls.add(entry.feedUrl);
  }

  console.log(`Verifying ${entries.length} Mandarin podcast RSS feeds...`);
  const results = await Promise.all(entries.map((entry) => verifyEntry(entry)));

  let passed = 0;
  let failed = 0;
  for (const r of results) {
    if (r.ok) {
      passed += 1;
      const kb = (r.bytes / 1024).toFixed(1);
      console.log(
        `  [OK] ${r.entry.id} (${r.entry.hskBand}) — ${r.enclosureCount} audio eps, ${r.transcriptCount} <podcast:transcript>, ${kb} KB`
      );
    } else {
      failed += 1;
      console.error(`  [FAIL] ${r.entry.id} (${r.entry.feedUrl}): ${r.errors.join('; ')}`);
    }
  }

  console.log(`\nPodcast RSS Verification Summary: ${passed}/${entries.length} live HTTP 200.`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
