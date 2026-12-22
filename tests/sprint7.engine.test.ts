import {
  buildYouTubeEmbedUrl,
  buildYouTubeThumbnailUrl,
  isValidYouTubeVideoId,
  parseYouTubeTimestamp,
  parseYouTubeUrl
} from '../js/engine/youtubeUrlParser.ts';
import {
  buildYouTubePlayerVars,
  mapYouTubeErrorCode,
  MAX_YOUTUBE_PLAYBACK_RATE,
  YouTubePlaybackAdapter,
  YouTubePlaybackError,
  YouTubePlayerLike,
  YouTubePlayerState
} from '../js/engine/youtubePlaybackAdapter.ts';
import {
  MIN_PLAYBACK_RATE,
  setActiveMediaAdapter
} from '../js/engine/mediaPlaybackAdapter.ts';
import { customLessonStore } from '../js/engine/customLessonStore.ts';
import { progressStore } from '../js/engine/progressStore.ts';
import {
  createOfflinePackStore,
  OfflinePackCacheLike,
  OfflinePackCacheStorageLike,
  OfflinePackStorageLike,
  YOUTUBE_PARTIAL_STREAM_NOTE
} from '../js/engine/offlinePackStore.ts';
import {
  captureVideoThumbnail,
  MediaFlashcard
} from '../js/engine/mediaCardStore.ts';
import { createNewFSRSCard } from '../js/engine/fsrsEngine.ts';
import { buildAnkiMediaBundle } from '../js/engine/ankiBundleExporter.ts';

function createMockYTPlayer(duration = 180): YouTubePlayerLike & {
  currentTime: number;
  duration: number;
  state: YouTubePlayerState;
  rate: number;
  muted: boolean;
  volume: number;
  destroyed: boolean;
  playCalls: number;
  pauseCalls: number;
  seekCalls: number[];
} {
  return {
    currentTime: 0,
    duration,
    state: YouTubePlayerState.PAUSED,
    rate: 1,
    muted: false,
    volume: 100,
    destroyed: false,
    playCalls: 0,
    pauseCalls: 0,
    seekCalls: [],
    playVideo() {
      this.playCalls += 1;
      this.state = YouTubePlayerState.PLAYING;
    },
    pauseVideo() {
      this.pauseCalls += 1;
      this.state = YouTubePlayerState.PAUSED;
    },
    seekTo(seconds: number) {
      this.currentTime = seconds;
      this.seekCalls.push(seconds);
    },
    getCurrentTime() {
      return this.currentTime;
    },
    getDuration() {
      return this.duration;
    },
    getPlayerState() {
      return this.state;
    },
    setPlaybackRate(rate: number) {
      this.rate = rate;
    },
    getPlaybackRate() {
      return this.rate;
    },
    mute() {
      this.muted = true;
    },
    unMute() {
      this.muted = false;
    },
    isMuted() {
      return this.muted;
    },
    setVolume(vol: number) {
      this.volume = vol;
    },
    getVolume() {
      return this.volume;
    },
    destroy() {
      this.destroyed = true;
    }
  };
}

function createMemoryCacheStorage(): OfflinePackCacheStorageLike {
  const cachesMap = new Map<string, Map<string, Response>>();
  return {
    async open(name: string): Promise<OfflinePackCacheLike> {
      let bucket = cachesMap.get(name);
      if (!bucket) {
        bucket = new Map();
        cachesMap.set(name, bucket);
      }
      return {
        async put(req: string, res: Response) {
          bucket!.set(req, res.clone());
        },
        async match(req: string) {
          const hit = bucket!.get(req);
          return hit ? hit.clone() : undefined;
        },
        async delete(req: string) {
          return bucket!.delete(req);
        }
      };
    },
    async delete(name: string) {
      return cachesMap.delete(name);
    }
  };
}

function createMemoryStorage(): OfflinePackStorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    }
  };
}

describe('Sprint 7 — Pure YouTube URL Parser (youtubeUrlParser.ts)', () => {
  test('parses all supported YouTube URL formats and timestamps into privacy-enhanced embed URLs', () => {
    const watch = parseYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90s');
    expect(watch).toEqual({
      videoId: 'dQw4w9WgXcQ',
      startSeconds: 90,
      embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=90',
      thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'
    });

    const watchMinSec = parseYouTubeUrl('https://youtube.com/watch?v=AbCdEfGh12_&t=1m30s');
    expect(watchMinSec?.videoId).toBe('AbCdEfGh12_');
    expect(watchMinSec?.startSeconds).toBe(90);

    const watchPlainNum = parseYouTubeUrl('https://m.youtube.com/watch?v=1234567890a&t=90');
    expect(watchPlainNum?.videoId).toBe('1234567890a');
    expect(watchPlainNum?.startSeconds).toBe(90);

    const shortLink = parseYouTubeUrl('https://youtu.be/dQw4w9WgXcQ?t=1h2m3s');
    expect(shortLink?.videoId).toBe('dQw4w9WgXcQ');
    expect(shortLink?.startSeconds).toBe(3723);

    const shorts = parseYouTubeUrl('https://www.youtube.com/shorts/9bZkp7q19f0?start=12');
    expect(shorts?.videoId).toBe('9bZkp7q19f0');
    expect(shorts?.startSeconds).toBe(12);

    const embed = parseYouTubeUrl('https://www.youtube.com/embed/M7lc1UVf-VE#t=45s');
    expect(embed?.videoId).toBe('M7lc1UVf-VE');
    expect(embed?.startSeconds).toBe(45);

    const bareId = parseYouTubeUrl('M7lc1UVf-VE');
    expect(bareId).toEqual({
      videoId: 'M7lc1UVf-VE',
      embedUrl: buildYouTubeEmbedUrl('M7lc1UVf-VE'),
      thumbnailUrl: buildYouTubeThumbnailUrl('M7lc1UVf-VE')
    });

    const schemeless = parseYouTubeUrl('youtu.be/M7lc1UVf-VE?t=2m');
    expect(schemeless?.videoId).toBe('M7lc1UVf-VE');
    expect(schemeless?.startSeconds).toBe(120);
  });

  test('rejects invalid URLs, non-YouTube domains, unsafe schemes, and malformed IDs', () => {
    expect(parseYouTubeUrl('')).toBeNull();
    expect(parseYouTubeUrl('   ')).toBeNull();
    expect(parseYouTubeUrl('javascript:alert(1)')).toBeNull();
    expect(parseYouTubeUrl('data:text/html,<h1>hi</h1>')).toBeNull();
    expect(parseYouTubeUrl('https://vimeo.com/12345678901')).toBeNull();
    expect(parseYouTubeUrl('https://evil-youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(parseYouTubeUrl('https://www.youtube.com/watch?v=short')).toBeNull();
    expect(parseYouTubeUrl('https://www.youtube.com/watch?v=toolongvideoid123')).toBeNull();
    expect(isValidYouTubeVideoId('dQw4w9WgXcQ')).toBe(true);
    expect(isValidYouTubeVideoId('bad id!')).toBe(false);
    expect(parseYouTubeTimestamp('invalid')).toBeUndefined();
    expect(parseYouTubeTimestamp('-5')).toBeUndefined();
    expect(parseYouTubeTimestamp('0')).toBe(0);
  });
});

describe('Sprint 7 — YouTubePlaybackAdapter (youtubePlaybackAdapter.ts)', () => {
  test('implements MediaPlaybackAdapter contract, clamping, volume sync, error mapping, and destroy()', () => {
    const errors: YouTubePlaybackError[] = [];
    const stateChanges: YouTubePlayerState[] = [];
    let readyFired = false;

    const adapter = new YouTubePlaybackAdapter('dQw4w9WgXcQ', null, {
      onReady: () => {
        readyFired = true;
      },
      onStateChange: (s) => stateChanges.push(s),
      onError: (err) => errors.push(err)
    });

    expect(adapter.getKind()).toBe('youtube');
    expect(adapter.canCaptureFrame()).toBe(false);
    expect(adapter.canCacheOffline()).toBe(false);
    expect(adapter.getVideoId()).toBe('dQw4w9WgXcQ');
    expect(adapter.isPaused()).toBe(true);

    // Commands before player ready queue safely
    adapter.seekTo(24);
    adapter.setPlaybackRate(1.5);
    adapter.setVolume(0.6);

    const mockPlayer = createMockYTPlayer(200);
    adapter.attachPlayer(mockPlayer);
    adapter.handlePlayerReady();

    expect(readyFired).toBe(true);
    expect(mockPlayer.currentTime).toBe(24);
    expect(mockPlayer.rate).toBe(1.5);
    expect(mockPlayer.volume).toBe(60);

    // Play / Pause + state change callbacks
    void adapter.play();
    expect(mockPlayer.playCalls).toBe(1);
    adapter.handlePlayerStateChange(YouTubePlayerState.PLAYING);
    expect(adapter.isPaused()).toBe(false);

    adapter.pause();
    expect(mockPlayer.pauseCalls).toBe(1);
    adapter.handlePlayerStateChange(YouTubePlayerState.PAUSED);
    expect(adapter.isPaused()).toBe(true);
    expect(stateChanges).toEqual([YouTubePlayerState.PLAYING, YouTubePlayerState.PAUSED]);

    // Seek bounds
    adapter.seekTo(-10);
    expect(adapter.getCurrentTime()).toBe(0);
    adapter.seekTo(999);
    expect(adapter.getCurrentTime()).toBe(200);

    // Playback rate clamped to [0.25, 2.0] for YouTube
    adapter.setPlaybackRate(0.1);
    expect(adapter.getPlaybackRate()).toBe(MIN_PLAYBACK_RATE);
    adapter.setPlaybackRate(3.5);
    expect(adapter.getPlaybackRate()).toBe(MAX_YOUTUBE_PLAYBACK_RATE);

    // Volume & mute sync
    adapter.setVolume(0);
    expect(adapter.isMuted()).toBe(true);
    expect(mockPlayer.muted).toBe(true);
    adapter.setVolume(0.8);
    expect(adapter.isMuted()).toBe(false);
    expect(mockPlayer.volume).toBe(80);
    adapter.setMuted(true);
    expect(adapter.isMuted()).toBe(true);

    // Error mapping (2, 5, 100, 101, 150)
    expect(mapYouTubeErrorCode(2).embedBlocked).toBe(false);
    expect(mapYouTubeErrorCode(5).embedBlocked).toBe(false);
    expect(mapYouTubeErrorCode(100).embedBlocked).toBe(false);
    expect(mapYouTubeErrorCode(101).embedBlocked).toBe(true);
    expect(mapYouTubeErrorCode(150).embedBlocked).toBe(true);

    adapter.handlePlayerError(150);
    expect(errors).toHaveLength(1);
    expect(errors[0].code).toBe(150);
    expect(errors[0].embedBlocked).toBe(true);

    // Privacy/UX playerVars
    const vars = buildYouTubePlayerVars({ origin: 'https://example.app', startSeconds: 30 });
    expect(vars.playsinline).toBe(1);
    expect(vars.controls).toBe(0);
    expect(vars.rel).toBe(0);
    expect(vars.modestbranding).toBe(1);
    expect(vars.enablejsapi).toBe(1);
    expect(vars.origin).toBe('https://example.app');
    expect(vars.start).toBe(30);

    // Destroy cleans up player cleanly
    adapter.destroy();
    expect(mockPlayer.destroyed).toBe(true);
    expect(adapter.isPaused()).toBe(true);
  });
});

describe('Sprint 7 — Schema Backup, Offline Packs & Anki Parity for YouTube Lessons', () => {
  beforeEach(() => {
    customLessonStore.clearAll();
  });

  afterEach(() => {
    setActiveMediaAdapter(null);
    customLessonStore.clearAll();
  });

  test('YouTube CustomLessonRecord survives JSON backup export -> clear -> import round-trip intact', () => {
    const created = customLessonStore.createLesson({
      title: 'Beijing Street Interview',
      level: 'HSK 3–4',
      category: 'YouTube',
      rawInput: '1\n00:00:01,000 --> 00:00:04,500\n你好！今天我们聊一聊中文学习。',
      mediaKind: 'youtube',
      youtubeVideoId: 'dQw4w9WgXcQ',
      youtubeStartSec: 45
    });

    expect(created.mediaKind).toBe('youtube');
    expect(created.youtubeVideoId).toBe('dQw4w9WgXcQ');
    expect(created.youtubeStartSec).toBe(45);
    expect(created.videoUrl).toBe('');
    expect(created.coverImage).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');

    const json = progressStore.exportBackupJSON();
    customLessonStore.clearAll();
    expect(customLessonStore.getAll()).toHaveLength(0);

    progressStore.importBackupJSON(json);
    const restored = customLessonStore.getAll();
    expect(restored).toHaveLength(1);
    expect(restored[0].id).toBe(created.id);
    expect(restored[0].mediaKind).toBe('youtube');
    expect(restored[0].youtubeVideoId).toBe('dQw4w9WgXcQ');
    expect(restored[0].youtubeStartSec).toBe(45);
    expect(restored[0].videoUrl).toBe('');
  });

  test('OfflinePackStore caches YouTube transcript & strokes without fetching video stream and reports honest partial status', async () => {
    let fetchCount = 0;
    const warmedChars: string[] = [];
    const store = createOfflinePackStore({
      cacheStorage: createMemoryCacheStorage(),
      storage: createMemoryStorage(),
      fetchFn: (async () => {
        fetchCount += 1;
        return new Response('should-not-be-called', { status: 200 });
      }) as typeof fetch,
      warmStroke: async (ch: string) => {
        warmedChars.push(ch);
        return { strokes: ['M0 0'] };
      },
      isOnline: () => true
    });

    const ytLesson = customLessonStore.createLesson({
      title: 'YouTube Street Mandarin',
      level: 'HSK 3',
      category: 'YouTube',
      rawInput: '1\n00:00:01,000 --> 00:00:04,000\n今天天气真不错。',
      mediaKind: 'youtube',
      youtubeVideoId: 'dQw4w9WgXcQ'
    });

    const entry = await store.saveLessonOffline(ytLesson);
    expect(fetchCount).toBe(0);
    expect(entry.status).toBe('partial');
    expect(entry.srtCached).toBe(true);
    expect(entry.mediaCached).toBe(false);
    expect(entry.strokesWarmed).toBeGreaterThan(0);
    expect(entry.note).toBe(YOUTUBE_PARTIAL_STREAM_NOTE);
    expect(warmedChars.length).toBeGreaterThan(0);
  });

  test('captureVideoThumbnail returns undefined for YouTube adapter and Anki export emits zero broken <img> tags', () => {
    const adapter = new YouTubePlaybackAdapter('dQw4w9WgXcQ');
    setActiveMediaAdapter(adapter);

    const fakeVideo = {
      readyState: 4,
      videoWidth: 1280,
      videoHeight: 720
    } as unknown as HTMLVideoElement;

    const captured = captureVideoThumbnail(fakeVideo);
    expect(captured).toBeUndefined();

    const ytCard: MediaFlashcard = {
      token: '学习',
      pinyin: 'xué xí',
      meaning: 'to study; to learn',
      sentence: '我们一起学习中文。',
      translation: 'Let us study Chinese together.',
      clipStart: 1,
      clipEnd: 4,
      lessonTitle: 'Beijing Street Interview',
      thumbnailDataUrl: captured,
      createdAt: Date.now(),
      fsrs: createNewFSRSCard(Date.now())
    };

    const bundle = buildAnkiMediaBundle([ytCard], {});

    expect(bundle.preview.cardCount).toBe(1);
    expect(bundle.preview.imageCount).toBe(0);
    expect(bundle.mediaFiles).toHaveLength(0);
    expect(bundle.rows[0].frameImageHtml).toBe('');
    expect(bundle.tsv).not.toContain('<img');
  });
});
