/**
 * PURPOSE: Phase 62 — Lazy-Loaded Podcasts & Music Studio Surface (mounted inside Library modal).
 * WHY THIS EXISTS: Gives learners a calm, uncluttered hub for subscribing to public Mandarin
 *                  podcast RSS feeds (3-tier transcript waterfall) and pairing MP3/YouTube songs
 *                  with zero-key LRCLIB synced .lrc lyrics or interactive Tap-to-Sync alignment.
 */

import type { CuratedLesson } from '../data/lessonCatalog.ts';
import { parseMp3Id3Metadata } from '../engine/audioMetadataParser.ts';
import { customLessonStore } from '../engine/customLessonStore.ts';
import { analyzeLyricsStudyFit } from '../engine/lyricAlignerEngine.ts';
import {
  formatTrackDuration,
  searchSyncedLyrics,
  type LyricsCandidate
} from '../engine/lyricsLookupClient.ts';
import { offlinePackStore } from '../engine/offlinePackStore.ts';
import {
  podcastLibraryStore,
  type SubscribedPodcastFeed
} from '../engine/podcastLibraryStore.ts';
import {
  classifyEpisodeTranscriptTier,
  cleanShowNotesText,
  fetchPodcastFeed,
  formatEpisodeDate,
  formatEpisodeDuration,
  loadPodcastDirectory,
  resolveEpisodeTranscript,
  type PodcastDirectoryEntry,
  type PodcastEpisode,
  type PodcastFeedPayload
} from '../engine/podcastRssEngine.ts';
import { escapeHtml, formatClockTime, formatSrtTimestamp } from '../engine/sharedUtils.ts';
import { parseYouTubeUrl } from '../engine/youtubeUrlParser.ts';
import { lyricSyncStudioView } from './lyricSyncStudioView.ts';
import { soundEffects } from './soundEffects.ts';

export interface PodcastStudioOptions {
  onLaunchLesson: (lesson: CuratedLesson, resumeAtSec?: number) => void | Promise<void>;
}

type StudioSubMode = 'podcasts' | 'music';
type HskDirectoryFilter = 'all' | 'hsk12' | 'hsk34' | 'hsk56';

function matchesDirectoryHsk(entry: PodcastDirectoryEntry, filter: HskDirectoryFilter): boolean {
  if (filter === 'all') return true;
  const band = entry.hskBand.toLowerCase();
  if (filter === 'hsk12') return band.includes('1') || band.includes('2');
  if (filter === 'hsk34') return band.includes('3') || band.includes('4');
  return band.includes('5') || band.includes('6');
}

function buildAudioOnlyPlaceholderSrt(title: string, durationSec?: number): string {
  const dur = durationSec && durationSec > 10 ? Math.min(durationSec, 7200) : 300;
  return `1\n${formatSrtTimestamp(0)} --> ${formatSrtTimestamp(dur)}\n${title} — Audio Only · Tap Subtitle Sync or attach .srt/.lrc anytime`;
}

export class PodcastStudioViewController {
  private hostEl: HTMLElement | null = null;
  private readonly options: PodcastStudioOptions;

  private subMode: StudioSubMode = 'podcasts';
  private directory: PodcastDirectoryEntry[] = [];
  private directoryLoaded = false;
  private directoryFilter: HskDirectoryFilter = 'all';

  // Podcast view state
  private rssInputValue = '';
  private rssLoading = false;
  private rssError = '';
  private activeFeed: PodcastFeedPayload | null = null;
  private episodeLimit = 24;
  private launchingEpisodeGuid: string | null = null;

  // Music & Lyrics view state
  private musicAudioFile: File | null = null;
  private musicAudioBlobUrl = '';
  private musicAudioDurationSec: number | undefined;
  private musicYouTubeUrl = '';
  private musicTrackQuery = '';
  private musicArtistQuery = '';
  private musicLyricsText = '';
  private musicCandidates: LyricsCandidate[] = [];
  private musicSelectedCandidateId: number | null = null;
  private musicSearching = false;
  private musicStatus = '';
  private musicError = '';

  private boundHosts = new WeakSet<HTMLElement>();
  private unsubPodcastStore: (() => void) | null = null;

  constructor(options: PodcastStudioOptions) {
    this.options = options;
    void podcastLibraryStore.init();
    this.unsubPodcastStore = podcastLibraryStore.subscribe(() => {
      if (this.hostEl && this.hostEl.isConnected && this.subMode === 'podcasts') {
        this.render();
      }
    });
  }

  public dispose(): void {
    if (this.unsubPodcastStore) {
      this.unsubPodcastStore();
      this.unsubPodcastStore = null;
    }
    if (this.musicAudioBlobUrl) {
      URL.revokeObjectURL(this.musicAudioBlobUrl);
      this.musicAudioBlobUrl = '';
    }
  }

  public mountAndRender(container: HTMLElement): void {
    this.hostEl = container;
    this.bindEvents(container);

    if (!this.directoryLoaded) {
      this.directoryLoaded = true;
      void loadPodcastDirectory().then((entries) => {
        this.directory = entries;
        if (this.hostEl === container && container.isConnected) {
          this.render();
        }
      });
    }

    this.render();
  }

  public refreshIfVisible(): void {
    if (this.hostEl && this.hostEl.isConnected) {
      this.render();
    }
  }

  private bindEvents(container: HTMLElement): void {
    if (this.boundHosts.has(container)) return;
    this.boundHosts.add(container);

    container.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;

      const modeBtn = target.closest<HTMLElement>('[data-audio-studio-mode]');
      if (modeBtn?.dataset.audioStudioMode) {
        const nextMode: StudioSubMode =
          modeBtn.dataset.audioStudioMode === 'music' ? 'music' : 'podcasts';
        if (this.subMode !== nextMode) {
          this.subMode = nextMode;
          soundEffects.play('tap', true);
          this.render();
        }
        return;
      }

      const hskBtn = target.closest<HTMLElement>('[data-podcast-hsk]');
      if (hskBtn?.dataset.podcastHsk) {
        this.directoryFilter = hskBtn.dataset.podcastHsk as HskDirectoryFilter;
        this.render();
        return;
      }

      if (target.closest('#btn-podcast-subscribe')) {
        void this.handleFetchAndOpenFeed(this.rssInputValue, true);
        return;
      }

      const openDirBtn = target.closest<HTMLElement>('[data-open-podcast-feed]');
      if (openDirBtn?.dataset.openPodcastFeed) {
        const url = openDirBtn.dataset.openPodcastFeed;
        const autoSub = openDirBtn.dataset.autoSubscribe === 'true';
        const existing = podcastLibraryStore.getFeed(url);
        if (existing && !autoSub) {
          this.activeFeed = existing;
          this.episodeLimit = 24;
          this.rssError = '';
          this.render();
        } else {
          void this.handleFetchAndOpenFeed(url, autoSub);
        }
        return;
      }

      if (target.closest('#btn-podcast-back-directory')) {
        this.activeFeed = null;
        this.rssError = '';
        this.render();
        return;
      }

      if (target.closest('#btn-podcast-toggle-sub') && this.activeFeed) {
        void this.handleToggleSubscription(this.activeFeed);
        return;
      }

      if (target.closest('#btn-podcast-refresh-feed') && this.activeFeed) {
        const isSub = podcastLibraryStore.isSubscribed(this.activeFeed.feedUrl);
        void this.handleFetchAndOpenFeed(this.activeFeed.feedUrl, isSub);
        return;
      }

      if (target.closest('#btn-podcast-load-more')) {
        this.episodeLimit += 24;
        this.render();
        return;
      }

      const unsubBtn = target.closest<HTMLElement>('[data-unsubscribe-feed]');
      if (unsubBtn?.dataset.unsubscribeFeed) {
        e.stopPropagation();
        const url = unsubBtn.dataset.unsubscribeFeed;
        void podcastLibraryStore.removeFeed(url).then(() => {
          if (this.activeFeed?.feedUrl === url) {
            this.activeFeed = null;
          }
          this.render();
        });
        return;
      }

      const bookmarkBtn = target.closest<HTMLElement>('[data-bookmark-guid]');
      if (bookmarkBtn?.dataset.bookmarkGuid && this.activeFeed) {
        e.stopPropagation();
        const guid = bookmarkBtn.dataset.bookmarkGuid;
        void this.ensureSubscribedThenBookmark(this.activeFeed, guid);
        return;
      }

      const studyEpBtn = target.closest<HTMLElement>('[data-study-episode-guid]');
      if (studyEpBtn?.dataset.studyEpisodeGuid && this.activeFeed) {
        const ep = this.activeFeed.episodes.find(
          (item) => item.guid === studyEpBtn.dataset.studyEpisodeGuid
        );
        if (ep) {
          void this.handleLaunchPodcastEpisode(this.activeFeed, ep);
        }
        return;
      }

      const syncEpBtn = target.closest<HTMLElement>('[data-sync-episode-guid]');
      if (syncEpBtn?.dataset.syncEpisodeGuid && this.activeFeed) {
        const ep = this.activeFeed.episodes.find(
          (item) => item.guid === syncEpBtn.dataset.syncEpisodeGuid
        );
        if (ep) {
          this.openTapToSyncForEpisode(this.activeFeed, ep);
        }
        return;
      }

      // Music & Lyrics actions
      if (target.closest('#btn-music-pick-audio')) {
        const input = document.getElementById('music-audio-file-input') as HTMLInputElement | null;
        input?.click();
        return;
      }

      if (target.closest('#btn-music-clear-audio')) {
        this.clearMusicAudioFile();
        this.render();
        return;
      }

      if (target.closest('#btn-music-search-lyrics')) {
        void this.handleSearchLyrics();
        return;
      }

      const selectCandBtn = target.closest<HTMLElement>('[data-select-lyrics-idx]');
      if (selectCandBtn?.dataset.selectLyricsIdx) {
        const idx = Number(selectCandBtn.dataset.selectLyricsIdx);
        const cand = this.musicCandidates[idx];
        if (cand) {
          this.applyLyricsCandidate(cand);
        }
        return;
      }

      if (target.closest('#btn-music-open-tap-sync')) {
        this.openTapToSyncForMusic();
        return;
      }

      if (target.closest('#btn-music-launch-player')) {
        void this.handleLaunchMusicLesson();
      }
    });

    container.addEventListener('input', (e) => {
      const target = e.target as HTMLElement;
      if (target.id === 'podcast-rss-url-input') {
        this.rssInputValue = (target as HTMLInputElement).value;
      } else if (target.id === 'music-youtube-url-input') {
        this.musicYouTubeUrl = (target as HTMLInputElement).value;
      } else if (target.id === 'music-track-input') {
        this.musicTrackQuery = (target as HTMLInputElement).value;
      } else if (target.id === 'music-artist-input') {
        this.musicArtistQuery = (target as HTMLInputElement).value;
      } else if (target.id === 'music-lyrics-textarea') {
        this.musicLyricsText = (target as HTMLTextAreaElement).value;
        this.musicError = '';
        this.updateMusicStudyFitHost();
      }
    });

    container.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const target = e.target as HTMLElement;
      if (target.id === 'podcast-rss-url-input') {
        e.preventDefault();
        void this.handleFetchAndOpenFeed(this.rssInputValue, true);
      } else if (target.id === 'music-track-input' || target.id === 'music-artist-input') {
        e.preventDefault();
        void this.handleSearchLyrics();
      }
    });

    container.addEventListener('change', (e) => {
      const target = e.target as HTMLElement;
      if (target.id === 'music-audio-file-input') {
        const input = target as HTMLInputElement;
        const file = input.files?.[0];
        if (file) {
          void this.ingestMusicAudioFile(file);
        }
        input.value = '';
      }
    });
  }

  private async handleFetchAndOpenFeed(feedUrl: string, subscribeAfterLoad: boolean): Promise<void> {
    const trimmed = feedUrl.trim();
    if (!trimmed) {
      this.rssError = 'Paste a public https:// Mandarin podcast RSS link first.';
      this.render();
      return;
    }

    this.rssLoading = true;
    this.rssError = '';
    this.render();

    const result = await fetchPodcastFeed(trimmed);
    this.rssLoading = false;

    if (!result.ok) {
      const failed = result as { ok: false; error: string };
      this.rssError = failed.error;
      soundEffects.play('error', true);
      this.render();
      return;
    }

    this.activeFeed = result.feed;
    this.episodeLimit = 24;
    this.rssInputValue = '';

    if (subscribeAfterLoad || podcastLibraryStore.isSubscribed(result.feed.feedUrl)) {
      await podcastLibraryStore.upsertFeed(result.feed);
    }

    soundEffects.play('success', true);
    this.render();
  }

  private async handleToggleSubscription(feed: PodcastFeedPayload): Promise<void> {
    if (podcastLibraryStore.isSubscribed(feed.feedUrl)) {
      await podcastLibraryStore.removeFeed(feed.feedUrl);
      soundEffects.play('tap', true);
    } else {
      await podcastLibraryStore.upsertFeed(feed);
      soundEffects.play('success', true);
    }
    this.render();
  }

  private async ensureSubscribedThenBookmark(feed: PodcastFeedPayload, guid: string): Promise<void> {
    if (!podcastLibraryStore.isSubscribed(feed.feedUrl)) {
      await podcastLibraryStore.upsertFeed(feed);
    }
    await podcastLibraryStore.toggleBookmark(feed.feedUrl, guid);
    soundEffects.play('tap', true);
    this.render();
  }

  private async handleLaunchPodcastEpisode(
    feed: PodcastFeedPayload,
    episode: PodcastEpisode
  ): Promise<void> {
    this.launchingEpisodeGuid = episode.guid;
    this.rssError = '';
    this.render();

    try {
      const savedSrt = podcastLibraryStore.getEpisodeTranscript(feed.feedUrl, episode.guid);
      let srtText = savedSrt || '';
      let lineCount = savedSrt ? Math.max(1, (savedSrt.match(/-->/g) || []).length) : 0;
      let tierLabel = savedSrt ? 'Synced Transcript' : '';

      if (!srtText) {
        const resolved = await resolveEpisodeTranscript(episode);
        srtText = resolved.srt;
        lineCount = resolved.lineCount;
        tierLabel = resolved.sourceLabel;
      }

      if (!srtText) {
        srtText = buildAudioOnlyPlaceholderSrt(episode.title, episode.durationSec);
        lineCount = 1;
        tierLabel = 'Audio Only';
      }

      if (podcastLibraryStore.isSubscribed(feed.feedUrl)) {
        await podcastLibraryStore.markPlayed(feed.feedUrl, episode.guid);
      }

      const lesson: CuratedLesson = {
        id: `podcast_${episode.guid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)}`,
        title: episode.title,
        subtitle: `${feed.title} · ${tierLabel}`,
        level: 'Podcast',
        category: 'Podcast',
        videoUrl: episode.audioUrl,
        coverImage: feed.artworkUrl,
        inlineSrt: srtText,
        lineCount,
        durationLabel: formatEpisodeDuration(episode.durationSec) || undefined,
        mediaKind: 'audio',
        audioFileName: `${feed.title}.mp3`,
        durationSec: episode.durationSec
      };

      this.launchingEpisodeGuid = null;
      soundEffects.play('success', true);
      await this.options.onLaunchLesson(lesson);
    } catch {
      this.launchingEpisodeGuid = null;
      this.rssError = 'Unable to open this episode right now. Please try another episode.';
      soundEffects.play('error', true);
      this.render();
    }
  }

  private openTapToSyncForEpisode(feed: PodcastFeedPayload, episode: PodcastEpisode): void {
    const existingCustom = podcastLibraryStore.getEpisodeTranscript(feed.feedUrl, episode.guid);
    const seedText =
      existingCustom ||
      cleanShowNotesText(episode.description) ||
      `${episode.title}\n请在这里粘贴中文文本，然后点击对齐时间轴。`;

    lyricSyncStudioView.open({
      title: episode.title,
      artist: feed.title,
      rawLyrics: seedText,
      audioUrl: episode.audioUrl,
      durationSec: episode.durationSec,
      onSaveAndLaunch: async (payload) => {
        if (!podcastLibraryStore.isSubscribed(feed.feedUrl)) {
          await podcastLibraryStore.upsertFeed(feed);
        }
        await podcastLibraryStore.saveEpisodeTranscript(feed.feedUrl, episode.guid, payload.srt);
        await podcastLibraryStore.markPlayed(feed.feedUrl, episode.guid);

        const lesson: CuratedLesson = {
          id: `podcast_${episode.guid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)}`,
          title: payload.title || episode.title,
          subtitle: `${feed.title} · Synced .lrc`,
          level: 'Podcast',
          category: 'Podcast',
          videoUrl: episode.audioUrl,
          coverImage: feed.artworkUrl,
          inlineSrt: payload.srt,
          lineCount: payload.lineCount,
          durationLabel: formatEpisodeDuration(payload.durationSec || episode.durationSec) || undefined,
          mediaKind: 'audio',
          audioFileName: `${feed.title}.mp3`,
          durationSec: payload.durationSec || episode.durationSec
        };
        await this.options.onLaunchLesson(lesson);
      }
    });
  }

  private clearMusicAudioFile(): void {
    if (this.musicAudioBlobUrl) {
      URL.revokeObjectURL(this.musicAudioBlobUrl);
      this.musicAudioBlobUrl = '';
    }
    this.musicAudioFile = null;
    this.musicAudioDurationSec = undefined;
  }

  private async ingestMusicAudioFile(file: File): Promise<void> {
    this.clearMusicAudioFile();
    this.musicAudioFile = file;
    this.musicError = '';

    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      this.musicAudioBlobUrl = URL.createObjectURL(file);
      const probe = document.createElement('audio');
      probe.preload = 'metadata';
      probe.src = this.musicAudioBlobUrl;
      probe.onloadedmetadata = () => {
        if (Number.isFinite(probe.duration) && probe.duration > 0) {
          this.musicAudioDurationSec = Math.round(probe.duration);
          if (this.hostEl?.isConnected && this.subMode === 'music') {
            this.render();
          }
        }
      };
    }

    let id3Summary = '';
    try {
      const slice = file.slice(0, Math.min(file.size, 512 * 1024));
      const buffer = await slice.arrayBuffer();
      const meta = parseMp3Id3Metadata(buffer);
      if (meta.title && !this.musicTrackQuery.trim()) {
        this.musicTrackQuery = meta.title;
      }
      if (meta.artist && !this.musicArtistQuery.trim()) {
        this.musicArtistQuery = meta.artist;
      }
      if (meta.syncedLyricsLrc && !this.musicLyricsText.trim()) {
        this.musicLyricsText = meta.syncedLyricsLrc;
        id3Summary = 'Embedded synced ID3 lyrics loaded';
      } else if (meta.unsyncedLyrics && !this.musicLyricsText.trim()) {
        this.musicLyricsText = meta.unsyncedLyrics;
        id3Summary = 'Embedded ID3 lyrics loaded — ready for Tap-to-Sync';
      } else if (meta.title || meta.artist) {
        id3Summary = `ID3 tags read: ${[meta.title, meta.artist].filter(Boolean).join(' · ')}`;
      }
    } catch {
      // Non-fatal: fallback to filename parsing
    }

    if (!this.musicTrackQuery.trim()) {
      this.musicTrackQuery = file.name.replace(/\.(mp3|m4a|wav|ogg|aac|flac)$/i, '').replace(/[_-]+/g, ' ').trim();
    }

    this.musicStatus = id3Summary || `Audio loaded: ${file.name}`;
    soundEffects.play('success', true);
    this.render();
  }

  private async handleSearchLyrics(): Promise<void> {
    const track = this.musicTrackQuery.trim();
    const artist = this.musicArtistQuery.trim();
    if (!track && !artist) {
      this.musicError = 'Enter a song title (or artist) to look up Mandarin lyrics.';
      this.render();
      return;
    }

    this.musicSearching = true;
    this.musicError = '';
    this.musicStatus = '';
    this.render();

    const result = await searchSyncedLyrics({
      track: track || undefined,
      artist: artist || undefined,
      q: !track ? artist : undefined,
      durationSec: this.musicAudioDurationSec
    });

    this.musicSearching = false;
    if (!result.ok) {
      const failed = result as { ok: false; error: string };
      this.musicError = failed.error;
      this.musicCandidates = [];
      soundEffects.play('error', true);
      this.render();
      return;
    }

    this.musicCandidates = result.candidates;
    if (result.candidates.length === 0) {
      this.musicStatus = 'No matching lyrics found. Paste Mandarin lyrics below and use Tap-to-Sync.';
    } else {
      this.musicStatus = `Found ${result.candidates.length} lyric match${result.candidates.length === 1 ? '' : 'es'}.`;
      this.applyLyricsCandidate(result.candidates[0], false);
    }
    soundEffects.play('success', true);
    this.render();
  }

  private applyLyricsCandidate(candidate: LyricsCandidate, shouldRender = true): void {
    this.musicSelectedCandidateId = candidate.id;
    this.musicLyricsText = candidate.syncedLyrics || candidate.plainLyrics || '';
    if (!this.musicTrackQuery.trim()) this.musicTrackQuery = candidate.trackName;
    if (!this.musicArtistQuery.trim()) this.musicArtistQuery = candidate.artistName;
    this.musicError = '';
    this.musicStatus = candidate.hasSynced
      ? `Loaded synced .lrc for "${candidate.trackName}"`
      : `Loaded plain lyrics for "${candidate.trackName}" — tap Tap-to-Sync to align timings`;
    if (shouldRender) {
      soundEffects.play('tap', true);
      this.render();
    }
  }

  private openTapToSyncForMusic(): void {
    const rawLyrics = this.musicLyricsText.trim();
    if (!rawLyrics) {
      this.musicError = 'Find or paste Mandarin lyrics first, then tap Tap-to-Sync.';
      this.render();
      return;
    }

    const parsedYt = this.musicYouTubeUrl.trim() ? parseYouTubeUrl(this.musicYouTubeUrl.trim()) : null;

    lyricSyncStudioView.open({
      title: this.musicTrackQuery.trim() || 'Mandarin Song Study',
      artist: this.musicArtistQuery.trim(),
      rawLyrics,
      audioUrl: this.musicAudioBlobUrl || undefined,
      youtubeVideoId: parsedYt?.videoId,
      durationSec: this.musicAudioDurationSec,
      onSaveAndLaunch: async (payload) => {
        this.musicLyricsText = payload.lrc;
        this.musicTrackQuery = payload.title;
        this.musicArtistQuery = payload.artist;
        await this.launchMusicWithInput(payload.lrc, payload.title, payload.artist, payload.durationSec);
      }
    });
  }

  private async handleLaunchMusicLesson(): Promise<void> {
    const rawLyrics = this.musicLyricsText.trim();
    if (!rawLyrics) {
      this.musicError = 'Search or paste Mandarin lyrics before launching.';
      this.render();
      return;
    }

    await this.launchMusicWithInput(
      rawLyrics,
      this.musicTrackQuery.trim() || 'Mandarin Song Study',
      this.musicArtistQuery.trim(),
      this.musicAudioDurationSec
    );
  }

  private async launchMusicWithInput(
    rawLyrics: string,
    title: string,
    artist: string,
    durationSec?: number
  ): Promise<void> {
    const parsedYt = this.musicYouTubeUrl.trim() ? parseYouTubeUrl(this.musicYouTubeUrl.trim()) : null;
    const isYouTube = Boolean(parsedYt && !this.musicAudioFile);
    const fullTitle = artist && !title.includes(artist) ? `${title} — ${artist}` : title;

    try {
      const fit = analyzeLyricsStudyFit(rawLyrics, { durationSec });
      const level = fit?.estimatedHskBand || 'Music';

      const created = customLessonStore.createLesson({
        title: fullTitle,
        level,
        category: isYouTube ? 'YouTube Music' : 'Mandarin Music',
        rawInput: rawLyrics,
        mediaKind: isYouTube ? 'youtube' : 'audio',
        audioFileName: this.musicAudioFile?.name || (isYouTube ? undefined : `${title}.mp3`),
        durationSec,
        mediaUrl: !isYouTube && this.musicAudioBlobUrl ? this.musicAudioBlobUrl : undefined,
        youtubeVideoId: isYouTube ? parsedYt!.videoId : undefined,
        youtubeStartSec: isYouTube ? parsedYt!.startSeconds : undefined
      });

      if (this.musicAudioFile) {
        await offlinePackStore.cacheLocalMediaBlob(
          created.id,
          this.musicAudioFile,
          created.title,
          created.inlineSrt
        );
      }

      this.musicError = '';
      soundEffects.play('success', true);
      await this.options.onLaunchLesson(created, created.youtubeStartSec);
    } catch (err) {
      this.musicError = err instanceof Error ? err.message : 'Unable to launch song lesson.';
      soundEffects.play('error', true);
      this.render();
    }
  }

  private updateMusicStudyFitHost(): void {
    const host = document.getElementById('music-study-fit-host');
    if (!host) return;
    host.innerHTML = this.renderMusicStudyFitHtml();
  }

  private renderMusicStudyFitHtml(): string {
    const trimmed = this.musicLyricsText.trim();
    if (!trimmed) return '';
    const fit = analyzeLyricsStudyFit(trimmed, { durationSec: this.musicAudioDurationSec });
    if (!fit) return '';
    return `
      <div class="audio-fit-strip tabular-nums" data-music-study-fit="true">
        <span class="audio-fit-verdict">${escapeHtml(fit.verdict)}</span>
        <span aria-hidden="true">·</span>
        <span>${fit.knownPercent}% known</span>
        <span aria-hidden="true">·</span>
        <span>${fit.iPlusOneCount} i+1 lines</span>
        <span aria-hidden="true">·</span>
        <span>${escapeHtml(fit.estimatedHskBand)}</span>
        <span aria-hidden="true">·</span>
        <span>${fit.hanziPurityPercent}% Hanzi</span>
      </div>
    `;
  }

  private renderSubscribedShelf(feeds: SubscribedPodcastFeed[]): string {
    if (feeds.length === 0) return '';
    return `
      <section class="audio-studio-section" aria-label="Subscribed Mandarin Podcasts">
        <div class="audio-studio-section-head">
          <h3 class="audio-studio-section-title">Subscribed Feeds</h3>
          <span class="audio-studio-meta tabular-nums">${feeds.length} saved</span>
        </div>
        <div class="podcast-subscribed-list">
          ${feeds
            .map(
              (feed) => `
            <div class="podcast-subscribed-row">
              <button
                type="button"
                class="podcast-subscribed-open"
                data-open-podcast-feed="${escapeHtml(feed.feedUrl)}"
              >
                <span class="podcast-subscribed-title">${escapeHtml(feed.title)}</span>
                <span class="audio-studio-meta tabular-nums">
                  ${feed.episodes.length} episodes${feed.bookmarkedGuids.length > 0 ? ` · ${feed.bookmarkedGuids.length} bookmarked` : ''}
                </span>
              </button>
              <button
                type="button"
                class="studio-btn studio-btn-ghost text-xs min-h-[38px] px-2.5 shrink-0"
                data-unsubscribe-feed="${escapeHtml(feed.feedUrl)}"
                aria-label="Unsubscribe from ${escapeHtml(feed.title)}"
              >
                Remove
              </button>
            </div>
          `
            )
            .join('')}
        </div>
      </section>
    `;
  }

  private renderActiveFeedDetail(feed: PodcastFeedPayload): string {
    const subRecord = podcastLibraryStore.getFeed(feed.feedUrl);
    const isSub = Boolean(subRecord);
    const bookmarkedSet = new Set(subRecord?.bookmarkedGuids || []);
    const playedSet = new Set(subRecord?.playedGuids || []);
    const visibleEpisodes = feed.episodes.slice(0, this.episodeLimit);

    return `
      <section class="audio-studio-section" aria-label="Podcast Feed Episodes">
        <div class="podcast-detail-head">
          <button id="btn-podcast-back-directory" type="button" class="studio-btn studio-btn-ghost text-xs min-h-[40px] px-3">
            ← Directory
          </button>
          <div class="flex items-center gap-2 ml-auto">
            <button id="btn-podcast-refresh-feed" type="button" class="studio-btn text-xs min-h-[40px] px-3" ${this.rssLoading ? 'disabled' : ''}>
              ${this.rssLoading ? 'Refreshing…' : 'Refresh'}
            </button>
            <button id="btn-podcast-toggle-sub" type="button" class="studio-btn ${isSub ? '' : 'studio-btn-primary'} text-xs min-h-[40px] px-3.5">
              ${isSub ? 'Subscribed' : '+ Subscribe'}
            </button>
          </div>
        </div>

        <div class="podcast-detail-banner">
          <div class="min-w-0">
            <h3 class="podcast-detail-title">${escapeHtml(feed.title)}</h3>
            <div class="audio-studio-meta tabular-nums">
              ${feed.author ? `${escapeHtml(feed.author)} · ` : ''}${feed.episodes.length} episodes
            </div>
            ${
              feed.description
                ? `<p class="podcast-detail-desc">${escapeHtml(feed.description.slice(0, 220))}</p>`
                : ''
            }
          </div>
        </div>

        <div class="podcast-episode-list" role="list">
          ${visibleEpisodes
            .map((ep) => {
              const savedCustom = Boolean(subRecord?.customTranscripts?.[ep.guid]);
              const tier = savedCustom ? 'transcript' : classifyEpisodeTranscriptTier(ep);
              const tierLabel = savedCustom
                ? 'Synced Transcript'
                : tier === 'transcript'
                  ? 'Transcript Ready'
                  : tier === 'show_notes'
                    ? 'Show Notes'
                    : 'Audio Only';
              const isBookmarked = bookmarkedSet.has(ep.guid);
              const isPlayed = playedSet.has(ep.guid);
              const isLaunching = this.launchingEpisodeGuid === ep.guid;
              const metaParts = [
                formatEpisodeDuration(ep.durationSec),
                formatEpisodeDate(ep.pubDate),
                tierLabel,
                isPlayed ? 'Played' : ''
              ].filter(Boolean);

              return `
                <article class="podcast-episode-row" role="listitem">
                  <div class="podcast-episode-main">
                    <div class="podcast-episode-title">${escapeHtml(ep.title)}</div>
                    <div class="audio-studio-meta tabular-nums">${metaParts.map(escapeHtml).join(' · ')}</div>
                  </div>
                  <div class="podcast-episode-actions">
                    <button
                      type="button"
                      class="studio-btn studio-btn-ghost text-xs min-h-[40px] px-2.5"
                      data-bookmark-guid="${escapeHtml(ep.guid)}"
                      aria-pressed="${isBookmarked}"
                      aria-label="${isBookmarked ? 'Remove bookmark' : 'Bookmark episode'}"
                    >
                      ${isBookmarked ? '★' : '☆'}
                    </button>
                    <button
                      type="button"
                      class="studio-btn text-xs min-h-[40px] px-3"
                      data-sync-episode-guid="${escapeHtml(ep.guid)}"
                    >
                      Tap-to-Sync
                    </button>
                    <button
                      type="button"
                      class="studio-btn studio-btn-primary text-xs min-h-[40px] px-3.5"
                      data-study-episode-guid="${escapeHtml(ep.guid)}"
                      ${isLaunching ? 'disabled' : ''}
                    >
                      ${isLaunching ? 'Opening…' : 'Study'}
                    </button>
                  </div>
                </article>
              `;
            })
            .join('')}
        </div>

        ${
          feed.episodes.length > visibleEpisodes.length
            ? `
          <div class="pt-2 flex justify-center">
            <button id="btn-podcast-load-more" type="button" class="studio-btn text-xs min-h-[42px] px-4">
              Show More Episodes (${feed.episodes.length - visibleEpisodes.length} remaining)
            </button>
          </div>
        `
            : ''
        }
      </section>
    `;
  }

  private renderPodcastsPane(): string {
    const subscribed = podcastLibraryStore.getFeeds();
    const filteredDir = this.directory.filter((entry) =>
      matchesDirectoryHsk(entry, this.directoryFilter)
    );

    return `
      <div class="audio-rss-bar">
        <input
          id="podcast-rss-url-input"
          type="url"
          class="custom-lesson-input flex-1 min-w-0"
          placeholder="Paste any Mandarin podcast RSS URL (https://...)"
          value="${escapeHtml(this.rssInputValue)}"
          aria-label="Podcast RSS feed URL"
        />
        <button
          id="btn-podcast-subscribe"
          type="button"
          class="studio-btn studio-btn-primary text-xs min-h-[44px] px-4 shrink-0"
          ${this.rssLoading ? 'disabled' : ''}
        >
          ${this.rssLoading ? 'Loading…' : 'Load Feed'}
        </button>
      </div>

      ${
        this.rssError
          ? `<div class="audio-studio-error" role="alert">${escapeHtml(this.rssError)}</div>`
          : ''
      }

      ${
        this.activeFeed
          ? this.renderActiveFeedDetail(this.activeFeed)
          : `
        ${this.renderSubscribedShelf(subscribed)}

        <section class="audio-studio-section" aria-label="Curated Mandarin Podcast Directory">
          <div class="audio-studio-section-head">
            <h3 class="audio-studio-section-title">Mandarin Podcast Directory</h3>
            <div class="audio-hsk-filters" role="group" aria-label="Filter podcasts by HSK level">
              ${(
                [
                  ['all', 'All'],
                  ['hsk12', 'HSK 1–2'],
                  ['hsk34', 'HSK 3–4'],
                  ['hsk56', 'HSK 5–6']
                ] as Array<[HskDirectoryFilter, string]>
              )
                .map(
                  ([key, label]) => `
                <button
                  type="button"
                  class="audio-filter-btn ${this.directoryFilter === key ? 'is-active' : ''}"
                  data-podcast-hsk="${key}"
                  aria-pressed="${this.directoryFilter === key}"
                >
                  ${label}
                </button>
              `
                )
                .join('')}
            </div>
          </div>

          ${
            filteredDir.length === 0
              ? `<div class="audio-studio-empty">Loading verified Mandarin podcast feeds…</div>`
              : `
            <div class="podcast-directory-grid">
              ${filteredDir
                .map((entry) => {
                  const isSub = podcastLibraryStore.isSubscribed(entry.feedUrl);
                  const metaLine = [
                    entry.hskBand,
                    entry.category,
                    entry.hasTranscriptTag ? 'Transcripts Included' : ''
                  ]
                    .filter(Boolean)
                    .join(' · ');

                  return `
                    <div class="podcast-dir-card">
                      <div class="podcast-dir-title">${escapeHtml(entry.title)}</div>
                      <div class="audio-studio-meta">${escapeHtml(metaLine)}</div>
                      <p class="podcast-dir-desc">${escapeHtml(entry.description)}</p>
                      <div class="podcast-dir-actions">
                        <button
                          type="button"
                          class="studio-btn text-xs min-h-[40px] px-3"
                          data-open-podcast-feed="${escapeHtml(entry.feedUrl)}"
                          data-auto-subscribe="false"
                        >
                          Browse Episodes
                        </button>
                        <button
                          type="button"
                          class="studio-btn ${isSub ? '' : 'studio-btn-primary'} text-xs min-h-[40px] px-3"
                          data-open-podcast-feed="${escapeHtml(entry.feedUrl)}"
                          data-auto-subscribe="true"
                        >
                          ${isSub ? 'Subscribed' : '+ Subscribe'}
                        </button>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          `
          }
        </section>
      `
      }
    `;
  }

  private renderMusicPane(): string {
    const audioMeta = this.musicAudioFile
      ? `${this.musicAudioFile.name}${this.musicAudioDurationSec ? ` · ${formatClockTime(this.musicAudioDurationSec)}` : ''}`
      : '';

    return `
      <section class="audio-studio-section" aria-label="Song Audio or YouTube Source">
        <div class="audio-studio-section-head">
          <h3 class="audio-studio-section-title">1. Song Source (MP3 or YouTube)</h3>
          <span class="audio-studio-meta">Auto-reads ID3v2 tags &amp; lyrics</span>
        </div>

        <div class="music-source-row">
          <input
            id="music-audio-file-input"
            type="file"
            accept=".mp3,.m4a,.wav,.ogg,audio/*"
            class="hidden"
          />
          <button id="btn-music-pick-audio" type="button" class="studio-btn text-xs min-h-[44px] px-3.5 shrink-0">
            Choose MP3 / Audio
          </button>
          <input
            id="music-youtube-url-input"
            type="url"
            class="custom-lesson-input flex-1 min-w-0"
            placeholder="Or paste a YouTube song link (https://youtu.be/...)"
            value="${escapeHtml(this.musicYouTubeUrl)}"
            aria-label="YouTube song link"
          />
        </div>

        ${
          audioMeta
            ? `
          <div class="music-attached-row">
            <span class="audio-studio-meta tabular-nums truncate">Audio ready: ${escapeHtml(audioMeta)}</span>
            <button id="btn-music-clear-audio" type="button" class="studio-btn studio-btn-ghost text-xs min-h-[34px] px-2.5">
              Remove
            </button>
          </div>
        `
            : ''
        }
      </section>

      <section class="audio-studio-section" aria-label="Find Synced Lyrics">
        <div class="audio-studio-section-head">
          <h3 class="audio-studio-section-title">2. Find Synced Lyrics (.lrc)</h3>
          <span class="audio-studio-meta">Zero-key LRCLIB lookup</span>
        </div>

        <div class="music-search-grid">
          <input
            id="music-track-input"
            type="text"
            class="custom-lesson-input"
            placeholder="Song title (e.g. 稻香, 晴天, 月亮代表我的心)"
            value="${escapeHtml(this.musicTrackQuery)}"
            aria-label="Song title"
          />
          <input
            id="music-artist-input"
            type="text"
            class="custom-lesson-input"
            placeholder="Artist (optional, e.g. 周杰伦)"
            value="${escapeHtml(this.musicArtistQuery)}"
            aria-label="Artist name"
          />
          <button
            id="btn-music-search-lyrics"
            type="button"
            class="studio-btn studio-btn-primary text-xs min-h-[44px] px-4 shrink-0"
            ${this.musicSearching ? 'disabled' : ''}
          >
            ${this.musicSearching ? 'Searching…' : 'Find Synced Lyrics'}
          </button>
        </div>

        ${
          this.musicError
            ? `<div class="audio-studio-error" role="alert">${escapeHtml(this.musicError)}</div>`
            : ''
        }
        ${
          this.musicStatus
            ? `<div class="audio-studio-status" role="status" aria-live="polite">${escapeHtml(this.musicStatus)}</div>`
            : ''
        }

        ${
          this.musicCandidates.length > 0
            ? `
          <div class="music-candidates-list" role="list" aria-label="Lyrics search results">
            ${this.musicCandidates
              .slice(0, 6)
              .map((cand, idx) => {
                const isSelected = cand.id === this.musicSelectedCandidateId;
                const meta = [
                  cand.artistName,
                  formatTrackDuration(cand.durationSec),
                  cand.hasSynced ? 'Synced .lrc' : 'Plain Lyrics'
                ]
                  .filter(Boolean)
                  .join(' · ');

                return `
                  <button
                    type="button"
                    class="music-candidate-row ${isSelected ? 'is-selected' : ''}"
                    data-select-lyrics-idx="${idx}"
                    role="listitem"
                  >
                    <span class="music-candidate-title">${escapeHtml(cand.trackName)}</span>
                    <span class="audio-studio-meta tabular-nums">${escapeHtml(meta)}</span>
                  </button>
                `;
              })
              .join('')}
          </div>
        `
            : ''
        }
      </section>

      <section class="audio-studio-section" aria-label="Lyrics Editor and Launch">
        <div class="audio-studio-section-head">
          <h3 class="audio-studio-section-title">3. Review Lyrics &amp; Study Fit</h3>
          <span class="audio-studio-meta">Supports .lrc, .srt, or plain Mandarin lyrics</span>
        </div>

        <textarea
          id="music-lyrics-textarea"
          rows="6"
          class="custom-lesson-textarea"
          placeholder="[00:12.40]对这个世界如果你有太多的抱怨&#10;[00:16.20]跌倒了就不敢继续往前走"
          aria-label="Song lyrics"
        >${escapeHtml(this.musicLyricsText)}</textarea>

        <div id="music-study-fit-host">${this.renderMusicStudyFitHtml()}</div>

        <div class="music-launch-footer">
          <button id="btn-music-open-tap-sync" type="button" class="studio-btn text-xs min-h-[44px] px-4">
            Tap-to-Sync Lyrics
          </button>
          <button id="btn-music-launch-player" type="button" class="studio-btn studio-btn-primary text-xs min-h-[44px] px-5">
            Launch in Player
          </button>
        </div>
      </section>
    `;
  }

  private render(): void {
    if (!this.hostEl) return;
    this.hostEl.className = 'audio-studio-shell';
    this.hostEl.innerHTML = `
      <div class="segmented-control audio-studio-subtabs w-full grid grid-cols-2" role="tablist" aria-label="Podcasts and Music modes">
        <button
          type="button"
          role="tab"
          class="segmented-btn py-2 ${this.subMode === 'podcasts' ? 'is-active' : ''}"
          data-audio-studio-mode="podcasts"
          aria-selected="${this.subMode === 'podcasts'}"
        >
          Podcasts
        </button>
        <button
          type="button"
          role="tab"
          class="segmented-btn py-2 ${this.subMode === 'music' ? 'is-active' : ''}"
          data-audio-studio-mode="music"
          aria-selected="${this.subMode === 'music'}"
        >
          Music &amp; Lyrics
        </button>
      </div>

      ${this.subMode === 'podcasts' ? this.renderPodcastsPane() : this.renderMusicPane()}
    `;
  }
}
