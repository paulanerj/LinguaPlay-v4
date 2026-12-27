# LinguaPlay — Locked-Down State Capture & Project Manager Handoff

**Snapshot Date:** 2026-12-26  
**Baseline Status:** **v0.7.0 LOCKED & VERIFIED GREEN — ALL PHASES 1–56 + 5/5 FULL-LENGTH CLASSIC CHINESE CINEMA SUBTITLES SHIPPED** (`tsc --noEmit` = 0 errors, `vite build` = green with `0.00 kB` client bundle growth, ESLint Firestore rules = 0 errors, Jest unit suite = 91/91 passing across 10 suites, Playwright E2E = 20/20 passing at `390×844` & `1440×900`)  
**Role Split:** Project Manager (Strategy, Discovery, Spec & Prioritization) ↔ Lead Engineer (Implementation, Constitutional Integrity & Build Ownership)  
**Stack:** TypeScript (~5.8), Vite 6, Tailwind CSS v4 (`@tailwindcss/vite`), Zero-framework Vanilla DOM Architecture, Firebase Auth (Google Popup) + Firestore (explicit `firestoreDatabaseId`), Web Workers, IndexedDB + Cache API + `localStorage`, PWA (`vite-plugin-pwa`), CC-CEDICT (`cedict-json` ~120K entries, gzip-served)

---

## 1. Non-Negotiable Constitutional & UX Invariants (Lockdown Rules)

Any experiment or PM spec **must preserve** these frozen laws before engineering begins:

1. **Runtime Constitution (`CONSTITUTION.md` — RC-1):**
   - **Temporal Authority:** `video.currentTime` (for local/curated video & audio) or `YouTubePlaybackAdapter.getCurrentTime()` via the `engineLoop.ts` RC-1 Clock Bridge (for YouTube lessons) is the sole read-only temporal authority fed into frozen `syncSubtitles(currentTime)`. Never introduce independent subtitle timers or predictive progression.
   - **Deterministic Pipeline:** Identical media + SRT + lexicon state must yield identical segmentation, subtitle sequence, attention targeting, and memory event order.
   - **Explicit Lexicon Authority:** Runtime always declares `FALLBACK` (instant curated baseline) vs `FULL` (off-thread 120K CC-CEDICT Web Worker with Cache Storage + main-thread fallback).
   - **Unidirectional State:** `Event → State → Subscriber → UI`. UI must never mutate core truth outside `state.ts` / `engineLoop.ts`.
   - **Frozen Core Modules (11 files — byte-for-byte untouched across Sprints 1–7):** `app.ts`, `subtitleSync.ts`, `subtitleParser.ts`, `subtitleRenderer.ts`, `tokenTrie.ts`, `segmentationPostProcessor.ts`, `dictionaryEngine.ts`, `attentionEngine.ts`, `learningMemory.ts`, `state.ts`, `uiBindings.ts`.
2. **Zero Video Jump Invariant (`docs/ui_contract_v2.md`):**
   - Clicking study elements, toggling View drawers, opening modals/importers/Anki export, opening Subtitle Sync, toggling Handwriting & Radical lookup, or switching across Video, Audio-Only Podcast, and YouTube Embed lessons **must NEVER cause `#video-surface` to jump or resize (`<= 1px`)**.
   - Enforced automatically by Playwright E2E guardrails at `390×844` and `1440×900`.
3. **Layout & Mobile Ergonomics:**
   - Strictly two isolated zones: **Zone 1 (Learning Core)** and **Zone 2 (Study Workspace)**.
   - Desktop (`>= 900px`): two-column split with independent scroll. Mobile (`< 768px`): compact `48px` top bar, fixed `16:9` video surface, slide-up Media & Options Bottom Sheet, `56px` bottom thumb tab bar (`>= 44px` hit targets).
   - Clean UI discipline: no telemetry/debug indicators in learner views, tabular numerals (`tabular-nums`), WCAG AA contrast across Daylight & Dark Cinema themes, single-line controls, and zero startup network overhead for optional external embeds.
4. **Offline-First Cloud Architecture (Phase 44 Shipped):**
   - Firebase Auth (`signInWithPopup` Google Sign-In) + Firestore (`firestoreDatabaseId`: `ai-studio-linguaplay-3945068f-f54d-4d29-9ad5-0b7967531c85`) provisioned and rules deployed via Eight Pillars security pipeline (`firebase-blueprint.json`, `security_spec.md`, ESLint-verified `firestore.rules`).
   - 100% offline-first: signed-out learners have zero Firestore sync traffic and full local functionality; signed-in verified learners get conflict-free debounced cross-device sync across all 8 learner stores.

---

## 2. Shipped Surface Map (Phases 1–56 · v0.7.0 Locked)

### Zone 1 — Learning Core (Always-On Immersion Surface)
- **Cinema Video Player & MediaPlaybackAdapter Seam (`js/ui/cinemaPlayerController.ts`, `js/engine/mediaPlaybackAdapter.ts`, `js/data/classicFilmsManifest.ts`):**
  - Custom scrim HUD, cue-ticked seek timeline, `-5s` / `+5s` skips, A–B segment looping, automatic silent-gap skipper (`> 2.5s`), playback speed cycling, volume/mute, fullscreen, keyboard shortcuts, and automatic Archive.org `512KB MP4` → `640×480 H.264` mirror fallback across all 5 Classic Chinese Films.
  - Dynamically binds to `HtmlMediaPlaybackAdapter` (`'video'` / `'audio'`) or `YouTubePlaybackAdapter` (`'youtube'`) via `subscribeActiveMediaAdapter`, honoring capability flags (`canCaptureFrame()`, `canCacheOffline()`).
- **Toggleable Demo Film on Startup & Welcome Stage Overlay (`js/engine/demoStartupPrefs.ts`, `js/ui/demoStartupView.ts`, `css/modules/demo-startup.css` — v0.6.1):**
  - Controlled via **Studio Settings → Media & App → Demo Film on Startup** (`linguaplay_autoload_demo_v1`, default `true`, round-tripped in Portable JSON Backups).
  - When toggled OFF, pauses initial demo playback and presents a calm minimal dark cinema Welcome Stage Overlay inside fixed 16:9 `#video-surface` (`<= 1px` Zero Video Jump) offering **Resume Last Lesson** (when watch history exists), **Open Lesson Library**, and **Import Video / Audio / YouTube**.
- **YouTube Embed + Paired SRT/VTT Immersion Stage (`js/engine/youtubeUrlParser.ts`, `js/engine/youtubePlaybackAdapter.ts`, `js/ui/youtubeStageView.ts`, `css/modules/youtube-stage.css` — Phase 54):**
  - Pure zero-DOM URL parser validating `youtube.com/watch?v=`, `youtu.be/`, `/shorts/`, `/embed/`, `m.youtube.com`, raw 11-char IDs, and `?t=`/`&start=` timestamps into privacy-enhanced `https://www.youtube-nocookie.com/embed/...` embeds.
  - Lazy-loads `https://www.youtube.com/iframe_api` ONLY when a YouTube lesson opens (zero startup overhead).
  - Preserves fixed `16:9` `#video-surface` geometry (Zero Video Jump `<= 1px`), clickable Hanzi overlay, Cinema HUD scrubbing/speed/A–B loop, Subtitle Sync Fine-Tuner, all Study Workspace tabs, and calm offline / embed-blocked (`2`/`5`/`100`/`101`/`150`) fallback banner while keeping transcripts & study tools usable.
- **Audio-Only Podcast Stage (`js/ui/audioStageView.ts` — Phase 50):**
  - Renders a calm waveform & progress stage inside fixed `16:9` `#video-surface` for `.mp3`/`.m4a`/`.wav`/`.ogg` + `.lrc`/`.srt` lessons with full clickable-subtitle parity and Zero Video Jump.
- **Interactive Subtitle Overlay (`js/ui/learningCoreController.ts`):**
  - Clickable HSK & 5-stage familiarity color-coded Hanzi tokens, Simplified/Traditional toggle, Smart Pinyin fade, adjustable typography scale (`--sub-scale`), 3-mode English overlay translation (`Show` / `Tap to Reveal` / `Hidden`), and elevated clearance above the seek bar.
- **Quick Word & Sentence Meaning Strips (`js/ui/learningCoreController.ts`):**
  - Concise register tags (CC-CEDICT leading parentheticals stripped cleanly), tone-marked pinyin + spoken tone sandhi (`一`, `不`, 3rd+3rd), 5-stage familiarity bar, Mandarin TTS voice/rate + Auto-Speak, Save Card, and Natural/Literal sentence translation.
- **Subtitle Sync Fine-Tuner (`js/ui/subtitleSyncView.ts`, `js/engine/subtitleTimingOffset.ts` — Phase 51):**
  - Per-lesson `±100ms` / `±500ms` sync offset bar + two-point linear drift alignment (`Anchor A` + `Anchor B`) persisted per lesson, included in JSON backups, and synced seamlessly across Video, Audio, and YouTube lessons.

### Zone 2 — Study Workspace (5 Learner Tabs + Conditional Dev Tab)
1. **Transcript / Lines (`js/ui/transcriptController.ts`):**
   - Consolidated 3-control bar (`Search`, `i+1 Vocab` with live count, `View` drawer for Focus Mode, Reader View, Auto-Follow, Thumb Scrub Rail, and Subtitle Sync).
   - Virtualized 60fps list for 3,000+ lines; filters for `All`, `i+1`, `New`, `Saved`, `Bookmarks`, `HSK 1–2`, `HSK 3–4`, and **`HSK 5–6`** (Phase 48).
   - Unified comprehension status strip, one-tap **Mark Rest of Line Known**, **Scene i+1 Vocab Briefing**, and persistent bookmarks (`bookmarkStore.ts`).
2. **Word Study (`js/ui/wordStudyController.ts`, `js/ui/hanziLookupPadView.ts`, `js/engine/hanziLookupEngine.ts` — Phase 49):**
   - **Global 120K Dictionary Search** (`/` shortcut, off-thread `lexiconWorker.ts`) + **Multi-Character Handwriting Canvas & Kangxi Radical Lookup Pad** inside `#pane-word` (Zero Video Jump, pure stroke-vector matching against cached/bundled Hanzi medians).
   - **4 Sub-Tabs:** `Context` (occurrences, grammar tags, Personal Word Note), `Write` (9,000-character stroke lab + clickable radical decomposition), `Shadow` (live YIN F0 pitch-tracking), `Phrases` (120K dictionary compounds).
3. **Sentence Lab (`js/ui/sentenceLabController.ts`):**
   - **5 Sub-Modes:** `Builder` (with English meaning target + hard-mode toggle), `Cloze`, `Dictate`, `Shadow`, and `Grammar` (55+ Mandarin patterns + Full Lesson Grammar Index).
4. **Review (`js/ui/savedAndDevController.ts`, `js/ui/ankiExportView.ts`, `js/engine/ankiBundleExporter.ts` — Phase 46):**
   - **5 Sub-Views:** `Deck` (media flashcards, `+ Mine Scene`, **Rich Anki `.zip` Media Package Export** with captured `.jpg` frames for video lessons and clean zero-broken-`<img>` cards for audio/YouTube lessons, HSK tags, personal notes, and tone sandhi + quiet `.tsv` option, plus `Clips`), `FSRS` (3 modes, swipe + working `Space` / `1–4` keyboard shortcuts), `Write` (blind-recall quiz), `Tones` (4×4 Tone-Pair Matrix), `Audio` (Hands-Free Commute Review).
5. **Progress & Cloud Sync (`js/ui/progressController.ts`, `js/ui/cloudSyncView.ts`, `js/engine/cloudSyncEngine.ts`, `js/engine/cloudSyncMerger.ts`, `js/engine/firebaseClient.ts` — Phases 44, 45, 47 & 48):**
   - **Cloud Sync Card (Phase 44):** Calm Google Sign-In (`signInWithPopup`), profile display, manual **Sync Now**, Sign Out, and quota/offline error handling inside `#pane-progress` with Zero Video Jump (`<= 1px`). Conflict-free real-time sync across all 8 stores (`progress`, `wordStatuses`, `wordNotes`, `toneStats`, `subtitleSync`, `mediaCards` without base64 blobs, `bookmarks`, and `customLessons` without `blob:` URLs), debounced saves (`1800ms`), digest no-op skip, and `isApplyingRemote` loop guard.
   - **Today's 5-Minute Session** guided 3-step daily habit card + **Words Moving to Known** weekly velocity chart (Phase 47).
   - **HSK 1–6 & HSK 3.0 Mastery Bands** (`hskBandsView.ts`, expandable band drill-down, Phase 48).
   - **Bulk Vocabulary Importer** (`vocabImporterModal.ts`, `vocabImporter.ts` — HSK 1–6 presets + Pleco/Skritter/Hack Chinese/CSV/TSV paste & upload with mandatory diff preview and 10s Undo toast, Phase 45).
   - Daily Review Goal ring, Current & Best Streak, Continue Watching, Immersion Readiness KPIs, 12-Week Heatmap, 5-Stage Vocab Bank Explorer, 7-Day FSRS Forecast, and hardened **Portable JSON Backup Export/Import** (restores all 8 learner stores including YouTube lessons cleanly).
6. **Scalable Verified Catalog, 5-Film Classic Cinema Showcase & Studio Settings (`public/data/catalog.json`, `js/engine/catalogRegistry.ts`, `js/engine/subtitleCacheStore.ts`, `js/ui/catalogFilterView.ts`, `js/ui/libraryModalController.ts`, `js/data/classicFilmsManifest.ts`, `js/ui/mobileSheetController.ts`, `js/ui/offlinePackView.ts`, `js/engine/offlinePackStore.ts` — Phases 50, 52, 54, 55 & v0.7.0):**
   - **Verified Catalog Architecture (Phase 55):** `public/data/catalog.json` is the scalable manifest source of truth (11 curated verified entries ready to scale to 100+ titles), loaded by zero-DOM `catalogRegistry.ts` with `localStorage` snapshot fallback (`linguaplay_catalog_manifest_v1`) and offline baseline fallback.
   - **Mobile Startup Performance Rule:** Only default *Princess Iron Fan* remains inline-bundled in `js/data/bundledSubtitles.ts` for instant Frame 1 startup; all other catalog subtitles under `public/data/subtitles/*.srt` are lazily fetched on first open and cached in IndexedDB (`linguaplay_srt_cache_v1`) via `subtitleCacheStore.ts` with Safari timeout guards and HTML-proxy rejection.
   - **Scalable Curated Discovery UI (`js/ui/catalogFilterView.ts`, `css/modules/catalog-filter.css`):** Instant English/Hanzi/tag search (`#catalog-search-input`), format tabs (`All`, `Classic Film`, `Scenes`, auto-hiding 0-count formats like `Short`/`Podcast`/`YouTube`), HSK 1–6 band filters (`All HSK`, `HSK 1–2`, `HSK 3–4`, `HSK 5–6`), and honest **`Full Subtitles Only`** toggle (`#toggle-full-subtitles-only`).
   - **5 Verified Public-Domain Mandarin Classics (`Classic Film` filter — 5/5 at 100% Full Synced Bilingual Subtitles, 3,027 Total Cues)** with custom illustrated 16:9 vintage cinema posters, verified Archive.org `512KB MP4` primary + `640×480 H.264` fallback streams, Vocab Match %, and per-lesson `Save Offline` packs:
     1. *Princess Iron Fan (铁扇公主 · 1941)* — Full `341`-line synced bilingual `.srt` (`subtitleCoverage: "full"`, `subtitleSource: "human"`)
     2. *Street Angel (马路天使 · 1937)* — Full `594`-line synced bilingual `.srt` (`subtitleCoverage: "full"`, `subtitleSource: "ai-transcribed"`, `100.0%` Hanzi, `99.16%` coverage)
     3. *Spring in a Small Town (小城之春 · 1948)* — Full `856`-line synced bilingual `.srt` (`subtitleCoverage: "full"`, `subtitleSource: "ai-transcribed"`, `100.0%` Hanzi, `98.87%` coverage)
     4. *Crossroads (十字街头 · 1937)* — Full `736`-line synced bilingual `.srt` (`subtitleCoverage: "full"`, `subtitleSource: "ai-transcribed"`, `99.98%` Hanzi, `99.39%` coverage)
     5. *Song at Midnight (夜半歌声 · 1937)* — Full `500`-line synced bilingual `.srt` (`subtitleCoverage: "full"`, `subtitleSource: "ai-transcribed"`, `100.0%` Hanzi, `98.99%` coverage)
   - **Custom Import Studio** supporting 3 strictly synced formats: `Video / Script` (`.mp4`/`.webm` + `.srt`/`.vtt`/`.txt`), `Audio Podcast` (`.mp3`/`.m4a`/`.wav`/`.ogg` + `.lrc`/`.srt`), and **`YouTube`** (live URL/ID + thumbnail preview + paired `.srt`/`.vtt`/`.lrc`/bilingual transcript, with `YouTube` badge in `My Lessons`).
   - **Studio Settings → Media & App (`mobileSheetController.ts`):** Hosts the **Demo Film on Startup** toggle and a compact **Cloud Sync** status + action row delegating directly to `cloudSyncEngine` / Progress tab without duplicating `cloudSyncView.ts`.
   - **Offline Lesson Packs** (`offlinePackStore.ts` — per-lesson Save Offline / Saved ✓ / Remove toggles backed by Cache API + storage footer; YouTube lessons cache transcript & strokes honestly with `partial` status `"Transcript & strokes cached · YouTube stream requires internet"` and zero stream fetch).
7. **AI Content Factory CLI Pipeline (`scripts/content-factory/` — Phase 56, Strictly Outside Vite Browser Bundle):**
   - `sources.json` (4 classic film media targets + `_schemaTemplate` for scaling to 100+ titles).
   - `verify-streams.mjs` (`npm run curate:verify`) — live HTTP `HEAD` + `Range` fallback stream health verifier (16/16 primary & fallback streams verified HTTP 200 `video/mp4`).
   - `transcribe-media.mjs` (`npm run curate:media -- --id <id> | --all [--dry-run] [--whisper]`) — resumable `ffmpeg` 16kHz mono chunker (`.cache/content-factory/<id>/`), Gemini Interactions API (`gemini-3.5-transcribe` on `v1beta` for verbatim Mandarin Hanzi + `gemini-helium` for plain English gloss, reading `GEMINI_API_KEY` strictly from `process.env`), overlap stitcher (`stitchChunkCues`), and bilingual `.srt` emitter.
   - `quality-gate.mjs` — strict UTF-8 SRT validator checking monotonic timestamps, `>= 80%` Hanzi purity, `< 5` consecutive ASR repetition loops, honest `'full'` vs `'starter'` coverage classification, and atomic `publishToCatalog()` writer for `public/data/catalog.json`.

---

## 3. Persistence & Storage Inventory (Verified v0.7.0 Audit)

| Store / Module | Storage Engine & Key | Included in JSON Backup? |
|---|---|---|
| `progressStore.ts` | `localStorage`: `linguaplay_progress_v1` | Yes (root: goals, `activityByDate`, `lessonProgress`, `completedLessonIds`, `lastActiveDate`) |
| `mediaCardStore.ts` | `localStorage`: `linguaplay_media_cards_v2` | Yes (YouTube/Audio cards safely omit broken frame thumbnails via `canCaptureFrame()`) |
| `wordStatusStore.ts` | `localStorage`: `linguaplay_word_status_v1` | Yes |
| `wordNotesStore.ts` | `localStorage`: `linguaplay_word_notes_v1` | Yes |
| `bookmarkStore.ts` | `localStorage`: `linguaplay_sentence_bookmarks_v1` | Yes |
| `toneStatsStore.ts` | `localStorage`: `linguaplay_tone_stats_v1` | Yes |
| `customLessonStore.ts` | `localStorage`: `linguaplay_custom_lessons_v1` | Yes (sanitizes transient `blob:` URLs; preserves `mediaKind: 'audio' \| 'youtube'`, `youtubeVideoId`, `youtubeStartSec`) |
| `subtitleTimingOffset.ts` | `localStorage`: `linguaplay_subtitle_sync_v1` | Yes (per-lesson offset + two-point drift scale & anchors) |
| `demoStartupPrefs.ts` | `localStorage`: `linguaplay_autoload_demo_v1` | Yes (`preferences.autoloadDemo`, default `true`) |
| `catalogRegistry.ts` | `localStorage`: `linguaplay_catalog_manifest_v1` | Derived offline manifest snapshot |
| `subtitleCacheStore.ts` | `IndexedDB`: `linguaplay_srt_cache_v1` + Cache API fallback | Derived lazy `.srt` cache |
| `offlinePackStore.ts` | `localStorage`: `linguaplay_offline_packs_v1` + Cache API (`linguaplay-lesson-packs-v1`) | Device-local offline media/transcript cache |
| `learningMemory.ts` | `localStorage`: `linguaplay_memory_v1` | Runtime observational (RC-1 frozen) |
| `speechEngine.ts` | `localStorage`: `linguaplay_speech_prefs_v1` | Device preference |
| `themeController.ts` | `localStorage`: `linguaplay_theme_v2` | Device preference |
| `soundEffects.ts` | `localStorage`: `linguaplay_sfx_enabled` | Device preference |
| `onboardingController.ts` | `localStorage`: `linguaplay_onboarding_done_v1` | Device preference |
| `learningCoreController.ts` | `localStorage`: `linguaplay_overlay_trans_v1` | Device preference |
| `uiBindings.ts` | `localStorage`: `linguaplay_sub_scale_v1` | Device preference (RC-1 frozen) |
| `lexiconCache.ts` | `IndexedDB`: `linguaplay_lexicon_cache` + Cache API (`linguaplay-lexicon-v1`) | Derived cache |
| `hanziStrokeLoader.ts` | `IndexedDB`: `linguaplay_hanzi_strokes_v1` | Derived cache |

---

## 4. Shared Architecture & Test Guardrails (v0.7.0 Verified)

- **Shared Zero-DOM Utilities (`js/engine/sharedUtils.ts`):** Single source of truth for `escapeHtml`, `clamp`, `formatClockTime`, `formatSrtTimestamp`, `debounce`, and safe `localStorage` JSON/string helpers across all non-frozen `js/ui/` and `js/engine/` modules.
- **Media Playback Seam (`js/engine/mediaPlaybackAdapter.ts`, `js/engine/youtubePlaybackAdapter.ts`):** `MediaPlaybackAdapter` contract implemented by both `HtmlMediaPlaybackAdapter` (`video`/`audio`) and `YouTubePlaybackAdapter` (`youtube`), wired via `subscribeActiveMediaAdapter` and the `engineLoop.ts` RC-1 Clock Bridge.
- **Firebase Cloud Sync Architecture (`firebase-blueprint.json`, `firestore.rules`, `js/engine/firebaseClient.ts`, `js/engine/cloudSyncMerger.ts`, `js/engine/cloudSyncEngine.ts`):** Native Firestore Maps/Lists under `/users/{userId}` with verified-email owner rules, master parent-existence gate, strict field allowlists, temporal integrity, and zero base64/blob cloud writes.
- **Automated Verification Suites:**
  - **TypeScript:** `npm run lint` (`tsc --noEmit`) — 0 errors.
  - **Firestore Security Rules Lint:** `npx eslint firestore.rules` — 0 errors.
  - **Jest Unit Suite (`npm test`):** 91 passing tests across 10 suites (`linguaplay.core.test.ts`, `sprint2.engine.test.ts`, `sprint3.engine.test.ts`, `sprint4.engine.test.ts`, `sprint6.engine.test.ts`, `sprint7.engine.test.ts`, `phase44.cloudSync.test.ts`, `v061.release.test.ts`, `lexiconResilience.test.ts`, `phase55_56.contentEngine.test.ts`).
  - **Playwright E2E Guardrails (`npm run test:e2e`):** 20 passing browser checks at mobile (`390×844`) and desktop (`1440×900`) verifying Zero Video Jump, RC-1 determinism, zero horizontal overflow, Audio Stage, Subtitle Sync, Anki Export, Handwriting Pad, Sprint 5 mobile ergonomics, Sprint 7 YouTube Embed + Paired Immersion Mode, Phase 44 Cloud Sync offline-first ergonomics, v0.6.1 5-Film Classic Cinema Showcase + Demo Film on Startup toggle Welcome Stage, and Phase 55 Scalable Catalog Search, Format/HSK Filters & Full Subtitles Only toggle.
  - **Stream Health Check (`npm run curate:verify`):** 16/16 primary & fallback catalog streams verified HTTP 200 `video/mp4`.

---

## 5. Roadmap Completion Status

All core roadmap phases (**Phases 1–56**, including **Phase 44 Firebase Auth & Offline-First Firestore Cross-Device Sync**, **Phase 55 Scalable Verified Catalog Architecture**, and **Phase 56 AI Content Factory Pipeline**) are **shipped, deployed, and verified green** with all 11 RC-1 frozen core modules byte-for-byte untouched.

---

## 6. PM → Lead Engineer Working Protocol

When the Project Manager sends specs or experiments back to the Lead Engineer, include:
1. **Target Phase / Experiment Name** and whether it is **Core Production** or an **Isolated Experiment** (feature-flagged or reversible).
2. **User Problem & Acceptance Criteria** (2–5 crisp verifiable behaviors).
3. **Invariant Check:** Confirm whether `CONSTITUTION.md` (RC-1) or `#video-surface` stability is touched (default: **must remain untouched**).
4. **Batch Size:** Prefer cohesive 1–3 phase batches so every change ships verified (`tsc --noEmit` + `vite build` + Jest + Playwright E2E green).
