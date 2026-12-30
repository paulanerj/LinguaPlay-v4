/**
 * PURPOSE: Phase 62 — Client Adapter for LRCLIB Synced Lyrics Lookup (`/api/lyrics-lookup`, Zero DOM).
 * WHY THIS EXISTS: Queries the stateless /api/lyrics-lookup endpoint to pair any MP3 or YouTube
 *                  Mandarin song with synced .lrc or plain lyrics, degrading cleanly offline.
 */

export interface LyricsCandidate {
  id: number;
  trackName: string;
  artistName: string;
  albumName: string;
  durationSec: number;
  syncedLyrics: string | null;
  plainLyrics: string | null;
  hasSynced: boolean;
  hanziCount: number;
  isMandarin: boolean;
}

export interface LyricsSearchParams {
  q?: string;
  track?: string;
  artist?: string;
  album?: string;
  durationSec?: number;
}

export type LyricsClientResult =
  | { ok: true; candidates: LyricsCandidate[] }
  | { ok: false; error: string };

export async function searchSyncedLyrics(
  params: LyricsSearchParams,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {}
): Promise<LyricsClientResult> {
  const q = String(params.q || '').trim();
  const track = String(params.track || '').trim();
  const artist = String(params.artist || '').trim();
  const album = String(params.album || '').trim();

  if (!q && !track) {
    return { ok: false, error: 'Enter a song title or artist to search for lyrics.' };
  }

  const fn = options.fetchImpl || (typeof fetch !== 'undefined' ? fetch : undefined);
  if (!fn) {
    return { ok: false, error: 'Lyrics lookup is unavailable in this environment.' };
  }

  const sp = new URLSearchParams();
  if (track) sp.set('track', track);
  if (artist) sp.set('artist', artist);
  if (album) sp.set('album', album);
  if (!track && q) sp.set('q', q);
  if (
    typeof params.durationSec === 'number' &&
    Number.isFinite(params.durationSec) &&
    params.durationSec > 0
  ) {
    sp.set('duration', String(Math.round(params.durationSec)));
  }

  try {
    const res = await fn(`/api/lyrics-lookup?${sp.toString()}`, {
      method: 'GET',
      credentials: 'same-origin',
      signal: options.signal,
      headers: { Accept: 'application/json' }
    });

    const contentType = res.headers?.get?.('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        error: 'Lyrics lookup is unavailable offline. Paste lyrics manually or use Tap-to-Sync.'
      };
    }

    const payload = (await res.json()) as {
      ok?: boolean;
      error?: string;
      candidates?: LyricsCandidate[];
    };

    if (!res.ok || !payload.ok || !Array.isArray(payload.candidates)) {
      return {
        ok: false,
        error: payload.error || 'Could not find lyrics right now. Paste lyrics manually instead.'
      };
    }

    return { ok: true, candidates: payload.candidates };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, error: 'Lyrics lookup cancelled.' };
    }
    return {
      ok: false,
      error: 'Unable to reach lyrics catalog. Paste lyrics manually or use Tap-to-Sync.'
    };
  }
}

export function formatTrackDuration(durationSec?: number): string {
  if (!durationSec || !Number.isFinite(durationSec) || durationSec <= 0) return '';
  const total = Math.round(durationSec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
