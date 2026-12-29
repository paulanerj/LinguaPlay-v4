# LinguaPlay — Locked-Down State Capture & Project Manager Handoff

**Snapshot Date:** 2026-12-29  
**Baseline Status:** **v1.1.0 VERIFIED GREEN — PHASE 61: READING & OCR STUDIO (EPUB, PDF, WEB ARTICLES & IMAGE/MANGA OCR)** (`tsc --noEmit --noUnusedLocals --noUnusedParameters` = 0 errors, `vite build` = green with initial entry JS **`783.99 kB` [`235.80 kB` gzip]** — `+0.79 kB` raw / `+0.23 kB` gzip vs `v1.0.0` baseline `783.20 kB` [`235.57 kB` gzip], plus new lazy chunks `readingStudioView` `68.75 kB` [`20.39 kB` gzip], `pdfImporter` `2.85 kB` [`1.50 kB` gzip], `vendor-pdfjs` `501.34 kB` [`150.11 kB` gzip] + `pdf.worker.min` `1,271.92 kB`, `vendor-tesseract` `15.95 kB` [`6.87 kB` gzip], and `0.00 kB` from lazy `/data/reading-samples.json`, ESLint Firestore rules = 0 errors, `curate:verify` = 42/42 HTTP 200, `curate:verify-youtube` = 8/8 HTTP 200, `curate:reverify-youtube` = 80/80 live HTTP 200 [`transcript=4 | metadata_estimated=76`], Jest unit suite = **151/151 passing across 15 suites**, Playwright E2E = **34/34 passing at `390×844` & `1440×900`**, **11/11 RC-1 frozen core modules byte-for-byte untouched**)  
**Role Split:** Project Manager (Strategy, Discovery, Spec & Prioritization) ↔ Lead Engineer (Implementation, Constitutional Integrity & Build Ownership)  
**Stack:** TypeScript (~5.8), Vite 6, Tailwind CSS v4 (`@tailwindcss/vite`), Zero-framework Vanilla DOM Architecture, Firebase Auth (Google Popup) + Firestore (explicit `firestoreDatabaseId`), Web Workers, IndexedDB + Cache API + `localStorage`, PWA (`vite-plugin-pwa`), CC-CEDICT (`cedict-json` ~120K entries, gzip-served), `fflate` (EPUB), `pdfjs-dist` (lazy PDF), `tesseract.js` (lazy OCR)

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

## 2. Shipped Surface Map (Phases 1–56 · v0.7.1 Locked)

### Zone 1 — Learning Core (Always-On Immersion Surface)
- **Cinema Video Player & MediaPlaybackAdapter Seam (`js/ui/cinemaPlayerController.ts`, `js/engine/mediaPlaybackAdapter.ts`, `js/data/classicFilmsManifest.ts`):**
  - Custom scrim HUD with **1-tap active film switcher** (`#btn-cinema-switch-film` with trailing chevron opening Library directly on the Classic Cinema showcase), cue-ticked seek timeline, `-5s` / `+5s` skips, A–B segment looping, automatic silent-gap skipper (`> 2.5s`), playback speed cycling, volume/mute, fullscreen, keyboard shortcuts, and automatic Archive.org `512KB MP4` → `640×480 H.264` mirror fallback across all 5 Classic Chinese Films.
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
6. **Scalable Verified Catalog, Dynamic Classic Cinema Shelf, Wave 1–2 Expansion, Phase 58A/58B YouTube Study-Fit Pre-Examination + Vercel Serverless Auto-Captions & Production PWA (`public/data/catalog.json`, `api/youtube-inspect.ts`, `js/engine/youtubeCaptionParser.ts`, `vercel.json`, `vite.config.ts`, `docs/DEPLOY_VERCEL_FIREBASE.md`, `js/engine/catalogRegistry.ts`, `js/engine/subtitleCacheStore.ts`, `js/engine/studyFitAnalyzer.ts`, `js/engine/youtubePreExam.ts`, `js/ui/studyFitCardView.ts`, `js/ui/catalogFilterView.ts`, `js/ui/libraryModalController.ts`, `js/data/classicFilmsManifest.ts`, `js/ui/mobileSheetController.ts`, `js/ui/offlinePackView.ts`, `js/engine/offlinePackStore.ts` — Phases 50, 52, 54, 55, 58A, 58B, v0.7.1, v0.8.0, v0.8.1, v0.9.0 & v0.9.1):**
   - **Verified Catalog Architecture (Phase 55 + v0.9.0):** `public/data/catalog.json` is the scalable manifest source of truth (**26 verified full-subtitle entries**, zero untranscribed stubs), loaded by zero-DOM `catalogRegistry.ts` with `localStorage` snapshot fallback (`linguaplay_catalog_manifest_v1`) and offline baseline fallback.
   - **Mobile Startup Performance Rule:** Only default *Princess Iron Fan* remains inline-bundled in `js/data/bundledSubtitles.ts` for instant Frame 1 startup; all other catalog subtitles under `public/data/subtitles/*.srt` and Wave 1–2 posters under `public/posters/*.jpg` are lazy-loaded (`loading="lazy" decoding="async"`) and IndexedDB-cached (`linguaplay_srt_cache_v1`) with `0.00 kB` client JS bundle growth. `api/youtube-inspect.ts` and `js/engine/youtubeCaptionParser.ts` stay strictly outside the Vite client JS bundle.
   - **Vercel Serverless Auto-Captions & iPhone Safari Standalone PWA Readiness (v0.8.0 + v0.9.1):**
     - `api/youtube-inspect.ts` exposes stateless `GET /api/youtube-inspect?v=<11-char-id>` (strict `^[a-zA-Z0-9_-]{11}$` validation, HTTPS YouTube-host allowlist, 8s upstream timeout, `Cache-Control: public, s-maxage=3600, stale-while-revalidate=86400`, `X-Content-Type-Options: nosniff`, zero secrets/PII, never throws 500). Prefers manual Mandarin tracks (`zh-Hans`/`zh-CN`/`zh-SG`/`zh`/`zh-Hant`/`zh-TW`/`zh-HK`) over auto-ASR and aligns optional English glosses (`<= 1.5s` overlap window) via zero-DOM `js/engine/youtubeCaptionParser.ts`.
     - `vercel.json` configures Vite builds (`npm run build` → `dist`), immutable 1-year caching for `/assets/*` and `/posters/*`, UTF-8 caching for `/data/subtitles/*`, fresh `must-revalidate` headers for `/sw.js` and `/manifest.webmanifest`, and static-safe SPA fallback rewrites excluding `/api/*`, `/data/*`, `/posters/*`, and `/assets/*`.
     - `vite.config.ts` Workbox runtime caching excludes `.srt` from precache (preventing bloat at 100+ lessons), adds `navigateFallbackDenylist` for `/api/*` and static asset paths, and uses `NetworkFirst` for `/data/catalog.json` + bounded `CacheFirst` caches for `/data/*` and `/posters/*`.
     - `css/modules/responsive.css` adds `@media (display-mode: standalone)` top notch safe-area inset alongside existing bottom home-indicator safe-area padding; `docs/DEPLOY_VERCEL_FIREBASE.md` documents the 4-step GitHub → Vercel (including `/api/youtube-inspect` sanity check) → Firebase Auth Domains → iPhone Add-to-Home-Screen launch checklist.
   - **Effortless Multi-Film Discovery (v0.7.1 + v0.9.0):** Top-bar **`Library`** trigger + 1-tap video HUD film switcher open Curated Library to a single compact Search + collapsible **`Filters`** drawer (`#btn-toggle-catalog-filters`), placing the horizontal scroll-snap **`Classic Chinese Cinema · 9 Full Films`** poster shelf (`#classic-cinema-shelf`, dynamically counted) immediately above the fold, followed by **`Modern Mandarin YouTube (HSK 1–4) · 4`**, **`Classic Animation Shorts · 4`**, **`Modern Mandarin Podcasts (HSK 1–3) · 3`**, and **`Short Scenes & Practice · 6`**, with `Already know Mandarin? Import word list` anchored in the curated footer.
   - **4 Verified Modern Mandarin YouTube Lessons (`YouTube` filter — 148 Cues, HSK 1–4, 100% Hanzi Purity, Live oEmbed HTTP 200):**
     1. *A Week in the Life (一周的生活 · Mandarin Click)* — `PcergOJuC1M` · `58` cues (`HSK 1–2`, `100%` Hanzi, `80 cpm Slow`)
     2. *Mary's Daily Life (玛丽的生活 · Mandarin Click)* — `o51Dsn7YTjw` · `31` cues (`HSK 1–2`, `100%` Hanzi, `85 cpm Slow`)
     3. *I Caught a Cold (我感冒了 · Mandarin Click)* — `iamQclBCfoY` · `37` cues (`HSK 2–3`, `100%` Hanzi, `89 cpm Slow`)
     4. *Mike in China (麦克在中国 · Mandarin Click)* — `WzP128eXnZU` · `22` cues (`HSK 3–4`, `100%` Hanzi, `103 cpm Slow`)
   - **9 Verified Public-Domain Mandarin Classics (`Classic Film` filter — 9/9 Full Bilingual Subtitles, 6,348 Cues):**
     1. *Princess Iron Fan (铁扇公主 · 1941)* — `341` cues (`human`)
     2. *Street Angel (马路天使 · 1937)* — `594` cues (`ai-transcribed`, `100.0%` Hanzi, `99.16%` coverage)
     3. *Spring in a Small Town (小城之春 · 1948)* — `856` cues (`ai-transcribed`, `100.0%` Hanzi, `98.87%` coverage)
     4. *Crossroads (十字街头 · 1937)* — `736` cues (`ai-transcribed`, `99.98%` Hanzi, `99.39%` coverage)
     5. *Song at Midnight (夜半歌声 · 1937)* — `500` cues (`ai-transcribed`, `100.0%` Hanzi, `98.99%` coverage)
     6. *Children of Troubled Times (风云儿女 · 1935)* — `487` cues (`ai-transcribed`, `100.0%` Hanzi, `98.7%` coverage)
     7. *Plunder of Peach and Plum (桃李劫 · 1934)* — `588` cues (`ai-transcribed`, `100.0%` Hanzi, `100.0%` coverage)
     8. *Crows and Sparrows (乌鸦与麻雀 · 1949)* — `1,571` cues (`ai-transcribed`, `99.9%` Hanzi, `99.7%` coverage)
     9. *The Spring River Flows East, Pt. 1 (一江春水向东流 · 上 · 1947)* — `675` cues (`ai-transcribed`, `100.0%` Hanzi, `100.0%` coverage)
   - **4 Verified Classic Animation Shorts (`Short` filter — 511 Cues, 100% Hanzi Purity):**
     1. *Where is Mama? (小蝌蚪找妈妈 · 1960)* — `97` cues (`HSK 1–3`, `100.0%` Hanzi, `97.4%` coverage)
     2. *The Fisher Boy (渔童 · 1959)* — `115` cues (`HSK 2–4`, `100.0%` Hanzi, `95.6%` coverage)
     3. *The Conceited General (骄傲的将军 · 1956)* — `72` cues (`HSK 2–4`, `100.0%` Hanzi, `98.8%` coverage)
     4. *Little Carp Jumps Over the Dragon Gate (小鲤鱼跳龙门 · 1958)* — `227` cues (`HSK 2–3`, `100.0%` Hanzi, `99.2%` coverage)
   - **3 Verified Modern Mandarin Podcasts (`Podcast` filter — 221 Cues, HSK 1–3, Public Domain Mark 1.0 Audio):**
     1. *Modern Mandarin Ep. 1: Names & Greetings (您贵姓)* — `55` cues (`HSK 1`, `100.0%` Hanzi, `96.9%` coverage)
     2. *Modern Mandarin Ep. 2: Good Morning & Daily Greetings (早，您好)* — `58` cues (`HSK 1–2`, `100.0%` Hanzi, `96.5%` coverage)
     3. *Modern Mandarin Ep. 3: Movies & Hobbies (我喜欢看电影)* — `108` cues (`HSK 2–3`, `100.0%` Hanzi, `97.5%` coverage)
   - **Study Fit Pre-Examination, Auto-Captions & Custom Import Studio (Phase 58A + 58B):** Supports 3 strictly synced formats (`Video / Script`, `Audio Podcast`, and `YouTube`). Pasting a YouTube link runs a debounced live `oEmbed` check (`Embeddable ✓ · Channel` / `Embed unavailable` / `Offline — embed check skipped`), auto-fills Lesson Title when blank, and triggers `vercelCaptionFetchProvider` (`/api/youtube-inspect?v=<id>`) with abort-on-change when the transcript box is empty—auto-populating Mandarin (or bilingual) `.srt`, displaying a quiet 1-line status (`Manual Mandarin captions loaded`, `Auto-generated Mandarin captions loaded`, or `No auto-captions available — paste or drop an .srt below`), and rendering the Zero-Pill, WCAG AA **Study Fit Card** (`#study-fit-card`) with Verdict (`i+1 Sweet Spot`, `Comfortable Review`, `Stretch Challenge`, or `Not Mandarin` with `< 60%` Hanzi warning), personal `% Known` + `i+1` line count, estimated HSK band, speech pace (`chars/min` Slow/Natural/Fast), and Hanzi purity. Degrades 100% silently to manual `.srt` paste when offline or on static local preview.
   - **Studio Settings → Media & App (`mobileSheetController.ts`):** Hosts the **Demo Film on Startup** toggle and a compact **Cloud Sync** status + action row delegating directly to `cloudSyncEngine` / Progress tab without duplicating `cloudSyncView.ts`.
   - **Offline Lesson Packs** (`offlinePackStore.ts` — per-lesson Save Offline / Saved ✓ / Remove toggles backed by Cache API + storage footer; YouTube lessons cache transcript & strokes honestly with `partial` status `"Transcript & strokes cached · YouTube stream requires internet"` and zero stream fetch).
7. **AI Content Factory CLI Pipeline (`scripts/content-factory/` — Phase 56, v0.8.1 & v0.9.0, Strictly Outside Vite Browser Bundle):**
   - `sources.json` (26 verified Mandarin media targets: 15 promoted Wave 1–2 direct streams + 4 promoted Modern Mandarin YouTube lessons + **7 verified Wave 3 queued candidates** — 4 HSK 1–3 Modern Mandarin Podcasts *Ep. 4–7* + 3 Classic Mandarin Films *The Spring River Flows East Pt. 2 (1947)*, *Three Women (1949)*, and *Scenes of City Life (1935)*).
   - `verify-streams.mjs` (`npm run curate:verify`) — live HTTP `HEAD` + `Range` fallback stream health verifier (`42/42` streams HTTP 200 across all direct catalog + Wave 3 queued sources).
   - `verify-youtube.mjs` (`npm run curate:verify-youtube`) — live YouTube `oEmbed` HTTP 200 + `quality-gate.mjs` SRT audit + HSK band & speech pace verifier (`8/8` checks verified across `sources.json` & `public/data/catalog.json`).
   - `transcribe-media.mjs` (`npm run curate:media -- --id <id> | --all [--dry-run] [--whisper]`) — 4-stream parallel HTTP Range downloader (`downloadMediaFast` + duration integrity guard) + resumable `ffmpeg` 16kHz mono chunker (`.cache/content-factory/<id>/`), persistent quota backoff across resumable runs, Gemini Interactions API multimodal audio transcription + English glossing, overlap stitcher (`stitchChunkCues`), and bilingual `.srt` emitter.
   - `quality-gate.mjs` — strict UTF-8 SRT validator checking monotonic timestamps, `>= 80%` Hanzi purity, `< 5` consecutive ASR repetition loops, honest `'full'` vs `'starter'` coverage classification, and atomic `publishToCatalog()` writer for `public/data/catalog.json`.
8. **Phase 59–60 Verified YouTube Finder, Data Honesty, Code-Splitting & v1.0.0 Hardening (`public/data/youtube-index.json`, `js/engine/youtubeIndexStore.ts`, `js/engine/youtubeIndexRanker.ts`, `js/engine/youtubePedagogyGate.ts`, `js/engine/youtubeCandidateSubmit.ts`, `js/ui/youtubeFinderView.ts`, `css/modules/youtube-finder.css`, `vite.config.ts` — v0.9.5 → v1.0.0):**
   - **Pre-Verified PG-13 Mandarin YouTube Index (`public/data/youtube-index.json`):** Lazy-loaded (`0.00 kB` initial JS bundle growth, Workbox `NetworkFirst` cached) index of **80 live verified Mandarin videos** (`80/80` HTTP 200 oEmbed via `npm run curate:reverify-youtube`): **HSK 1=8 | HSK 2=15 | HSK 3=6 | HSK 4=27 | HSK 5=13 | HSK 6=11**; **80 `manual_zh` / 0 `auto_zh`**; explicit `fingerprintSource` (`transcript=4 | metadata_estimated=76`).
   - **Data Honesty & Automatic Client Transcript Upgrade (v1.0.0):** Cards backed by `metadata_estimated` fingerprints render an honest `~XX% Est.` badge; the moment real captions load for a video, `youtubeIndexStore.upgradeEntryFromTranscript()` computes a real transcript vocabulary fingerprint + `hanziPurity`, persists it in IndexedDB (`linguaplay_yt_index_v1` v2 `'upgrades'` store), and upgrades the badge to exact `XX% Known` on subsequent visits.
   - **Bundle Code-Splitting & Lazy Boundaries (v1.0.0):** `vite.config.ts` isolates Firebase SDK into `vendor-firebase` (`726.40 kB` / `184.60 kB` gzip) while dynamic `import()` defers `hanziLookupPadView` (`38.85 kB`), `vocabImporterModal` (`16.65 kB`), `ankiExportView` (`15.90 kB`), `youtubeFinderView` (`14.98 kB`), `youtubeIndexStore` (`10.66 kB`), and `youtubeCandidateSubmit` (`2.81 kB`) until first user open—cutting the initial entry bundle from `1,600.78 kB` (`447.61 kB` gzip) down to **`783.20 kB` (`235.57 kB` gzip)**.
   - **Deduplication, Cleanup & Edge-Case Hardening (v1.0.0):** Consolidated Hanzi regexes/helpers (`HANZI_RE`, `isHanziChar`, `extractHanziChars`) into `js/engine/sharedUtils.ts`, unified canonical 11-char YouTube ID validation across `youtubeUrlParser.ts`/`youtubeCaptionParser.ts`/`youtubeCandidateSubmit.ts`, routed `mediaCardStore.ts` through `sharedUtils.ts`, moved `css/youtube-finder.css` into `css/modules/youtube-finder.css`, deleted redundant `bun.lock`, guarded `localStorage`/IndexedDB/Cache API writes against `QuotaExceededError` and private-browsing rejections, hardened `/api/youtube-inspect` with an outer safe-JSON error boundary + `Cache-Control: no-store` on errors, and handled Firestore duplicate candidate `permission-denied` responses with a friendly non-error `"Already in the review queue — thanks!"` confirmation.
9. **Phase 61 Reading & OCR Studio (`js/engine/readingTypes.ts`, `js/engine/readingTokenizer.ts`, `js/engine/readingLibraryStore.ts`, `js/engine/epubImporter.ts`, `js/engine/pdfImporter.ts`, `js/engine/articleImporter.ts`, `js/engine/ocrEngine.ts`, `api/article-extract.ts`, `js/ui/readingStudioView.ts`, `js/ui/readingImporterView.ts`, `css/modules/reading-studio.css`, `public/data/reading-samples.json` — v1.1.0):**
   - **Calm, Book-Grade Reading Surface (`#reading-studio-modal`):** Launched lazily from the top-level **`Read`** button (`#btn-open-reading-studio` / `#btn-open-reading-studio-mobile`) with minimal initial bundle delta (`+0.79 kB` raw / `+0.23 kB` gzip) and Zero Video Jump (`<= 1px` on `#video-surface`). Ships with 3 lazy-loaded Mandarin starter texts in `public/data/reading-samples.json` (`0.00 kB` in JS).
   - **Interactive Mandarin Reader:** Daylight, Warm Paper Sepia, and Dark Cinema themes (`WCAG AA`), S/M/L/XL font scale, 3-mode Ruby Pinyin (`Off`, `Unknown Only`, `All`), live `i+1` sentence highlighting, click-to-tokenize Word Inspector (live `New` / `Learning` / `Known` updates + 1-tap `+ Save to FSRS Review`), sentence-by-sentence Mandarin TTS Read-Along (`0.75×` / `1.0×` / `1.25×`), chapter drawer & prev/next navigation, and debounced scroll progress auto-save.
   - **4 Universal Content Importers:**
     1. **EPUB & Plain Text/Markdown (`epubImporter.ts`):** 100% offline `fflate` EPUB extraction + zero-DOM XHTML script/style sanitization + Markdown/Chinese chapter heading splitter.
     2. **PDF Documents (`pdfImporter.ts`):** Lazy-loaded `pdfjs-dist` (`vendor-pdfjs` chunk) text extraction + automatic scanned-PDF detection (`< 15` Hanzi) offering 1-tap canvas PNG rendering directly into the OCR tab.
     3. **Hardened Web Article Extractor (`api/article-extract.ts` + `articleImporter.ts`):** Stateless `GET`-only Vercel route validating public `https://` URLs, blocking loopback/private-network/link-local/metadata IP literals and DNS resolutions, re-validating redirect hops (up to 3), enforcing an 8s timeout and 2 MB body cap, stripping scripts/nav/footer/aside, returning `Cache-Control: no-store` + `X-Content-Type-Options: nosniff` on errors, and degrading calmly to manual text paste when blocked/offline.
     4. **Photo / Screenshot / Manga OCR (`ocrEngine.ts`):** Pluggable `OcrProvider` seam backed by lazy-loaded `tesseract.js` (`vendor-tesseract` chunk, `chi_sim` / `chi_tra`), supporting file upload, clipboard image paste, mobile camera capture, 90° rotation, CJK spacing cleanup, editable pre-save review, and live Study Fit preview.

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
| `youtubeIndexStore.ts` | `IndexedDB`: `linguaplay_yt_index_v1` (v2: `manifests` + `upgrades`) | Derived offline verified YouTube index & client transcript upgrades |
| `subtitleCacheStore.ts` | `IndexedDB`: `linguaplay_srt_cache_v1` + Cache API fallback (includes `yt:<videoId>` auto-captions) | Derived lazy `.srt` cache |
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
| `readingLibraryStore.ts` | `IndexedDB`: `linguaplay_reading_library` (fallback `localStorage`: `linguaplay_reading_library_fallback_v1`) + `localStorage`: `linguaplay_reading_prefs_v1` | Device-local imported books/articles/OCR library & reader typography preferences |

---

## 4. Shared Architecture & Test Guardrails (v1.1.0 Verified)

- **Shared Zero-DOM Utilities (`js/engine/sharedUtils.ts`):** Single source of truth for `HANZI_RE`, `isHanziChar`, `containsHanzi`, `extractHanziChars`, `escapeHtml`, `clamp`, `formatClockTime`, `formatSrtTimestamp`, `debounce`, and safe `localStorage` JSON/string/remove helpers across all non-frozen `js/ui/` and `js/engine/` modules.
- **Media Playback Seam (`js/engine/mediaPlaybackAdapter.ts`, `js/engine/youtubePlaybackAdapter.ts`):** `MediaPlaybackAdapter` contract implemented by both `HtmlMediaPlaybackAdapter` (`video`/`audio`) and `YouTubePlaybackAdapter` (`youtube`), wired via `subscribeActiveMediaAdapter` and the `engineLoop.ts` RC-1 Clock Bridge.
- **Firebase Cloud Sync & Candidate Index Architecture (`firebase-blueprint.json`, `firestore.rules`, `js/engine/firebaseClient.ts`, `js/engine/cloudSyncMerger.ts`, `js/engine/cloudSyncEngine.ts`, `js/engine/youtubeCandidateSubmit.ts`):** Native Firestore Maps/Lists under `/users/{userId}` with verified-email owner rules, master parent-existence gate, strict field allowlists, temporal integrity, zero base64/blob cloud writes, plus strictly allowlisted, metadata-only `/youtube_index_candidates/{videoId}` community suggestion records (verified-email authenticated create-only, owner-read only, duplicate `permission-denied` caught as friendly already-queued confirmation).
- **Automated Verification Suites:**
  - **TypeScript Strict Unused Check:** `npx tsc --noEmit --noUnusedLocals --noUnusedParameters` — 0 errors.
  - **Firestore Security Rules Lint:** `npx eslint firestore.rules` — 0 errors (deployed via `DeployRules`).
  - **Jest Unit Suite (`npm test`):** **151 passing tests across 15 suites** (`linguaplay.core.test.ts`, `sprint2.engine.test.ts`, `sprint3.engine.test.ts`, `sprint4.engine.test.ts`, `sprint6.engine.test.ts`, `sprint7.engine.test.ts`, `phase44.cloudSync.test.ts`, `v061.release.test.ts`, `lexiconResilience.test.ts`, `phase55_56.contentEngine.test.ts`, `phase58a.youtubePreExam.test.ts`, `phase58b.youtubeCaptions.test.ts`, `phase59.youtubeFinder.test.ts`, `phase60.hardening.test.ts`, `phase61.readingStudio.test.ts`).
  - **Playwright E2E Guardrails (`npm run test:e2e`):** **34 passing browser checks** at mobile (`390×844`) and desktop (`1440×900`) verifying Zero Video Jump, RC-1 determinism, zero horizontal overflow, Audio Stage, Subtitle Sync, Anki Export, Handwriting Pad, Sprint 5 mobile ergonomics, Sprint 7 YouTube Embed + Paired Immersion Mode, Phase 44 Cloud Sync offline-first ergonomics, v0.6.1 Classic Cinema Showcase + Demo Film on Startup toggle Welcome Stage, Phase 55 + v0.8.0/v0.8.1 Scalable Catalog Search & Filters, Dynamic Above-the-Fold Classic Cinema Shelf (`9 Full Films`) & 1-Tap Player Movie Switcher, Phase 58A Live YouTube oEmbed Pre-Exam + Study Fit Card, Phase 58B Vercel Serverless Auto-Captions (`/api/youtube-inspect`) + Graceful Fallback, Phase 59 Internal YouTube Finder + IndexedDB `yt:<videoId>` cache + Auto-Caption `Adjust sync` shortcut + Paste/Promote, Phase 60 (`v1.0.0`) lazy-loaded feature chunks + honest `~XX% Est.` → exact `% Known` upgrade + repeated modal cycles, and Phase 61 (`v1.1.0`) Reading & OCR Studio reader flow (starter samples, Ruby Pinyin for unknowns, theme switching, click-to-tokenize Word Inspector, live `% Known` updates, FSRS save) + Universal Importer (pasted text, mocked web article, mocked photo/manga OCR review, reload persistence), zero page errors & Zero Video Jump.
  - **Stream & YouTube Health Checks:** `npm run curate:verify` = 42/42 HTTP 200 (`video/mp4` & `audio/mpeg`); `npm run curate:verify-youtube` = 8/8 verified HTTP 200 (`oEmbed` + `quality-gate.mjs` + HSK & pace metrics); `npm run curate:reverify-youtube` = 80/80 live HTTP 200 verified YouTube index entries (`transcript=4 | metadata_estimated=76`).

---

## 5. Roadmap Completion Status

**Phases 1–61 (`v1.1.0`)** are **shipped, code-split, verified, and green** with all 11 RC-1 frozen core modules byte-for-byte untouched and zero initial bundle regression. Ready for Phases 62–64.

---

## 6. PM → Lead Engineer Working Protocol

When the Project Manager sends specs or experiments back to the Lead Engineer, include:
1. **Target Phase / Experiment Name** and whether it is **Core Production** or an **Isolated Experiment** (feature-flagged or reversible).
2. **User Problem & Acceptance Criteria** (2–5 crisp verifiable behaviors).
3. **Invariant Check:** Confirm whether `CONSTITUTION.md` (RC-1) or `#video-surface` stability is touched (default: **must remain untouched**).
4. **Batch Size:** Prefer cohesive 1–3 phase batches so every change ships verified (`tsc --noEmit` + `vite build` + Jest + Playwright E2E green).
