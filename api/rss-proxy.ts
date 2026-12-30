/**
 * PURPOSE: Phase 62 — Hardened Stateless Vercel Serverless Route (`GET /api/rss-proxy?url=...` or `?transcriptUrl=...`).
 * WHY THIS EXISTS: Safely fetches public HTTPS Mandarin podcast RSS 2.0 / Atom feeds and
 *                  Podcasting 2.0 `<podcast:transcript>` files, enforces strict private-network,
 *                  loopback, metadata, DNS, redirect, timeout (8s), and size (3 MB) protections,
 *                  and returns normalized JSON without exposing upstream stack traces.
 */

import { lookup as dnsLookup } from 'node:dns/promises';
import { decodeHtmlEntities } from '../js/engine/epubImporter.ts';
import { isBlockedIpAddress, validatePublicArticleUrl } from './article-extract.ts';
import type { VercelLikeRequest, VercelLikeResponse } from './youtube-inspect.ts';

const UPSTREAM_TIMEOUT_MS = 8000;
const MAX_FEED_BYTES = 3 * 1024 * 1024; // 3 MB
const MAX_TRANSCRIPT_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_REDIRECTS = 3;
const MAX_EPISODES = 80;

export interface ParsedPodcastEpisode {
  guid: string;
  title: string;
  audioUrl: string;
  durationSec?: number;
  pubDate?: string;
  description: string;
  transcriptUrl?: string;
  transcriptType?: string;
}

export interface ParsedPodcastFeed {
  feedUrl: string;
  title: string;
  author: string;
  description: string;
  artworkUrl?: string;
  language: string;
  episodes: ParsedPodcastEpisode[];
}

export type RssProxyFeedResult =
  | ({ ok: true } & ParsedPodcastFeed)
  | { ok: false; error: string; statusCode: number };

export type RssProxyTranscriptResult =
  | { ok: true; transcriptUrl: string; contentType: string; content: string }
  | { ok: false; error: string; statusCode: number };

export interface RssProxyOptions {
  fetchImpl?: typeof fetch;
  lookupIp?: (hostname: string) => Promise<string[]>;
  timeoutMs?: number;
}

export function validatePublicRssUrl(rawUrl: string) {
  return validatePublicArticleUrl(rawUrl);
}

function sanitizeMediaUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = decodeHtmlEntities(raw).trim();
  if (!trimmed || trimmed.length > 2048) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function stripCdata(raw: string): string {
  return raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1');
}

function cleanXmlText(raw: string, maxLen = 600): string {
  const withoutCdata = stripCdata(String(raw || ''));
  const withoutTags = withoutCdata
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  const decoded = decodeHtmlEntities(withoutTags);
  return decoded
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function extractTagContent(block: string, tagNames: string[]): string {
  for (let i = 0; i < tagNames.length; i++) {
    const escaped = tagNames[i].replace(':', '\\:');
    const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
    const match = block.match(re);
    if (match && match[1]) {
      return match[1];
    }
  }
  return '';
}

function parseAttributes(attrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(attrStr)) !== null) {
    const key = m[1].toLowerCase();
    attrs[key] = decodeHtmlEntities(m[2] ?? m[3] ?? '').trim();
  }
  return attrs;
}

export function parseItunesDuration(raw: string): number | undefined {
  const cleaned = cleanXmlText(raw, 40).trim();
  if (!cleaned) return undefined;

  if (/^\d+(?:\.\d+)?$/.test(cleaned)) {
    const sec = Math.round(Number(cleaned));
    return sec > 0 && sec < 86400 ? sec : undefined;
  }

  const parts = cleaned.split(':').map((p) => Number(p.trim()));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return undefined;
  if (parts.length === 2) {
    const sec = Math.round(parts[0] * 60 + parts[1]);
    return sec > 0 && sec < 86400 ? sec : undefined;
  }
  if (parts.length === 3) {
    const sec = Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]);
    return sec > 0 && sec < 86400 ? sec : undefined;
  }
  return undefined;
}

function extractPodcastTranscript(itemBlock: string): { url?: string; type?: string } {
  const re = /<podcast:transcript\b([^>]*)\/?>/gi;
  const candidates: Array<{ url: string; type: string; rank: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(itemBlock)) !== null) {
    const attrs = parseAttributes(m[1] || '');
    const url = sanitizeMediaUrl(attrs.url);
    if (!url) continue;
    const type = (attrs.type || '').toLowerCase();
    let rank = 1;
    if (type.includes('srt') || type.includes('subrip') || /\.srt(?:$|\?)/i.test(url)) {
      rank = 4;
    } else if (type.includes('vtt') || /\.vtt(?:$|\?)/i.test(url)) {
      rank = 3;
    } else if (type.includes('json') || type.includes('plain')) {
      rank = 2;
    }
    candidates.push({ url, type: type || 'text/vtt', rank });
  }
  if (candidates.length === 0) return {};
  candidates.sort((a, b) => b.rank - a.rank);
  return { url: candidates[0].url, type: candidates[0].type };
}

function extractAudioEnclosure(itemBlock: string): string | undefined {
  // RSS 2.0 <enclosure url="..." type="audio/..." />
  const encRe = /<enclosure\b([^>]*)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = encRe.exec(itemBlock)) !== null) {
    const attrs = parseAttributes(m[1] || '');
    const url = sanitizeMediaUrl(attrs.url);
    if (!url) continue;
    const type = (attrs.type || '').toLowerCase();
    if (!type || type.startsWith('audio/') || /\.(mp3|m4a|ogg|wav|aac|opus)(?:$|\?)/i.test(url)) {
      return url;
    }
  }

  // Atom <link rel="enclosure" href="..." type="audio/..." />
  const linkRe = /<link\b([^>]*)\/?>/gi;
  while ((m = linkRe.exec(itemBlock)) !== null) {
    const attrs = parseAttributes(m[1] || '');
    if ((attrs.rel || '').toLowerCase() !== 'enclosure') continue;
    const url = sanitizeMediaUrl(attrs.href);
    if (!url) continue;
    const type = (attrs.type || '').toLowerCase();
    if (!type || type.startsWith('audio/') || /\.(mp3|m4a|ogg|wav|aac|opus)(?:$|\?)/i.test(url)) {
      return url;
    }
  }

  // Media RSS <media:content url="..." type="audio/..." />
  const mediaRe = /<media:content\b([^>]*)\/?>/gi;
  while ((m = mediaRe.exec(itemBlock)) !== null) {
    const attrs = parseAttributes(m[1] || '');
    const url = sanitizeMediaUrl(attrs.url);
    if (!url) continue;
    const type = (attrs.type || '').toLowerCase();
    if (type.startsWith('audio/') || /\.(mp3|m4a|ogg|wav|aac|opus)(?:$|\?)/i.test(url)) {
      return url;
    }
  }

  return undefined;
}

/**
 * Pure, zero-DOM RSS 2.0 & Atom XML parser.
 * Rejects XXE / DOCTYPE entity expansions by ignoring DTD declarations cleanly.
 */
export function parsePodcastFeedXml(xmlText: string, feedUrl: string): ParsedPodcastFeed {
  const safeXml = String(xmlText || '')
    .replace(/^\uFEFF/, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const isAtom = /<feed\b/i.test(safeXml) && !/<channel\b/i.test(safeXml);

  // Extract channel/feed header before the first <item> or <entry>
  const firstEntryIdx = safeXml.search(isAtom ? /<entry\b/i : /<item\b/i);
  const headerXml = firstEntryIdx >= 0 ? safeXml.slice(0, firstEntryIdx) : safeXml;

  const title = cleanXmlText(extractTagContent(headerXml, ['title']), 180) || 'Mandarin Podcast';
  const author =
    cleanXmlText(
      extractTagContent(headerXml, ['itunes:author', 'dc:creator', 'author', 'managingEditor']),
      120
    ) ||
    cleanXmlText(extractTagContent(extractTagContent(headerXml, ['author']), ['name']), 120) ||
    '';
  const description = cleanXmlText(
    extractTagContent(headerXml, ['description', 'subtitle', 'itunes:summary', 'tagline']),
    500
  );
  const language =
    cleanXmlText(extractTagContent(headerXml, ['language']), 32) || 'zh';

  // Artwork URL (<itunes:image href="...">, <image><url>, or Atom <logo>/<icon>)
  let artworkUrl: string | undefined;
  const itunesImgMatch = headerXml.match(/<itunes:image\b([^>]*)\/?>/i);
  if (itunesImgMatch) {
    artworkUrl = sanitizeMediaUrl(parseAttributes(itunesImgMatch[1] || '').href);
  }
  if (!artworkUrl) {
    const imgBlock = extractTagContent(headerXml, ['image']);
    if (imgBlock) {
      artworkUrl = sanitizeMediaUrl(cleanXmlText(extractTagContent(imgBlock, ['url']), 1000));
    }
  }
  if (!artworkUrl) {
    artworkUrl = sanitizeMediaUrl(cleanXmlText(extractTagContent(headerXml, ['logo', 'icon']), 1000));
  }

  // Extract episodes
  const itemRe = isAtom ? /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi : /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  const episodes: ParsedPodcastEpisode[] = [];
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = itemRe.exec(safeXml)) !== null && episodes.length < MAX_EPISODES) {
    const block = match[1] || '';
    const audioUrl = extractAudioEnclosure(block);
    if (!audioUrl) continue;

    idx += 1;
    const epTitle = cleanXmlText(extractTagContent(block, ['title']), 180) || `Episode ${idx}`;
    const rawGuid = cleanXmlText(extractTagContent(block, ['guid', 'id']), 240);
    const guid = rawGuid || `${feedUrl}#ep-${idx}`;
    const pubDateRaw = cleanXmlText(
      extractTagContent(block, ['pubDate', 'published', 'updated', 'dc:date']),
      64
    );
    const durationSec = parseItunesDuration(extractTagContent(block, ['itunes:duration', 'duration']));
    const epDesc = cleanXmlText(
      extractTagContent(block, ['content:encoded', 'description', 'itunes:summary', 'summary', 'content']),
      4000
    );
    const transcript = extractPodcastTranscript(block);

    episodes.push({
      guid,
      title: epTitle,
      audioUrl,
      durationSec,
      pubDate: pubDateRaw || undefined,
      description: epDesc,
      transcriptUrl: transcript.url,
      transcriptType: transcript.type
    });
  }

  return {
    feedUrl,
    title,
    author,
    description,
    artworkUrl,
    language,
    episodes
  };
}

async function defaultLookupIp(hostname: string): Promise<string[]> {
  try {
    const records = await dnsLookup(hostname, { all: true });
    return records.map((r) => r.address);
  } catch {
    return [];
  }
}

async function readBodyCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error('RESPONSE_TOO_LARGE');
    }
    return text;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // Ignore cancel error
          }
          throw new Error('RESPONSE_TOO_LARGE');
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    merged.set(chunks[i], offset);
    offset += chunks[i].byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

async function fetchSafePublicText(
  rawUrl: string,
  maxBytes: number,
  acceptHeader: string,
  options: RssProxyOptions = {}
): Promise<
  | { ok: true; finalUrl: string; contentType: string; text: string }
  | { ok: false; error: string; statusCode: number }
> {
  const initialCheck = validatePublicRssUrl(rawUrl);
  if (!initialCheck.ok) {
    return {
      ok: false,
      error: (initialCheck as { ok: false; error: string }).error,
      statusCode: 400
    };
  }

  const fetchImpl = options.fetchImpl || fetch;
  const lookupFn = options.lookupIp || defaultLookupIp;
  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : UPSTREAM_TIMEOUT_MS;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let currentUrl = initialCheck.url;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const resolvedIps = await lookupFn(currentUrl.hostname);
      for (let i = 0; i < resolvedIps.length; i++) {
        if (isBlockedIpAddress(resolvedIps[i])) {
          return {
            ok: false,
            error: 'Target address resolved to a restricted network range.',
            statusCode: 400
          };
        }
      }

      const res = await fetchImpl(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Accept: acceptHeader,
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.7',
          'User-Agent': 'LinguaPlayPodcast/1.2 (+https://linguaplay.vercel.app)'
        },
        signal: controller.signal
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers?.get?.('location') || '';
        if (!location || hop === MAX_REDIRECTS) {
          return {
            ok: false,
            error: 'This feed redirected too many times.',
            statusCode: 502
          };
        }
        let nextResolved: string;
        try {
          nextResolved = new URL(location, currentUrl).toString();
        } catch {
          return { ok: false, error: 'Invalid redirect URL.', statusCode: 400 };
        }
        const redirectCheck = validatePublicRssUrl(nextResolved);
        if (!redirectCheck.ok) {
          return {
            ok: false,
            error: (redirectCheck as { ok: false; error: string }).error,
            statusCode: 400
          };
        }
        currentUrl = redirectCheck.url;
        continue;
      }

      if (!res.ok) {
        return {
          ok: false,
          error: 'Unable to fetch this RSS resource right now.',
          statusCode: res.status === 404 ? 404 : 502
        };
      }

      const contentLen = Number(res.headers?.get?.('content-length') || 0);
      if (Number.isFinite(contentLen) && contentLen > maxBytes) {
        return {
          ok: false,
          error: 'This feed or transcript exceeds the size limit.',
          statusCode: 413
        };
      }

      const text = await readBodyCapped(res, maxBytes);
      return {
        ok: true,
        finalUrl: currentUrl.toString(),
        contentType: res.headers?.get?.('content-type') || 'text/plain; charset=utf-8',
        text
      };
    }

    return { ok: false, error: 'Unable to follow feed redirects.', statusCode: 502 };
  } catch (err) {
    if (err instanceof Error && err.message === 'RESPONSE_TOO_LARGE') {
      return { ok: false, error: 'This feed or transcript exceeds the size limit.', statusCode: 413 };
    }
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      error: isAbort ? 'Fetching this feed timed out.' : 'Unable to reach this podcast feed right now.',
      statusCode: isAbort ? 504 : 502
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchAndParsePodcastFeed(
  rawFeedUrl: string,
  options: RssProxyOptions = {}
): Promise<RssProxyFeedResult> {
  const fetched = await fetchSafePublicText(
    rawFeedUrl,
    MAX_FEED_BYTES,
    'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.1',
    options
  );
  if (!fetched.ok) {
    const failed = fetched as { ok: false; error: string; statusCode: number };
    return failed;
  }

  if (!/<(rss|feed|channel)\b/i.test(fetched.text)) {
    return {
      ok: false,
      error: 'The provided link did not return a valid RSS or Atom podcast feed.',
      statusCode: 422
    };
  }

  const parsed = parsePodcastFeedXml(fetched.text, fetched.finalUrl);
  if (parsed.episodes.length === 0) {
    return {
      ok: false,
      error: 'No playable audio episodes were found in this podcast feed.',
      statusCode: 422
    };
  }

  return { ok: true, ...parsed };
}

export async function fetchPodcastTranscript(
  rawTranscriptUrl: string,
  options: RssProxyOptions = {}
): Promise<RssProxyTranscriptResult> {
  const fetched = await fetchSafePublicText(
    rawTranscriptUrl,
    MAX_TRANSCRIPT_BYTES,
    'text/vtt, application/x-subrip, text/plain, application/json;q=0.8, */*;q=0.1',
    options
  );
  if (!fetched.ok) {
    const failed = fetched as { ok: false; error: string; statusCode: number };
    return failed;
  }

  return {
    ok: true,
    transcriptUrl: fetched.finalUrl,
    contentType: fetched.contentType,
    content: fetched.text
  };
}

function extractQueryParam(req: VercelLikeRequest, key: string): string {
  const fromQuery = req.query?.[key];
  if (typeof fromQuery === 'string') return fromQuery.trim();
  if (Array.isArray(fromQuery) && typeof fromQuery[0] === 'string') return fromQuery[0].trim();

  if (typeof req.url === 'string' && req.url.includes('?')) {
    try {
      const parsed = new URL(req.url, 'https://localhost');
      return (parsed.searchParams.get(key) || '').trim();
    } catch {
      return '';
    }
  }
  return '';
}

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
): Promise<void> {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  try {
    if (req.method && req.method.toUpperCase() !== 'GET') {
      res.setHeader('Allow', 'GET');
      res.setHeader('Cache-Control', 'no-store');
      res.status(405).json({ ok: false, error: 'Method not allowed. Use GET.' });
      return;
    }

    const transcriptUrl = extractQueryParam(req, 'transcriptUrl');
    if (transcriptUrl) {
      const trRes = await fetchPodcastTranscript(transcriptUrl);
      if (!trRes.ok) {
        const failed = trRes as { ok: false; error: string; statusCode: number };
        res.setHeader('Cache-Control', 'no-store');
        res.status(failed.statusCode).json({ ok: false, error: failed.error });
        return;
      }
      res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=1800');
      res.status(200).json(trRes);
      return;
    }

    const feedUrl = extractQueryParam(req, 'url');
    const result = await fetchAndParsePodcastFeed(feedUrl);
    if (!result.ok) {
      const failed = result as { ok: false; error: string; statusCode: number };
      res.setHeader('Cache-Control', 'no-store');
      res.status(failed.statusCode).json({ ok: false, error: failed.error });
      return;
    }

    res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=1800');
    res.status(200).json(result);
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({
      ok: false,
      error: 'Unable to load podcast feed right now.'
    });
  }
}
