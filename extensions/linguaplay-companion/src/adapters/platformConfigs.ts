/**
 * PURPOSE: Phase 64 — Tier 1 Dedicated Streaming Platform Configurations (20 Named Sites).
 * WHY THIS EXISTS: Centralizes read-only subtitle DOM selectors and strict host/path patterns
 *                  for 20 major Mandarin & international streaming platforms.
 */

import type { StreamingPlatformConfig } from './types.ts';

export const TIER1_PLATFORM_CONFIGS: readonly StreamingPlatformConfig[] = [
  {
    id: 'netflix',
    name: 'Netflix',
    hostPatterns: ['netflix.com', '*.netflix.com'],
    subtitleSelectors: [
      '.player-timedtext-text-container',
      '.player-timedtext span',
      '[data-uia="player-timedtext"]'
    ]
  },
  {
    id: 'disneyplus',
    name: 'Disney+',
    hostPatterns: ['disneyplus.com', '*.disneyplus.com'],
    subtitleSelectors: [
      '.dss-subtitle-renderer-line',
      '.dss-subtitle-renderer-cue',
      '.shaka-text-container span'
    ]
  },
  {
    id: 'viki',
    name: 'Rakuten Viki',
    hostPatterns: ['viki.com', '*.viki.com'],
    subtitleSelectors: [
      '.vjs-text-track-display',
      '.vjs-text-track-cue',
      '[class*="vkp-subtitle"]'
    ]
  },
  {
    id: 'iqiyi',
    name: 'iQIYI',
    hostPatterns: ['iq.com', '*.iq.com', 'iqiyi.com', '*.iqiyi.com'],
    subtitleSelectors: [
      '.iqp-subtitle-text',
      '.subtitle-content',
      '[class*="iqp-subtitle"]'
    ]
  },
  {
    id: 'bilibili',
    name: 'Bilibili',
    hostPatterns: ['bilibili.com', '*.bilibili.com'],
    subtitleSelectors: [
      '.bpx-player-subtitle-panel-text',
      '.bilibili-player-video-subtitle',
      '.bpx-player-subtitle-wrap span'
    ]
  },
  {
    id: 'bilibili-tv',
    name: 'Bilibili.tv',
    hostPatterns: ['bilibili.tv', '*.bilibili.tv'],
    subtitleSelectors: [
      '.bstar-subtitle-text',
      '.bpx-player-subtitle-panel-text',
      '.subtitle-item-text'
    ]
  },
  {
    id: 'youtube',
    name: 'YouTube',
    hostPatterns: ['youtube.com', '*.youtube.com', 'youtu.be'],
    subtitleSelectors: [
      '.ytp-caption-segment',
      '.caption-window .captions-text'
    ]
  },
  {
    id: 'wetv',
    name: 'WeTV (Tencent Video)',
    hostPatterns: ['wetv.vip', '*.wetv.vip', 'v.qq.com'],
    subtitleSelectors: [
      '.txp_subtitle_text',
      '.txp_subtitle_line',
      '[class*="subtitle-text"]'
    ]
  },
  {
    id: 'youku',
    name: 'Youku',
    hostPatterns: ['youku.com', '*.youku.com', 'youku.tv', '*.youku.tv'],
    subtitleSelectors: [
      '.kui-subtitle-text',
      '.subtitle-layer span',
      '[class*="youku-subtitle"]'
    ]
  },
  {
    id: 'primevideo',
    name: 'Amazon Prime Video',
    hostPatterns: [
      'primevideo.com',
      '*.primevideo.com',
      'amazon.com/gp/video',
      'www.amazon.com/gp/video',
      'amazon.co.uk/gp/video',
      'www.amazon.co.uk/gp/video',
      'amazon.de/gp/video',
      'www.amazon.de/gp/video',
      'amazon.co.jp/gp/video',
      'www.amazon.co.jp/gp/video'
    ],
    subtitleSelectors: [
      '.atvwebplayersdk-captions-text',
      '.atvwebplayersdk-captions-overlay span'
    ]
  },
  {
    id: 'appletv',
    name: 'Apple TV+',
    hostPatterns: ['tv.apple.com'],
    subtitleSelectors: [
      '.web-chrome-captions-container',
      '[class*="captions-text"]'
    ]
  },
  {
    id: 'mangotv',
    name: 'MangoTV',
    hostPatterns: ['mgtv.com', '*.mgtv.com'],
    subtitleSelectors: [
      '.mango-subtitle-text',
      '.mgtv-subtitle-line',
      '[class*="subtitle-wrap"]'
    ]
  },
  {
    id: 'crunchyroll',
    name: 'Crunchyroll',
    hostPatterns: ['crunchyroll.com', '*.crunchyroll.com'],
    subtitleSelectors: [
      '[data-testid="vilos-subtitles"]',
      '.vilos-subtitles',
      '#velocity-canvas + div span'
    ]
  },
  {
    id: 'viu',
    name: 'Viu',
    hostPatterns: ['viu.com', '*.viu.com'],
    subtitleSelectors: [
      '.viu-subtitle',
      '.vjs-text-track-cue',
      '[class*="subtitle-line"]'
    ]
  },
  {
    id: 'plex',
    name: 'Plex',
    hostPatterns: ['plex.tv', '*.plex.tv'],
    subtitleSelectors: [
      '.libjass-subs',
      '[class*="Subtitles-subtitle"]',
      '.vjs-text-track-cue'
    ]
  },
  {
    id: 'jellyfin',
    name: 'Jellyfin',
    hostPatterns: ['jellyfin.org', '*.jellyfin.org', 'jellyfin.*'],
    subtitleSelectors: [
      '.videoSubtitlesInner',
      '.videoSubtitles',
      '.libjass-subs'
    ]
  },
  {
    id: 'ted',
    name: 'TED',
    hostPatterns: ['ted.com', '*.ted.com'],
    subtitleSelectors: [
      '[data-testid="captions"]',
      '.vjs-text-track-cue',
      '[class*="Caption"]'
    ]
  },
  {
    id: 'coursera',
    name: 'Coursera',
    hostPatterns: ['coursera.org', '*.coursera.org'],
    subtitleSelectors: [
      '.vjs-text-track-cue',
      '[class*="rc-Subtitle"]',
      '.vjs-text-track-display'
    ]
  },
  {
    id: 'vimeo',
    name: 'Vimeo',
    hostPatterns: ['vimeo.com', '*.vimeo.com'],
    subtitleSelectors: [
      '.vp-captions span',
      '.vp-captions'
    ]
  },
  {
    id: 'dramabox',
    name: 'DramaBox',
    hostPatterns: [
      'dramaboxapp.com',
      '*.dramaboxapp.com',
      'dramabox.com',
      '*.dramabox.com',
      'dramaboxdb.com',
      '*.dramaboxdb.com'
    ],
    subtitleSelectors: [
      '.caption-text',
      '[class*="subtitle-text"]',
      '[class*="subtitle"]'
    ]
  }
];
