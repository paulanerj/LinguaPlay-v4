/**
 * PURPOSE: v0.6.1 — Verified Archive.org 5-Film Classic Chinese Cinema Manifest (Zero DOM / Zero Asset Imports).
 * WHY THIS EXISTS: Centralizes verified primary 512KB MP4 URLs, 640x480 H.264 mirror fallback URLs,
 *                  bilingual subtitle coverage metadata, and vocab match samples so both the browser
 *                  lesson catalog, CinemaPlayerController fallback resolver, and Node Jest tests share
 *                  one authoritative source of truth.
 */

export interface ClassicFilmManifestEntry {
  id: string;
  archiveId: string;
  title: string;
  subtitle: string;
  level: string;
  category: 'Classic Film';
  videoUrl: string;
  fallbackVideoUrl: string;
  srtUrl: string;
  lineCount: number;
  durationLabel: string;
  featured?: boolean;
  isStarterSubtitles: boolean;
  subtitleCoverageLabel: string;
  vocabSampleText: string;
}

export const PUBLIC_DOMAIN_CHINESE_MOVIE_URL =
  'https://archive.org/download/princess_iron_fan/princess_iron_fan_512kb.mp4';

export const CLASSIC_FILMS_MANIFEST: ClassicFilmManifestEntry[] = [
  {
    id: 'princess_iron_fan',
    archiveId: 'princess_iron_fan',
    title: 'Princess Iron Fan (铁扇公主 · 1941)',
    subtitle:
      'Full public-domain Mandarin animated feature (Journey to the West) with synced bilingual subtitles',
    level: 'HSK 3–5',
    category: 'Classic Film',
    videoUrl: 'https://archive.org/download/princess_iron_fan/princess_iron_fan_512kb.mp4',
    fallbackVideoUrl: 'https://archive.org/download/princess_iron_fan/princess_iron_fan.mp4',
    srtUrl: '/data/princess_iron_fan_bilingual.srt',
    lineCount: 341,
    durationLabel: '73 min',
    featured: true,
    isStarterSubtitles: false,
    subtitleCoverageLabel: 'Full Film · 341 synced bilingual lines',
    vocabSampleText:
      '片名铁扇公主西游记童话世界误解火焰山困难唐僧师徒悟空芭蕉扇故事朋友一起办法出发'
  },
  {
    id: 'street_angel',
    archiveId: 'street_angel',
    title: 'Street Angel (马路天使 · 1937)',
    subtitle:
      'Golden-age Shanghai comedy-drama following a lively young trumpeter and tea-house singer in 1930s lanes',
    level: 'HSK 3–4',
    category: 'Classic Film',
    videoUrl: 'https://archive.org/download/street_angel/street_angel_512kb.mp4',
    fallbackVideoUrl: 'https://archive.org/download/street_angel/street_angel.mp4',
    srtUrl: '/data/subtitles/street_angel.srt',
    lineCount: 594,
    durationLabel: '90 min',
    isStarterSubtitles: false,
    subtitleCoverageLabel: 'Full Film · 594 synced bilingual lines',
    vocabSampleText:
      '马路天使上海弄堂小喇叭唱歌茶楼妹妹姐妹朋友热闹生活开心希望明天音乐城市街角'
  },
  {
    id: 'spring_in_a_small_town',
    archiveId: 'spring_in_a_small_town',
    title: 'Spring in a Small Town (小城之春 · 1948)',
    subtitle:
      'Poetic romantic drama set in a quiet Jiangnan town as an unexpected guest stirs old memories in spring',
    level: 'HSK 3–5',
    category: 'Classic Film',
    videoUrl:
      'https://archive.org/download/spring_in_a_small_town/spring_in_a_small_town_512kb.mp4',
    fallbackVideoUrl:
      'https://archive.org/download/spring_in_a_small_town/spring_in_a_small_town.mp4',
    srtUrl: '/data/subtitles/spring_in_a_small_town.srt',
    lineCount: 856,
    durationLabel: '93 min',
    isStarterSubtitles: false,
    subtitleCoverageLabel: 'Full Film · 856 synced bilingual lines',
    vocabSampleText:
      '小城春天城墙花园安静买菜回家生病医生老朋友客人心里温暖回忆日子慢慢变化平静'
  },
  {
    id: 'shizijietou',
    archiveId: 'shizijietou',
    title: 'Crossroads (十字街头 · 1937)',
    subtitle:
      'Spirited 1930s Shanghai comedy-drama about four fresh university graduates navigating work, love, and the city',
    level: 'HSK 3–5',
    category: 'Classic Film',
    videoUrl: 'https://archive.org/download/shizijietou/crossroads_512kb.mp4',
    fallbackVideoUrl: 'https://archive.org/download/shizijietou/crossroads.mp4',
    srtUrl: '/data/subtitles/shizijietou.srt',
    lineCount: 736,
    durationLabel: '105 min',
    isStarterSubtitles: false,
    subtitleCoverageLabel: 'Full Film · 736 synced bilingual lines',
    vocabSampleText:
      '十字街头大学毕业工作报纸记者房租邻居隔壁误会电车城市年轻人梦想未来勇敢选择'
  },
  {
    id: 'song_at_midnight',
    archiveId: 'song_at_midnight',
    title: 'Song at Midnight (夜半歌声 · 1937)',
    subtitle:
      'Atmospheric gothic musical mystery set inside an abandoned grand theater haunted by a legendary singer',
    level: 'HSK 4–6',
    category: 'Classic Film',
    videoUrl: 'https://archive.org/download/song_at_midnight/song_at_midnight_512kb.mp4',
    fallbackVideoUrl: 'https://archive.org/download/song_at_midnight/song_at_midnight.mp4',
    srtUrl: '/data/subtitles/song_at_midnight.srt',
    lineCount: 500,
    durationLabel: '118 min',
    isStarterSubtitles: false,
    subtitleCoverageLabel: 'Full Film · 500 synced bilingual lines',
    vocabSampleText:
      '夜半歌声剧院舞台演员排练深夜月光秘密声音勇气光明黑暗往事传奇剧团观众掌声'
  }
];

const FALLBACK_BY_PRIMARY_URL = new Map<string, string>(
  CLASSIC_FILMS_MANIFEST.map((film) => [film.videoUrl, film.fallbackVideoUrl])
);

const CLASSIC_BY_ID = new Map<string, ClassicFilmManifestEntry>(
  CLASSIC_FILMS_MANIFEST.map((film) => [film.id, film])
);

/**
 * Resolves the verified 640x480 H.264 Archive.org mirror for any classic film's primary 512KB URL.
 */
export function resolveClassicFilmFallbackUrl(currentUrl: string): string | null {
  if (!currentUrl) return null;
  const direct = FALLBACK_BY_PRIMARY_URL.get(currentUrl);
  if (direct) return direct;

  for (const film of CLASSIC_FILMS_MANIFEST) {
    const fileName = film.videoUrl.split('/').pop();
    if (fileName && currentUrl.includes(fileName)) {
      return film.fallbackVideoUrl;
    }
  }
  return null;
}

export function getClassicFilmById(lessonId: string): ClassicFilmManifestEntry | null {
  return CLASSIC_BY_ID.get(lessonId) || null;
}
