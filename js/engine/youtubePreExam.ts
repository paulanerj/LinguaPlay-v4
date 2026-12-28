/**
 * PURPOSE: Phase 58A + 58B — Zero-DOM Live YouTube Embeddability Pre-Check & CaptionFetchProvider.
 * WHY THIS EXISTS: Verifies whether a pasted YouTube link is live and embeddable via YouTube's
 *                  public oEmbed endpoint (with timeout + offline fallback) before creating a
 *                  lesson, and provides the Vercel serverless CaptionFetchProvider
 *                  (/api/youtube-inspect) with clean abort-on-change and graceful fallback.
 */

import { buildYouTubeThumbnailUrl, isValidYouTubeVideoId, parseYouTubeUrl } from './youtubeUrlParser.ts';

export type YouTubeEmbedStatus = 'ok' | 'blocked' | 'offline';

export interface YouTubePreExamResult {
  embeddable: YouTubeEmbedStatus;
  videoId: string;
  title?: string;
  authorName?: string;
  thumbnailUrl?: string;
  statusCode?: number;
  reason?: string;
}

export interface YouTubePreExamOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface CaptionFetchResult {
  srtText: string;
  language: string;
  source: 'youtube-manual' | 'youtube-auto' | 'custom-provider';
  captionSource?: 'manual-zh' | 'auto-zh';
  hasEnglishTrack?: boolean;
  title?: string;
  authorName?: string;
  embeddable?: boolean;
  durationSec?: number;
  availableLanguages?: string[];
}

/**
 * Extensible caption provider seam implemented by vercelCaptionFetchProvider in Phase 58B.
 */
export interface CaptionFetchProvider {
  readonly name: string;
  fetchCaptions(videoId: string, signal?: AbortSignal): Promise<CaptionFetchResult | null>;
}

export const noopCaptionFetchProvider: CaptionFetchProvider = {
  name: 'noop-phase58a',
  async fetchCaptions(): Promise<CaptionFetchResult | null> {
    return null;
  }
};

export interface VercelCaptionProviderOptions {
  endpoint?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface InspectApiPayload {
  ok?: boolean;
  videoId?: string;
  title?: string | null;
  authorName?: string | null;
  embeddable?: boolean;
  captionSource?: 'manual-zh' | 'auto-zh' | 'none';
  hasEnglishTrack?: boolean;
  srt?: string | null;
  availableLanguages?: string[];
}

/**
 * Creates a stateless client CaptionFetchProvider backed by Vercel's `/api/youtube-inspect?v=<id>`.
 * Degrades cleanly to `null` (zero console errors) when offline, aborted, on 404/static preview,
 * or when a video has no Mandarin caption tracks.
 */
export function createVercelCaptionFetchProvider(
  options: VercelCaptionProviderOptions = {}
): CaptionFetchProvider {
  const endpoint = options.endpoint || '/api/youtube-inspect';
  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0 ? options.timeoutMs : 8500;

  return {
    name: 'vercel-youtube-inspect',
    async fetchCaptions(videoId: string, externalSignal?: AbortSignal): Promise<CaptionFetchResult | null> {
      const cleanId = String(videoId || '').trim();
      if (!isValidYouTubeVideoId(cleanId)) return null;
      if (externalSignal?.aborted) return null;

      const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch : undefined);
      if (!fetchImpl) return null;

      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      const onExternalAbort = () => controller?.abort();

      if (externalSignal && controller) {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }

      try {
        const url = `${endpoint}?v=${encodeURIComponent(cleanId)}`;
        const res = await fetchImpl(url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller?.signal || externalSignal
        });

        if (!res.ok) return null;

        // Guard against static dev/preview SPA fallback returning 200 text/html
        const contentType = res.headers?.get?.('content-type') || '';
        if (contentType && !/application\/json|\+json/i.test(contentType)) {
          return null;
        }

        const data = (await res.json()) as InspectApiPayload;
        if (!data || data.ok !== true) return null;
        if (data.captionSource !== 'manual-zh' && data.captionSource !== 'auto-zh') {
          return null;
        }
        const srtText = typeof data.srt === 'string' ? data.srt.trim() : '';
        if (!srtText) return null;

        return {
          srtText,
          language: 'zh',
          source: data.captionSource === 'manual-zh' ? 'youtube-manual' : 'youtube-auto',
          captionSource: data.captionSource,
          hasEnglishTrack: Boolean(data.hasEnglishTrack),
          title: typeof data.title === 'string' && data.title.trim() ? data.title.trim() : undefined,
          authorName:
            typeof data.authorName === 'string' && data.authorName.trim()
              ? data.authorName.trim()
              : undefined,
          embeddable: typeof data.embeddable === 'boolean' ? data.embeddable : undefined,
          availableLanguages: Array.isArray(data.availableLanguages)
            ? data.availableLanguages.filter((l): l is string => typeof l === 'string')
            : undefined
        };
      } catch {
        return null;
      } finally {
        if (timer) clearTimeout(timer);
        if (externalSignal && controller) {
          externalSignal.removeEventListener('abort', onExternalAbort);
        }
      }
    }
  };
}

export const vercelCaptionFetchProvider: CaptionFetchProvider = createVercelCaptionFetchProvider();

let activeCaptionFetchProvider: CaptionFetchProvider = noopCaptionFetchProvider;

export function getCaptionFetchProvider(): CaptionFetchProvider {
  return activeCaptionFetchProvider;
}

export function setCaptionFetchProvider(provider: CaptionFetchProvider | null): void {
  activeCaptionFetchProvider = provider || noopCaptionFetchProvider;
}

/**
 * Builds the canonical YouTube oEmbed endpoint URL for a validated 11-character video ID.
 */
export function buildYouTubeOEmbedUrl(videoId: string): string {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  return `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
}

/**
 * Checks live YouTube embeddability and metadata via public oEmbed JSON.
 * Handles 200 OK, 401/403/404 blocked/private videos, and offline/timeout fallbacks cleanly.
 */
export async function checkYouTubeEmbeddability(
  rawUrlOrId: string,
  options: YouTubePreExamOptions = {}
): Promise<YouTubePreExamResult> {
  const trimmed = String(rawUrlOrId || '').trim();
  const parsed = parseYouTubeUrl(trimmed);
  const videoId = parsed?.videoId || (isValidYouTubeVideoId(trimmed) ? trimmed : '');

  if (!videoId) {
    return {
      embeddable: 'blocked',
      videoId: '',
      reason: 'Invalid YouTube URL or 11-character video ID.'
    };
  }

  const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchImpl) {
    return {
      embeddable: 'offline',
      videoId,
      thumbnailUrl: buildYouTubeThumbnailUrl(videoId),
      reason: 'Offline — embed check skipped.'
    };
  }

  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0 ? options.timeoutMs : 4500;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetchImpl(buildYouTubeOEmbedUrl(videoId), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller?.signal
    });

    if (res.ok) {
      let data: Record<string, unknown> = {};
      try {
        data = (await res.json()) as Record<string, unknown>;
      } catch {
        data = {};
      }
      const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : undefined;
      const authorName =
        typeof data.author_name === 'string' && data.author_name.trim()
          ? data.author_name.trim()
          : undefined;
      const thumbnailUrl =
        typeof data.thumbnail_url === 'string' && data.thumbnail_url.trim()
          ? data.thumbnail_url.trim()
          : buildYouTubeThumbnailUrl(videoId);

      return {
        embeddable: 'ok',
        videoId,
        title,
        authorName,
        thumbnailUrl,
        statusCode: res.status
      };
    }

    if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 400) {
      return {
        embeddable: 'blocked',
        videoId,
        statusCode: res.status,
        reason:
          res.status === 404
            ? 'Video unavailable or private — choose another video.'
            : 'Embed unavailable — choose another video.'
      };
    }

    return {
      embeddable: 'offline',
      videoId,
      thumbnailUrl: buildYouTubeThumbnailUrl(videoId),
      statusCode: res.status,
      reason: 'Offline — embed check skipped.'
    };
  } catch {
    return {
      embeddable: 'offline',
      videoId,
      thumbnailUrl: buildYouTubeThumbnailUrl(videoId),
      reason: 'Offline — embed check skipped.'
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
