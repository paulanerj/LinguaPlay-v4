# LinguaPlay Content Factory Pipeline (Phase 56)

Standalone Node.js ESM CLI toolkit for verifying public-domain Mandarin media streams, generating verbatim Simplified Hanzi + plain English `.srt` subtitles, enforcing an automated quality gate, and publishing directly into `public/data/catalog.json` with **zero client browser bundle impact**.

## Prerequisites

1. **Node.js 20+** and project dependencies installed (`npm install`).
2. **`ffmpeg` & `ffprobe`** available in `PATH`:
   - macOS: `brew install ffmpeg`
   - Ubuntu/Debian: `sudo apt-get install ffmpeg`
3. **`GEMINI_API_KEY`** exported in your shell environment (never hardcoded or committed):
   ```bash
   export GEMINI_API_KEY="your-key-here"
   ```
   *(Optional offline fallback: install OpenAI `whisper` CLI and pass `--whisper`.)*

## CLI Commands

### 1. Verify All Stream URLs (`sources.json` + `public/data/catalog.json`)
```bash
npm run curate:verify
```
Probes every primary and fallback media URL via HTTP `HEAD` / byte-range `GET` (following redirects), verifying HTTP `200`/`206` and valid media `Content-Type`, and prints a pass/fail summary table. Pass `--json` for machine-readable output.

### 2. Transcribe, Gloss, Quality-Gate & Publish a Single Film
```bash
npm run curate:media -- --id street_angel
```
Process all queued items in `scripts/content-factory/sources.json`:
```bash
npm run curate:media -- --all
```
Useful flags:
- `--dry-run` — preview chunk plan without downloading or calling Gemini API
- `--chunk-minutes 10` — audio segment length (default `10` min)
- `--overlap-sec 8` — overlap window for clean boundary deduplication (default `8` sec)
- `--whisper` — use local `whisper` CLI for Pass 1 instead of Gemini Audio (`gemini-3.5-transcribe`)

> **Resumable by default:** Extracted 16kHz mono chunks and per-chunk cue checkpoints are saved under `.cache/content-factory/<id>/`, so interrupted 90–120 minute runs resume immediately without re-transcribing completed chunks.

### 3. Run Quality Gate Standalone on Any `.srt`
```bash
node scripts/content-factory/quality-gate.mjs --srt public/data/subtitles/street_angel.srt --duration 5429
```

## Automated Quality Gate Rules (`quality-gate.mjs`)
Before promoting any subtitle file to `public/data/catalog.json`, the gate verifies:
- **Valid SRT syntax & strictly monotonic timestamps** (`start < end`, non-decreasing start times).
- **Target-language purity (`>= 80%` Hanzi ratio)** on primary lines—automatically rejects garbled English `.asr.srt` tracks.
- **Repetition loop detection**—rejects ASR hallucinations repeating the same phrase `>= 5` consecutive cues.
- **Honest coverage classification**—marks `subtitleCoverage: "full"` **only** when `lineCount >= 50` AND `lastCueSec / durationSec >= 0.70`; otherwise marks `"starter"`.

## Scaling from 4 Classics to 100+ Titles
1. Add verified public-domain or Creative Commons entries to `scripts/content-factory/sources.json` using `_schemaTemplate`.
2. Run `npm run curate:verify` to confirm all primary and fallback URLs return `200`/`206`.
3. Run `npm run curate:media -- --id <new_id>` (or `--all`).
4. Commit `public/data/subtitles/<new_id>.srt` and the atomically updated `public/data/catalog.json`—the app automatically loads the new title lazily via IndexedDB (`linguaplay_srt_cache_v1`) with zero JS bundle bloat.
