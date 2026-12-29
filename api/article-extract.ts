/**
 * PURPOSE: Phase 61 — Hardened Stateless Vercel Serverless Route (`GET /api/article-extract?url=...`).
 * WHY THIS EXISTS: Safely fetches a public HTTPS Mandarin web article, enforces strict
 *                  private-network/loopback/metadata protections + redirect re-validation +
 *                  8s timeout + 2MB cap, strips scripts/chrome, and returns clean paragraphs.
 */

import { lookup as dnsLookup } from 'node:dns/promises';
import { decodeHtmlEntities } from '../js/engine/epubImporter.ts';
import { extractHanziChars } from '../js/engine/sharedUtils.ts';
import type { VercelLikeRequest, VercelLikeResponse } from './youtube-inspect.ts';

const UPSTREAM_TIMEOUT_MS = 8000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_REDIRECTS = 3;

export interface ArticleExtractSuccess {
  ok: true;
  title: string;
  sourceUrl: string;
  paragraphs: string[];
  hanziCount: number;
}

export interface ArticleExtractError {
  ok: false;
  error: string;
  statusCode: number;
}

export type ArticleExtractResult = ArticleExtractSuccess | ArticleExtractError;

/**
 * Checks whether an IPv4 dotted-quad string falls in loopback, private, link-local,
 * carrier-grade NAT, multicast, or unspecified space.
 */
export function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = nums;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 192 && b === 0) return true; // IETF protocol / TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmark
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

/**
 * Checks whether an IPv6 address (brackets optional) is loopback, unique-local, link-local,
 * unspecified, or IPv4-mapped private/loopback.
 */
export function isBlockedIpv6(rawIp: string): boolean {
  const ip = rawIp.replace(/^\[|\]$/g, '').toLowerCase();
  if (!ip.includes(':')) return false;
  if (ip === '::' || ip === '::1') return true;
  if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // Unique local fc00::/7
  if (/^fe[89ab]/i.test(ip)) return true; // Link-local fe80::/10
  if (ip.startsWith('ff')) return true; // Multicast

  const v4Mapped = ip.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (v4Mapped) {
    return isBlockedIpv4(v4Mapped[1]);
  }
  const v4HexMapped = ip.match(/::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (v4HexMapped) {
    const hi = parseInt(v4HexMapped[1], 16);
    const lo = parseInt(v4HexMapped[2], 16);
    const dotted = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
    return isBlockedIpv4(dotted);
  }
  return false;
}

export function isBlockedIpAddress(address: string): boolean {
  const trimmed = address.trim().replace(/^\[|\]$/g, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(trimmed)) {
    return isBlockedIpv4(trimmed);
  }
  if (trimmed.includes(':')) {
    return isBlockedIpv6(trimmed);
  }
  return false;
}

/**
 * Strictly validates that a user-supplied URL is a public HTTPS address safe for
 * server-side fetch (blocks localhost, private networks, link-local metadata, non-HTTPS,
 * embedded credentials, and non-443 ports).
 */
export function validatePublicArticleUrl(
  rawUrl: string
): { ok: true; url: URL } | { ok: false; error: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.length > 2048) {
    return { ok: false, error: 'Provide a valid HTTPS article URL.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid URL format. Expected an https:// article link.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only public https:// article URLs are supported.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URLs with embedded credentials are not allowed.' };
  }

  if (parsed.port && parsed.port !== '443') {
    return { ok: false, error: 'Only standard HTTPS port 443 is supported.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || !host.includes('.')) {
    return { ok: false, error: 'Local or unqualified hostnames are not allowed.' };
  }

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa') ||
    host.endsWith('.localdomain')
  ) {
    return { ok: false, error: 'Local network addresses are not allowed.' };
  }

  // Block integer/hex/octal IP tricks (e.g. 2130706433, 0x7f000001, 0177.0.0.1)
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) {
    return { ok: false, error: 'Direct numeric IP hosts are not allowed.' };
  }
  if (/^[\d.]+$/.test(host)) {
    if (isBlockedIpv4(host)) {
      return { ok: false, error: 'Private or loopback IP addresses are not allowed.' };
    }
  }
  if (host.includes(':') || parsed.hostname.startsWith('[')) {
    if (isBlockedIpv6(parsed.hostname)) {
      return { ok: false, error: 'Private or loopback IPv6 addresses are not allowed.' };
    }
  }

  return { ok: true, url: parsed };
}

/**
 * Pure HTML article extractor (zero DOM): strips scripts/styles/nav/footer/aside,
 * prefers <article> or <main> content, and returns clean plain-text paragraphs.
 */
export function extractCleanArticleFromHtml(
  html: string,
  fallbackUrl: string
): { title: string; paragraphs: string[]; hanziCount: number } {
  const ogTitle = html.match(
    /<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["'][^>]*>/i
  );
  const titleTag = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const h1Tag = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);

  const rawTitle = ogTitle?.[1] || h1Tag?.[1] || titleTag?.[1] || fallbackUrl;
  const title =
    decodeHtmlEntities(rawTitle.replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180) || 'Web Article';

  // Prefer <article> or <main>, else fall back to <body>
  const articleMatch = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);

  const region = articleMatch?.[1] || mainMatch?.[1] || bodyMatch?.[1] || html;
  const stripped = region
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(
      /<(script|style|noscript|svg|nav|footer|aside|header|form|button|iframe|figure|figcaption)\b[^>]*>[\s\S]*?<\/\1>/gi,
      '\n'
    );

  // Extract paragraph & heading blocks first for clean editorial cadence
  const blockMatches = stripped.match(/<(p|h[1-4]|blockquote|li)\b[^>]*>[\s\S]*?<\/\1>/gi) || [];
  let paragraphs: string[] = [];

  if (blockMatches.length > 0) {
    for (let i = 0; i < blockMatches.length; i++) {
      const text = decodeHtmlEntities(blockMatches[i].replace(/<[^>]+>/g, ' '))
        .replace(/[ \t\u00a0]+/g, ' ')
        .trim();
      if (text.length >= 6) {
        paragraphs.push(text);
      }
    }
  } else {
    const plain = decodeHtmlEntities(
      stripped
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(div|section|p)>/gi, '\n\n')
        .replace(/<[^>]+>/g, '')
    );
    paragraphs = plain
      .split(/\n{2,}/)
      .map((p) => p.replace(/[ \t\u00a0]+/g, ' ').trim())
      .filter((p) => p.length >= 6);
  }

  // Dedupe consecutive identical lines and drop duplicate page title if repeated first
  const deduped: string[] = [];
  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i];
    if (i === 0 && p === title && paragraphs.length > 1) continue;
    if (deduped.length === 0 || deduped[deduped.length - 1] !== p) {
      deduped.push(p);
    }
  }

  let hanziCount = 0;
  for (let i = 0; i < deduped.length; i++) {
    hanziCount += extractHanziChars(deduped[i]).length;
  }

  return {
    title,
    paragraphs: deduped.slice(0, 400),
    hanziCount
  };
}

async function readBodyCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = await res.text();
    if (text.length > maxBytes) {
      throw new Error('Article exceeds 2 MB limit.');
    }
    return text;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel();
          throw new Error('Article exceeds 2 MB limit.');
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    combined.set(chunks[i], offset);
    offset += chunks[i].byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(combined);
}

export interface ExtractArticleOptions {
  fetchImpl?: typeof fetch;
  lookupIp?: (hostname: string) => Promise<string[]>;
  timeoutMs?: number;
}

async function defaultLookupIp(hostname: string): Promise<string[]> {
  try {
    const records = await dnsLookup(hostname, { all: true });
    return records.map((r) => r.address);
  } catch {
    return [];
  }
}

export async function extractWebArticle(
  rawUrl: string,
  options: ExtractArticleOptions = {}
): Promise<ArticleExtractResult> {
  const initialCheck = validatePublicArticleUrl(rawUrl);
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
      // Verify resolved DNS addresses are never private/loopback/metadata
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
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.7',
          'User-Agent': 'LinguaPlayReader/1.1 (+https://linguaplay.vercel.app)'
        },
        signal: controller.signal
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers?.get?.('location') || '';
        if (!location || hop === MAX_REDIRECTS) {
          return {
            ok: false,
            error: 'This article redirected too many times. Copy and paste the article text instead.',
            statusCode: 502
          };
        }
        let nextResolved: string;
        try {
          nextResolved = new URL(location, currentUrl).toString();
        } catch {
          return { ok: false, error: 'Invalid redirect URL.', statusCode: 400 };
        }
        const redirectCheck = validatePublicArticleUrl(nextResolved);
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

      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          error: 'This site blocked automated access (paywall or 403). Paste the article text directly instead.',
          statusCode: 403
        };
      }

      if (!res.ok) {
        return {
          ok: false,
          error: 'Unable to fetch that webpage right now. Try pasting the article text directly.',
          statusCode: 502
        };
      }

      const contentLen = Number(res.headers?.get?.('content-length') || 0);
      if (Number.isFinite(contentLen) && contentLen > MAX_RESPONSE_BYTES) {
        return {
          ok: false,
          error: 'This webpage is too large (> 2 MB). Paste the main article text instead.',
          statusCode: 413
        };
      }

      const html = await readBodyCapped(res, MAX_RESPONSE_BYTES);
      const extracted = extractCleanArticleFromHtml(html, currentUrl.toString());
      if (extracted.paragraphs.length === 0) {
        return {
          ok: false,
          error: 'No readable article text was detected on that page. Try pasting the text manually.',
          statusCode: 422
        };
      }

      return {
        ok: true,
        title: extracted.title,
        sourceUrl: currentUrl.toString(),
        paragraphs: extracted.paragraphs,
        hanziCount: extracted.hanziCount
      };
    }

    return {
      ok: false,
      error: 'Unable to follow article link. Paste the article text directly instead.',
      statusCode: 502
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      error: isAbort
        ? 'Fetching this article timed out. Paste the article text directly instead.'
        : 'Unable to reach that webpage right now. Paste the article text directly instead.',
      statusCode: isAbort ? 504 : 502
    };
  } finally {
    clearTimeout(timer);
  }
}

function extractQueryUrl(req: VercelLikeRequest): string {
  const fromQuery = req.query?.url;
  if (typeof fromQuery === 'string') return fromQuery.trim();
  if (Array.isArray(fromQuery) && typeof fromQuery[0] === 'string') return fromQuery[0].trim();

  if (typeof req.url === 'string' && req.url.includes('?')) {
    try {
      const parsed = new URL(req.url, 'https://localhost');
      return (parsed.searchParams.get('url') || '').trim();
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

    const rawUrl = extractQueryUrl(req);
    const result = await extractWebArticle(rawUrl);
    if (!result.ok) {
      const failed = result as ArticleExtractError;
      res.setHeader('Cache-Control', 'no-store');
      res.status(failed.statusCode).json({ ok: false, error: failed.error });
      return;
    }

    res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=3600');
    res.status(200).json(result);
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({
      ok: false,
      error: 'Unable to extract article right now. Paste the article text directly instead.'
    });
  }
}
