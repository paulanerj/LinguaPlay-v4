/**
 * PURPOSE: Curated Graded Mandarin Lesson Library (Phase 11 + Phase 2 Benchmark).
 * WHY THIS EXISTS: Eliminates empty-state content friction so learners can study
 *                  graded HSK 1–4 scenes immediately or benchmark 3,000-line virtualization.
 */

import princessIronFanCover from '../../src/assets/images/lesson_princess_iron_fan_1797709931477.jpg';
import streetAngelCover from '../../src/assets/images/lesson_street_angel_1798046234441.jpg';
import springSmallTownCover from '../../src/assets/images/lesson_spring_small_town_1798046147431.jpg';
import crossroadsCover from '../../src/assets/images/lesson_crossroads_1798046153459.jpg';
import songAtMidnightCover from '../../src/assets/images/lesson_song_at_midnight_1798046149127.jpg';
import housewarmingCover from '../../src/assets/images/lesson_housewarming_1797709931778.jpg';
import sichuanDinnerCover from '../../src/assets/images/lesson_sichuan_dinner_1797709933845.jpg';
import morningCommuteCover from '../../src/assets/images/lesson_morning_commute_1797709933562.jpg';
import weekendTripCover from '../../src/assets/images/lesson_weekend_trip_1797709933247.jpg';
import startupStandupCover from '../../src/assets/images/lesson_startup_standup_1797709936246.jpg';
import {
  CLASSIC_FILMS_MANIFEST,
  PUBLIC_DOMAIN_CHINESE_MOVIE_URL
} from './classicFilmsManifest.ts';
import { BUNDLED_SUBTITLES_BY_URL } from './bundledSubtitles.ts';
import type {
  CatalogEntry,
  CatalogMediaFormat,
  CatalogStreamStatus,
  CatalogSubtitleCoverage,
  CatalogSubtitleSource
} from '../engine/catalogRegistry.ts';
import { inferHskRangeFromLevel } from '../engine/catalogRegistry.ts';

export { PUBLIC_DOMAIN_CHINESE_MOVIE_URL };

export interface CuratedLesson {
  id: string;
  title: string;
  subtitle: string;
  level: string;
  category: string;
  videoUrl: string;
  fallbackVideoUrl?: string;
  srtUrl?: string;
  srtPath?: string;
  inlineSrt?: string;
  isBenchmark?: boolean;
  lineCount: number;
  durationLabel?: string;
  coverImage?: string;
  featured?: boolean;
  translations?: Record<string, string>;
  mediaKind?: 'video' | 'audio' | 'youtube';
  audioFileName?: string;
  durationSec?: number;
  youtubeVideoId?: string;
  youtubeStartSec?: number;
  youtubeCaptionType?: 'manual_zh' | 'auto_zh';
  isStarterSubtitles?: boolean;
  subtitleCoverageLabel?: string;
  vocabSampleText?: string;
  format?: CatalogMediaFormat;
  hskMin?: number;
  hskMax?: number;
  subtitleCoverage?: CatalogSubtitleCoverage;
  subtitleSource?: CatalogSubtitleSource;
  streamStatus?: CatalogStreamStatus;
  verifiedAt?: string;
  tags?: string[];
}

const DEFAULT_VIDEO = PUBLIC_DOMAIN_CHINESE_MOVIE_URL;

export const BUILTIN_COVER_IMAGES: Record<string, string> = {
  princess_iron_fan: princessIronFanCover,
  street_angel: streetAngelCover,
  spring_in_a_small_town: springSmallTownCover,
  shizijietou: crossroadsCover,
  song_at_midnight: songAtMidnightCover,
  housewarming: housewarmingCover,
  sichuan_dinner: sichuanDinnerCover,
  morning_commute: morningCommuteCover,
  weekend_trip: weekendTripCover,
  startup_standup: startupStandupCover
};

export function resolveCatalogCoverImage(coverRef?: string, fallbackId?: string): string | undefined {
  if (coverRef && coverRef.startsWith('builtin:')) {
    const key = coverRef.slice('builtin:'.length);
    return BUILTIN_COVER_IMAGES[key] || (fallbackId ? BUILTIN_COVER_IMAGES[fallbackId] : undefined);
  }
  if (coverRef && coverRef.trim()) return coverRef.trim();
  if (fallbackId && BUILTIN_COVER_IMAGES[fallbackId]) return BUILTIN_COVER_IMAGES[fallbackId];
  return undefined;
}

const CLASSIC_FILM_COVERS: Record<string, string> = BUILTIN_COVER_IMAGES;

const MORNING_COMMUTE_SRT = `1
00:00:01,000 --> 00:00:04,500
早上好！今天地铁人真多，差点迟到了。

2
00:00:05,000 --> 00:00:08,500
你先别着急，我们去楼下买一杯热咖啡吧。

3
00:00:09,000 --> 00:00:13,000
太好了，我昨晚睡得太晚，现在有点困。

4
00:00:13,500 --> 00:00:17,500
你平时喜欢喝美式还是拿铁？

5
00:00:18,000 --> 00:00:22,000
我一般喝冰拿铁，但是今天天气很冷，想喝热的。

6
00:00:22,500 --> 00:00:26,500
这家咖啡店虽然很小，但是味道非常香。

7
00:00:27,000 --> 00:00:31,000
而且不用排队太久，手机点单很方便。

8
00:00:31,500 --> 00:00:35,500
你今天上午有几个会？忙不忙？

9
00:00:36,000 --> 00:00:40,500
九点半有一个产品讨论会，下午可以专心写代码。

10
00:00:41,000 --> 00:00:45,000
如果中午有空，我们一起去附近新开的面馆吃饭吧。

11
00:00:45,500 --> 00:00:49,500
没问题！那我们先上楼准备一下。

12
00:00:50,000 --> 00:00:54,000
走吧，希望今天一切顺利。`;

const WEEKEND_TRIP_SRT = `1
00:00:01,000 --> 00:00:04,800
周末快到了，你打算怎么安排？

2
00:00:05,200 --> 00:00:09,500
我想离开市区，去附近的山上走一走，呼吸新鲜空气。

3
00:00:10,000 --> 00:00:14,200
这个主意太棒了！听说那边秋天风景特别漂亮。

4
00:00:14,800 --> 00:00:19,000
因为周末开车的人可能很多，所以我们最好早点出发。

5
00:00:19,500 --> 00:00:23,800
没问题，七点半集合怎么样？我来负责准备路上的零食和水。

6
00:00:24,200 --> 00:00:28,500
太客气了，那我提前把民宿订好，免得到时候没有房间。

7
00:00:29,000 --> 00:00:33,200
对了，山里晚上温度比较低，记得多带一件厚外套。

8
00:00:33,800 --> 00:00:38,000
谢谢提醒！我已经把相机充电了，准备多拍几张照片。

9
00:00:38,500 --> 00:00:42,800
如果星期天下午不累，我们还可以顺路去古镇喝杯茶。

10
00:00:43,200 --> 00:00:47,500
听起来太舒服了，我已经迫不及待想出发了！`;

const STARTUP_STANDUP_SRT = `1
00:00:01,000 --> 00:00:05,000
大家早上好，我们现在开始今天的站会。

2
00:00:05,500 --> 00:00:10,000
昨天我已经把新版本的界面设计全部完成了，目前测试反馈很好。

3
00:00:10,500 --> 00:00:15,000
不过手机端的加载速度还有优化空间，我今天会重点解决。

4
00:00:15,500 --> 00:00:20,000
后端这边把词典索引移到了后台线程，现在启动几乎不需要等待。

5
00:00:20,500 --> 00:00:25,000
太厉害了！用户体验提升非常明显，滑动长字幕也特别流畅。

6
00:00:25,500 --> 00:00:30,000
因为下周要正式对外发布，所以大家记得把关键流程再检查一遍。

7
00:00:30,500 --> 00:00:35,000
如果遇到任何阻碍，随时在群里沟通，我们一起想办法解决。

8
00:00:35,500 --> 00:00:40,000
好的，那我们先各自推进，下午三点再同步一次进度。`;

export const CURATED_LESSON_TRANSLATIONS: Record<string, string> = {
  // Morning Commute
  '早上好！今天地铁人真多，差点迟到了。': 'Good morning! The subway was packed today—I almost arrived late.',
  '你先别着急，我们去楼下买一杯热咖啡吧。': 'No rush yet—let us go downstairs and grab a hot coffee.',
  '太好了，我昨晚睡得太晚，现在有点困。': 'Awesome, I stayed up way too late last night and feel a bit sleepy.',
  '你平时喜欢喝美式还是拿铁？': 'Do you usually prefer an Americano or a latte?',
  '我一般喝冰拿铁，但是今天天气很冷，想喝热的。': 'I normally drink iced lattes, but it is chilly today so I want a hot one.',
  '这家咖啡店虽然很小，但是味道非常香。': 'Even though this cafe is tiny, the coffee smells amazing.',
  '而且不用排队太久，手机点单很方便。': 'Plus you do not have to wait in line long—mobile ordering is super convenient.',
  '你今天上午有几个会？忙不忙？': 'How many meetings do you have this morning? Busy?',
  '九点半有一个产品讨论会，下午可以专心写代码。': 'A product discussion at 9:30, then I can focus on coding in the afternoon.',
  '如果中午有空，我们一起去附近新开的面馆吃饭吧。': 'If you are free at lunch, let us check out the new noodle shop nearby.',
  '没问题！那我们先上楼准备一下。': 'Sounds good! Let us head upstairs and get ready first.',
  '走吧，希望今天一切顺利。': 'Let us go—hope everything goes smoothly today.',
  // Weekend Trip
  '周末快到了，你打算怎么安排？': 'The weekend is almost here—what are your plans?',
  '我想离开市区，去附近的山上走一走，呼吸新鲜空气。': 'I want to get out of the city, take a hike in the nearby mountains, and get some fresh air.',
  '这个主意太棒了！听说那边秋天风景特别漂亮。': 'What a great idea! I heard the autumn scenery there is stunning.',
  '因为周末开车的人可能很多，所以我们最好早点出发。': 'Since traffic could be heavy on the weekend, we should leave early.',
  '没问题，七点半集合怎么样？我来负责准备路上的零食和水。': 'No problem, how about meeting at 7:30? I will bring snacks and water for the road.',
  '太客气了，那我提前把民宿订好，免得到时候没有房间。': 'That is so thoughtful—I will book the guesthouse ahead of time so it does not sell out.',
  '对了，山里晚上温度比较低，记得多带一件厚外套。': 'By the way, it gets chilly in the mountains at night—remember to bring a warm jacket.',
  '谢谢提醒！我已经把相机充电了，准备多拍几张照片。': 'Thanks for the reminder! I already charged my camera and plan to take lots of photos.',
  '如果星期天下午不累，我们还可以顺路去古镇喝杯茶。': 'If we are not tired Sunday afternoon, we can stop by the old town for tea on the way back.',
  '听起来太舒服了，我已经迫不及待想出发了！': 'That sounds so relaxing—I can hardly wait to head out!',
  // Startup Standup
  '大家早上好，我们现在开始今天的站会。': 'Good morning everyone, let us start today’s standup.',
  '昨天我已经把新版本的界面设计全部完成了，目前测试反馈很好。': 'Yesterday I finished the new UI design, and test feedback has been really positive.',
  '不过手机端的加载速度还有优化空间，我今天会重点解决。': 'Mobile load speed still has room for optimization, which I will focus on today.',
  '后端这边把词典索引移到了后台线程，现在启动几乎不需要等待。': 'On the engine side we moved dictionary indexing to a background worker, so boot is nearly instant.',
  '太厉害了！用户体验提升非常明显，滑动长字幕也特别流畅。': 'Awesome! The UX jump is huge, and scrolling long transcripts feels buttery smooth.',
  '因为下周要正式对外发布，所以大家记得把关键流程再检查一遍。': 'Since we launch publicly next week, please double-check all critical flows.',
  '如果遇到任何阻碍，随时在群里沟通，我们一起想办法解决。': 'If you hit any blockers, flag them in the channel anytime and we will solve them together.',
  '好的，那我们先各自推进，下午三点再同步一次进度。': 'Sounds good—let us keep moving and sync again at 3 PM.'
};

/**
 * Generates a realistic 3,000-line Mandarin SRT track for benchmarking Phase 2
 * off-thread Web Worker batch segmentation & 60fps virtualized transcript scrolling.
 */
export function generateBenchmarkSRT(lineCount = 3000): string {
  const pool = Object.keys(CURATED_LESSON_TRANSLATIONS);
  const blocks: string[] = new Array(lineCount);

  const fmt = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},000`;
  };

  for (let i = 0; i < lineCount; i++) {
    const start = i * 3 + 1;
    const end = start + 2;
    const text = pool[i % pool.length];
    blocks[i] = `${i + 1}\n${fmt(start)} --> ${fmt(end)}\n${text}`;
  }

  return blocks.join('\n\n');
}

export const LESSON_CATALOG: CuratedLesson[] = [
  ...CLASSIC_FILMS_MANIFEST.map((film) => {
    const hsk = inferHskRangeFromLevel(film.level);
    const isDefaultBootFilm = film.id === 'princess_iron_fan';
    const srtPath = `/data/subtitles/${film.id}.srt`;
    return {
      id: film.id,
      title: film.title,
      subtitle: film.subtitle,
      level: film.level,
      category: film.category,
      format: 'film' as CatalogMediaFormat,
      hskMin: hsk.hskMin,
      hskMax: hsk.hskMax,
      videoUrl: film.videoUrl,
      fallbackVideoUrl: film.fallbackVideoUrl,
      srtUrl: film.srtUrl,
      srtPath,
      // Mobile Startup Rule: inline-bundle ONLY default Princess Iron Fan; lazy-load & IDB-cache all others
      inlineSrt: isDefaultBootFilm ? BUNDLED_SUBTITLES_BY_URL[film.srtUrl] : undefined,
      lineCount: film.lineCount,
      durationLabel: film.durationLabel,
      coverImage: CLASSIC_FILM_COVERS[film.id],
      featured: Boolean(film.featured),
      isStarterSubtitles: film.isStarterSubtitles,
      subtitleCoverage: (film.isStarterSubtitles ? 'starter' : 'full') as CatalogSubtitleCoverage,
      subtitleSource: (film.isStarterSubtitles ? 'curated' : 'human') as CatalogSubtitleSource,
      streamStatus: 'verified' as CatalogStreamStatus,
      subtitleCoverageLabel: film.subtitleCoverageLabel,
      vocabSampleText: film.vocabSampleText
    };
  }),
  {
    id: 'housewarming',
    title: 'Housewarming Visit',
    subtitle: 'Catching up with an old friend over tea at a sunlit new apartment',
    level: 'HSK 1–2',
    category: 'Everyday Life',
    format: 'scene',
    hskMin: 1,
    hskMax: 2,
    durationSec: 120,
    videoUrl: DEFAULT_VIDEO,
    srtUrl: '/data/demo_subtitles.srt',
    srtPath: '/data/subtitles/housewarming.srt',
    subtitleCoverage: 'full',
    subtitleSource: 'curated',
    streamStatus: 'verified',
    lineCount: 20,
    durationLabel: '2 min',
    coverImage: housewarmingCover
  },
  {
    id: 'sichuan_dinner',
    title: 'Sichuan Dinner Plans',
    subtitle: 'Ordering hotpot, spice tolerance, and lively evening restaurant chatter',
    level: 'HSK 2',
    category: 'Dining',
    format: 'scene',
    hskMin: 2,
    hskMax: 2,
    durationSec: 180,
    videoUrl: DEFAULT_VIDEO,
    srtUrl: '/data/demo_large.srt',
    srtPath: '/data/subtitles/sichuan_dinner.srt',
    subtitleCoverage: 'full',
    subtitleSource: 'curated',
    streamStatus: 'verified',
    lineCount: 50,
    durationLabel: '3 min',
    coverImage: sichuanDinnerCover
  },
  {
    id: 'morning_commute',
    title: 'Morning Coffee & Commute',
    subtitle: 'Subway rush, neighborhood cafe ordering, and planning lunch',
    level: 'HSK 2–3',
    category: 'Urban Life',
    format: 'scene',
    hskMin: 2,
    hskMax: 3,
    durationSec: 60,
    videoUrl: DEFAULT_VIDEO,
    inlineSrt: MORNING_COMMUTE_SRT,
    subtitleCoverage: 'full',
    subtitleSource: 'curated',
    streamStatus: 'verified',
    lineCount: 12,
    durationLabel: '1 min',
    coverImage: morningCommuteCover
  },
  {
    id: 'weekend_trip',
    title: 'Weekend Mountain Escape',
    subtitle: 'Booking a Moganshan guesthouse, packing, and autumn travel plans',
    level: 'HSK 3',
    category: 'Travel',
    format: 'scene',
    hskMin: 3,
    hskMax: 3,
    durationSec: 60,
    videoUrl: DEFAULT_VIDEO,
    inlineSrt: WEEKEND_TRIP_SRT,
    subtitleCoverage: 'full',
    subtitleSource: 'curated',
    streamStatus: 'verified',
    lineCount: 10,
    durationLabel: '1 min',
    coverImage: weekendTripCover
  },
  {
    id: 'startup_standup',
    title: 'Product Team Standup',
    subtitle: 'Shipping releases, mobile performance, and morning team alignment',
    level: 'HSK 3–4',
    category: 'Workplace',
    format: 'scene',
    hskMin: 3,
    hskMax: 4,
    durationSec: 60,
    videoUrl: DEFAULT_VIDEO,
    inlineSrt: STARTUP_STANDUP_SRT,
    subtitleCoverage: 'full',
    subtitleSource: 'curated',
    streamStatus: 'verified',
    lineCount: 8,
    durationLabel: '1 min',
    coverImage: startupStandupCover
  },
  {
    id: 'film_benchmark',
    title: 'Feature Film Stress Test',
    subtitle: '3,000-line off-thread segmentation & 60fps virtual scroll benchmark',
    level: 'HSK 2–4',
    category: 'Benchmark',
    format: 'scene',
    hskMin: 2,
    hskMax: 4,
    durationSec: 9000,
    videoUrl: DEFAULT_VIDEO,
    isBenchmark: true,
    subtitleCoverage: 'full',
    subtitleSource: 'curated',
    streamStatus: 'verified',
    lineCount: 3000,
    durationLabel: '150 min'
  }
];

const INLINE_BASELINE_BY_ID = new Map<string, CuratedLesson>(
  LESSON_CATALOG.map((lesson) => [lesson.id, lesson])
);

export function toCatalogEntry(lesson: CuratedLesson): CatalogEntry {
  const hsk = inferHskRangeFromLevel(lesson.level);
  const format: CatalogMediaFormat =
    lesson.format ||
    (lesson.mediaKind === 'youtube'
      ? 'youtube'
      : lesson.mediaKind === 'audio'
        ? 'podcast'
        : lesson.category === 'Classic Film'
          ? 'film'
          : 'scene');

  return {
    id: lesson.id,
    title: lesson.title,
    subtitle: lesson.subtitle,
    format,
    category: lesson.category,
    level: lesson.level,
    hskMin: lesson.hskMin ?? hsk.hskMin,
    hskMax: lesson.hskMax ?? hsk.hskMax,
    durationSec: lesson.durationSec ?? 0,
    durationLabel: lesson.durationLabel || `${lesson.lineCount} lines`,
    lineCount: lesson.lineCount,
    videoUrl: lesson.videoUrl,
    fallbackVideoUrl: lesson.fallbackVideoUrl,
    coverImage: lesson.coverImage,
    featured: lesson.featured,
    isBenchmark: lesson.isBenchmark,
    srtPath: lesson.srtPath || lesson.srtUrl,
    subtitleCoverage: lesson.subtitleCoverage || (lesson.isStarterSubtitles ? 'starter' : 'full'),
    subtitleSource: lesson.subtitleSource || (lesson.id === 'princess_iron_fan' ? 'human' : 'curated'),
    streamStatus: lesson.streamStatus || 'verified',
    verifiedAt: lesson.verifiedAt || '2026-12-24T08:45:00.000Z',
    tags: lesson.tags,
    vocabSampleText: lesson.vocabSampleText,
    youtubeVideoId: lesson.youtubeVideoId,
    youtubeStartSec: lesson.youtubeStartSec
  };
}

export function catalogEntryToLesson(entry: CatalogEntry): CuratedLesson {
  const baseline = INLINE_BASELINE_BY_ID.get(entry.id);
  const isStarter = entry.subtitleCoverage === 'starter';
  const mediaKind: 'video' | 'audio' | 'youtube' | undefined =
    entry.format === 'youtube' ? 'youtube' : entry.format === 'podcast' ? 'audio' : undefined;

  return {
    id: entry.id,
    title: entry.title,
    subtitle: entry.subtitle,
    level: entry.level,
    category: entry.category,
    format: entry.format,
    hskMin: entry.hskMin,
    hskMax: entry.hskMax,
    durationSec: entry.durationSec,
    durationLabel: entry.durationLabel,
    lineCount: entry.lineCount,
    videoUrl: entry.videoUrl,
    fallbackVideoUrl: entry.fallbackVideoUrl || baseline?.fallbackVideoUrl,
    coverImage: resolveCatalogCoverImage(entry.coverImage, entry.id) || baseline?.coverImage,
    featured: entry.featured,
    isBenchmark: entry.isBenchmark ?? baseline?.isBenchmark,
    srtPath: entry.srtPath || baseline?.srtPath,
    srtUrl: baseline?.srtUrl || entry.srtPath,
    // Keep Princess Iron Fan instant-inline; keep built-in tiny scripts inline if no srtPath
    inlineSrt:
      entry.id === 'princess_iron_fan'
        ? BUNDLED_SUBTITLES_BY_URL['/data/princess_iron_fan_bilingual.srt']
        : !entry.srtPath
          ? baseline?.inlineSrt
          : undefined,
    mediaKind,
    youtubeVideoId: entry.youtubeVideoId,
    youtubeStartSec: entry.youtubeStartSec,
    isStarterSubtitles: isStarter,
    subtitleCoverage: entry.subtitleCoverage,
    subtitleSource: entry.subtitleSource,
    streamStatus: entry.streamStatus,
    verifiedAt: entry.verifiedAt,
    subtitleCoverageLabel: isStarter
      ? 'Opening Scene · Drop full .srt anytime'
      : `Full Subs · ${entry.lineCount.toLocaleString()} lines`,
    vocabSampleText: entry.vocabSampleText || baseline?.vocabSampleText,
    tags: entry.tags
  };
}

export const BASELINE_CATALOG_ENTRIES: CatalogEntry[] = LESSON_CATALOG.map(toCatalogEntry);
