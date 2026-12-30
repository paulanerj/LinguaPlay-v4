/**
 * PURPOSE: Phase 64 — Multi-Platform Streaming Site Adapter Registry & Read-Only Cue Observer.
 * WHY THIS EXISTS: Matches hostnames across all 20 Tier 1 streaming sites plus a Tier 2 universal
 *                  HTML5 <video> fallback, observing live DOM subtitles and WebVTT textTracks
 *                  strictly read-only without interfering with DRM or host site CSS.
 */

import { TIER1_PLATFORM_CONFIGS } from './platformConfigs.ts';
import type {
  ObservedCue,
  StreamingPlatformConfig,
  StreamingSiteAdapter
} from './types.ts';

export const COMPANION_SHADOW_HOST_ID = 'linguaplay-companion-root';

const HANZI_RE = /[\u3400-\u9fff]/;

/**
 * Matches a hostname (+ optional pathname) against strict host patterns:
 *   - "netflix.com" -> exact match
 *   - "*.netflix.com" -> subdomain match (e.g. "www.netflix.com", never "evilnetflix.com")
 *   - "jellyfin.*" -> self-hosted subdomain/TLD prefix match (e.g. "jellyfin.local", "jellyfin.myhome.net")
 *   - "amazon.com/gp/video" -> exact host + pathname prefix match
 */
export function matchesHostPattern(
  rawHostname: string,
  rawPathname = '/',
  pattern = ''
): boolean {
  const hostname = rawHostname.trim().toLowerCase().replace(/\.$/, '');
  const pathname = (rawPathname || '/').trim().toLowerCase();
  const normalizedPattern = pattern.trim().toLowerCase();
  if (!hostname || !normalizedPattern) return false;

  const slashIdx = normalizedPattern.indexOf('/');
  const hostRule = slashIdx >= 0 ? normalizedPattern.slice(0, slashIdx) : normalizedPattern;
  const pathRule = slashIdx >= 0 ? normalizedPattern.slice(slashIdx) : '';

  if (pathRule && !pathname.startsWith(pathRule)) {
    return false;
  }

  if (hostRule.startsWith('*.')) {
    const suffix = hostRule.slice(2);
    return hostname === suffix || hostname.endsWith(`.${suffix}`);
  }

  if (hostRule.endsWith('.*')) {
    const prefix = hostRule.slice(0, -2);
    return hostname.startsWith(`${prefix}.`);
  }

  return hostname === hostRule;
}

/**
 * Normalizes cue text by collapsing redundant whitespace and stripping WebVTT formatting tags.
 */
export function cleanObservedCueText(raw: string): string {
  return String(raw || '')
    .replace(/<\/?[^>]+>/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/**
 * Selects the primary visible HTML5 <video> element on the page.
 */
export function findBestVideoElement(
  root: Document | ParentNode = document,
  selector = 'video'
): HTMLVideoElement | null {
  const videos = Array.from(root.querySelectorAll<HTMLVideoElement>(selector));
  if (videos.length === 0) return null;
  if (videos.length === 1) return videos[0];

  let best: HTMLVideoElement = videos[0];
  let bestScore = -1;

  for (let i = 0; i < videos.length; i++) {
    const v = videos[i];
    const rect = v.getBoundingClientRect ? v.getBoundingClientRect() : { width: 0, height: 0 };
    const area = Math.max(0, rect.width * rect.height);
    const playingBonus = !v.paused && v.readyState > 1 ? 1_000_000 : 0;
    const score = playingBonus + area + (v.readyState > 0 ? 1000 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = v;
    }
  }
  return best;
}

/**
 * Reads combined visible subtitle text from a platform's DOM selectors while excluding
 * LinguaPlay's own Shadow DOM host.
 */
export function extractSubtitleTextFromDom(
  doc: Document,
  selectors: readonly string[]
): string {
  const lines: string[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < selectors.length; i++) {
    let nodes: NodeListOf<Element>;
    try {
      nodes = doc.querySelectorAll(selectors[i]);
    } catch {
      continue;
    }
    for (let j = 0; j < nodes.length; j++) {
      const el = nodes[j];
      if (el.closest?.(`#${COMPANION_SHADOW_HOST_ID}`)) continue;
      const text = cleanObservedCueText(el.textContent || '');
      if (!text || seen.has(text)) continue;
      seen.add(text);
      lines.push(text);
    }
    if (lines.length > 0) break;
  }

  return lines.join('\n').trim();
}

/**
 * Extracts active WebVTT cue text from an HTML5 video's textTracks.
 */
export function extractActiveTextTrackCue(
  video: HTMLVideoElement | null
): ObservedCue | null {
  if (!video || !video.textTracks) return null;
  const tracks = Array.from(video.textTracks);

  // Prefer Mandarin-labeled tracks when multiple tracks are active
  const sorted = tracks.sort((a, b) => {
    const aZh = /^(zh|cmn|yue)/i.test(a.language || '') || /中文|汉语|漢語|mandarin|chinese/i.test(a.label || '') ? 1 : 0;
    const bZh = /^(zh|cmn|yue)/i.test(b.language || '') || /中文|汉语|漢語|mandarin|chinese/i.test(b.label || '') ? 1 : 0;
    return bZh - aZh;
  });

  for (let i = 0; i < sorted.length; i++) {
    const track = sorted[i];
    if (track.mode === 'disabled' || !track.activeCues || track.activeCues.length === 0) {
      continue;
    }
    const texts: string[] = [];
    let startSec = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    let endSec: number | undefined;

    for (let j = 0; j < track.activeCues.length; j++) {
      const cue = track.activeCues[j] as VTTCue & { text?: string };
      const cleaned = cleanObservedCueText(cue?.text || '');
      if (cleaned) {
        texts.push(cleaned);
        if (typeof cue.startTime === 'number' && Number.isFinite(cue.startTime)) {
          startSec = cue.startTime;
        }
        if (typeof cue.endTime === 'number' && Number.isFinite(cue.endTime)) {
          endSec = cue.endTime;
        }
      }
    }
    if (texts.length > 0) {
      return {
        text: texts.join('\n'),
        startSec,
        endSec,
        source: 'textTrack'
      };
    }
  }
  return null;
}

/**
 * Factory creating a read-only StreamingSiteAdapter from a platform config.
 */
export function createStreamingAdapter(
  config: StreamingPlatformConfig,
  tier: 1 | 2 = 1
): StreamingSiteAdapter {
  let activeCleanup: (() => void) | null = null;

  return {
    id: config.id,
    name: config.name,
    tier,
    hostPatterns: config.hostPatterns,
    subtitleSelectors: config.subtitleSelectors,

    findVideoElement(root: Document | ParentNode = document): HTMLVideoElement | null {
      return findBestVideoElement(root, config.videoSelector || 'video');
    },

    observeSubtitleCues(onCue: (cue: ObservedCue) => void, root: Document = document): () => void {
      activeCleanup?.();

      let lastEmittedKey = '';
      const emitIfChanged = (cue: ObservedCue | null) => {
        if (!cue) return;
        const text = cleanObservedCueText(cue.text);
        if (!text || !HANZI_RE.test(text)) return;
        const key = `${text}::${Math.floor(cue.startSec)}`;
        if (key === lastEmittedKey) return;
        lastEmittedKey = key;
        onCue({ ...cue, text });
      };

      const pollDom = () => {
        const video = findBestVideoElement(root, config.videoSelector || 'video');
        const trackCue = extractActiveTextTrackCue(video);
        if (trackCue && HANZI_RE.test(trackCue.text)) {
          emitIfChanged(trackCue);
          return;
        }
        if (config.subtitleSelectors.length > 0) {
          const domText = extractSubtitleTextFromDom(root, config.subtitleSelectors);
          if (domText && HANZI_RE.test(domText)) {
            const startSec = video && Number.isFinite(video.currentTime) ? video.currentTime : 0;
            emitIfChanged({ text: domText, startSec, source: 'dom' });
          }
        }
      };

      let observer: MutationObserver | null = null;
      if (typeof MutationObserver !== 'undefined' && root.body) {
        observer = new MutationObserver(() => pollDom());
        observer.observe(root.body, {
          childList: true,
          subtree: true,
          characterData: true
        });
      }

      // Attach cuechange listeners to any HTML5 <video> textTracks
      const attachedTracks: Array<{ track: TextTrack; handler: () => void }> = [];
      const attachTracks = () => {
        const video = findBestVideoElement(root, config.videoSelector || 'video');
        if (!video || !video.textTracks) return;
        for (let i = 0; i < video.textTracks.length; i++) {
          const track = video.textTracks[i];
          if (attachedTracks.some((t) => t.track === track)) continue;
          const handler = () => {
            const cue = extractActiveTextTrackCue(video);
            if (cue) emitIfChanged(cue);
          };
          track.addEventListener?.('cuechange', handler);
          attachedTracks.push({ track, handler });
        }
      };

      attachTracks();
      pollDom();

      const trackPollTimer = setInterval(() => {
        attachTracks();
        pollDom();
      }, 650);

      const stop = () => {
        clearInterval(trackPollTimer);
        if (observer) {
          observer.disconnect();
          observer = null;
        }
        for (let i = 0; i < attachedTracks.length; i++) {
          attachedTracks[i].track.removeEventListener?.('cuechange', attachedTracks[i].handler);
        }
        attachedTracks.length = 0;
      };

      activeCleanup = stop;
      return stop;
    },

    cleanup() {
      activeCleanup?.();
      activeCleanup = null;
    }
  };
}

export const TIER1_PLATFORM_ADAPTERS: readonly StreamingSiteAdapter[] =
  TIER1_PLATFORM_CONFIGS.map((cfg) => createStreamingAdapter(cfg, 1));

export function createUniversalHtml5Adapter(): StreamingSiteAdapter {
  return createStreamingAdapter(
    {
      id: 'universal-html5',
      name: 'HTML5 Video',
      hostPatterns: ['*'],
      subtitleSelectors: []
    },
    2
  );
}

/**
 * Resolves the matching Tier 1 dedicated streaming adapter for a URL host/path,
 * or falls back to the Tier 2 Universal HTML5 <video> adapter when a <video> element exists.
 */
export function resolveStreamingAdapter(
  hostname: string,
  pathname = '/',
  hasVideoElement = false
): StreamingSiteAdapter | null {
  for (let i = 0; i < TIER1_PLATFORM_CONFIGS.length; i++) {
    const cfg = TIER1_PLATFORM_CONFIGS[i];
    for (let j = 0; j < cfg.hostPatterns.length; j++) {
      if (matchesHostPattern(hostname, pathname, cfg.hostPatterns[j])) {
        return createStreamingAdapter(cfg, 1);
      }
    }
  }

  if (hasVideoElement) {
    return createUniversalHtml5Adapter();
  }

  return null;
}
