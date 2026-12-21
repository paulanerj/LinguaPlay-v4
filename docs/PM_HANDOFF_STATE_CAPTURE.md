# LinguaPlay — Locked-Down State Capture & Project Manager Handoff

**Snapshot Date:** 2026-12-21  
**Baseline Status:** **LOCKED & VERIFIED GREEN** (`tsc --noEmit` = 0 errors, `npm run build` = green, Jest unit suite = 15/15 passing)  
**Role Split:** Project Manager (Strategy, Discovery, Spec & Prioritization) ↔ Lead Engineer (Implementation, Constitutional Integrity & Build Ownership)  
**Stack:** TypeScript (~5.8), Vite 6, Tailwind CSS v4 (`@tailwindcss/vite`), Zero-framework Vanilla DOM Architecture, Web Workers, IndexedDB + `localStorage`, PWA (`vite-plugin-pwa`), CC-CEDICT (`cedict-json` ~120K entries)

---

## 1. Non-Negotiable Constitutional & UX Invariants (Lockdown Rules)

Any experiment or PM spec **must preserve** these frozen laws before engineering begins:

1. **Runtime Constitution (`CONSTITUTION.md` — RC-1):**
   - **Video Time Authority:** `video.currentTime` is the sole temporal source of truth. Never introduce independent subtitle timers or predictive progression.
   - **Deterministic Pipeline:** Identical video + SRT + lexicon state must yield identical segmentation, subtitle sequence, attention targeting, and memory event order.
   - **Explicit Lexicon Authority:** Runtime always declares `FALLBACK` (instant curated baseline) vs `FULL` (off-thread 120K CC-CEDICT Web Worker).
   - **Unidirectional State:** `Event → State → Subscriber → UI`. UI must never mutate core truth outside `state.ts` / `engineLoop.ts`.
   - **Frozen Core Modules:** `app.ts`, `subtitleSync.ts`, `subtitleParser.ts`, `subtitleRenderer.ts`, `tokenTrie.ts`, `segmentationPostProcessor.ts`, `dictionaryEngine.ts`, `attentionEngine.ts`, `learningMemory.ts`, `state.ts`, `uiBindings.ts`.
2. **Zero Video Jump Invariant (`docs/ui_contract_v2.md`):**
   - Clicking study elements beneath or beside `#video-surface` (meaning strips, word popovers, sub-tabs, transcript rows, font scales) **must NEVER cause `#video-surface` to jump or resize**.
3. **Layout & Mobile Ergonomics:**
   - Strictly two isolated zones: **Zone 1 (Learning Core)** and **Zone 2 (Study Workspace)**.
   - Desktop (`>= 900px`): two-column split with independent scroll. Mobile (`< 768px`): compact `48px` top bar, fixed `16:9` video surface, slide-up Media & Options Bottom Sheet, `56px` bottom thumb tab bar (`>= 44px` hit targets).
   - Clean UI discipline: no telemetry/debug indicators in learner views, tabular numerals (`tabular-nums`), WCAG AA contrast across Daylight & Dark Cinema themes, single-line controls.
4. **Cloud / Backend Gate:**
   - Currently **100% client-side / offline-first**. Firebase Auth + Firestore has **NOT** been provisioned yet (pending explicit user acceptance of Firebase setup when ready).

---

## 2. Complete Surface Map (What Is Shipped & Locked Today)

### Zone 1 — Learning Core (Always-On Immersion Surface)
- **Cinema Video Player (`js/ui/cinemaPlayerController.ts`):**
  - Custom scrim HUD, cue-ticked seek timeline, `-5s` / `+5s` skips, A–B segment looping, automatic silent-gap skipper (`> 2.5s`), playback speed cycling, volume/mute, fullscreen, and keyboard shortcuts (`Space`, `A/D`, `S/R`, `T`, `[ / ]`, `E`, `K`, `F`, `/`, `?`).
- **Interactive Subtitle Overlay (`js/ui/learningCoreController.ts`):**
  - Clickable HSK & 5-stage familiarity color-coded Hanzi tokens with live color-fading as words move toward Known, Simplified/Traditional toggle, Smart Pinyin fade, adjustable typography scale (`--sub-scale`), and 3-mode English overlay translation (`Show` / `Tap to Reveal` / `Hidden`).
- **Quick Word & Sentence Meaning Strips (`js/ui/learningCoreController.ts`):**
  - Instant Pleco-cleaned primary meaning, tone-marked pinyin + spoken tone sandhi (`一`, `不`, 3rd+3rd), 5-stage familiarity one-tap bar (`New → Learning → Familiar → Known → Ignored`), Mandarin TTS voice/rate controls + Auto-Speak on tap, Save to FSRS Deck, and Natural/Literal sentence translation.
- **Immersion Transport Strip & Bottom Sheet (`js/ui/mobileSheetController.ts`):**
  - Prev / Replay / Next line, Auto-Pause, A–B Loop, Script switch, Theme switch, TTS Voice & Rate, Subtitle Scale, Markdown Study Sheet export, Onboarding re-launch, and Shortcuts guide.

### Zone 2 — Study Workspace (5 Learner Tabs + Conditional Dev Tab)
1. **Transcript (`js/ui/transcriptController.ts`):**
   - Virtualized 60fps list for 3,000+ lines + tactile Thumb Scrub Rail.
   - **Filters:** `All`, `i+1` (scientific 1-unknown-word sentences), `New`, `Saved`, `Bookmarks`, `HSK 1–2`, `HSK 3–4`, plus instant Hanzi/pinyin/English search.
   - **Ergonomics:** Swipe-right to replay line, swipe-left to bookmark/loop, **Focus Mode** (dims non-active lines + auto-pauses between lines), **Flowing Reader View** (paragraph mode with pinyin/English toggles + bulk mark-known), inline **Scene Comprehension Meter** (`% known · X new · Y i+1`), one-tap **Mark Rest of Line Known**, and **Scene i+1 Vocab Briefing** drawer with **Save All**.
   - **Persistent Bookmarks:** Lesson-aware sentence bookmarks (`bookmarkStore.ts`) synced across sessions.
2. **Word Study (`js/ui/wordStudyController.ts`):**
   - **Global 120K Dictionary Search** (`/` shortcut, off-thread `lexiconWorker.ts` search by Hanzi, pinyin, or English).
   - **Pleco-Grade Entry Header:** Cleaned definitions, part-of-speech, HSK badge, frequency tier, classifiers, spoken tone sandhi, 5-level Chao Tone Contour SVG, and 5-stage familiarity rating bar.
   - **4 Sub-Tabs:**
     - `Context`: Active-lesson occurrences, Natural/Literal toggle, clip replay, grammar tags, and **Personal Word Note & Mnemonic** (`wordNotesStore.ts`, auto-synced with FSRS cards & JSON backups).
     - `Write`: **9,000-Character Hanzi Stroke Lab** (`writingLabWidget.ts` + `hanziStrokeLoader.ts` with IndexedDB cache) — animated stroke playback, radical color highlighting, stroke-by-stroke quiz grading, directional start dots, and **Clickable Character Decomposition & Radical Explorer** (`characterBreakdown.ts`).
     - `Shadow`: Live microphone recording with real-time waveform & **YIN F0 Pitch-Tracking** (`pitchTracker.ts`) overlaid against Mandarin tone contours + A/B native comparison.
     - `Phrases`: Lesson occurrences + **Live 120K Dictionary Compounds** ranked by direct superset and HSK level.
3. **Sentence Lab (`js/ui/sentenceLabController.ts`):**
   - **5 Sub-Modes:**
     - `Builder`: Drag-and-drop / tap-to-swap word-order sandbox with SVO structure labels.
     - `Cloze`: Fill-in-the-blank contextual distractor quiz.
     - `Dictate`: Active listening dictation grader (accepts Hanzi, numbered pinyin, or toneless pinyin with token-by-token feedback).
     - `Shadow`: Full-sentence shadowing with live YIN F0 pitch grading and pacing comparison.
     - `Grammar`: Active-line grammar pattern analysis (55+ patterns in `linguisticAnalyzer.ts`) + **Full Lesson Grammar Index** with HSK filter (`All / HSK 1–2 / HSK 3–4 / HSK 5+`) and clickable timestamp jumps.
4. **Review (`js/ui/savedAndDevController.ts`):**
   - **5 Sub-Views:**
     - `Deck`: Context-rich FSRS media flashcards with `+ Mine Scene`, **Anki TSV export**, search, status filters (`All / Due / Learn / Done`), and **Saved Sentence Clips Notebook** (`Clips`) with inline notes, TTS, and video clip replay.
     - `FSRS`: 3-mode spaced repetition (`Context Cloze`, `Audio Recall`, `Hanzi Only`), 3D flip card, swipe-to-grade (`← Again` / `Good →`) & keys `1–4`, inline mnemonic notes.
     - `Write`: **Skritter-Style Blind-Recall Writing Quiz Queue** drawing from Due Cards → Deck → Learning/Familiar → Scene, with blanked prompt word (`公＿`), stroke grading, Hint/Guide/Play/Clear controls, and automatic daily review logging.
     - `Tones`: 4×4 **Mandarin Tone-Pair Mastery Matrix** (`toneStatsStore.ts`), adaptive "Drill Weakest" toggle, cell-level pair focus, blind mode, and slow/normal audio.
     - `Audio`: **Hands-Free Commute Audio Review** (`commuteAudioPlayer.ts`) cycling deck or lesson lines with configurable speed & recall pause.
5. **Progress (`js/ui/progressController.ts`):**
   - Daily Review Goal ring & customizable targets, Current & **Personal Best Streak**, **Continue Watching** resume card, **Immersion Readiness & HSK 1–6 Milestone Bar** (`charsImmersed`, lifetime totals, one-tap **Copy Recap**), **12-Week (84-Day) Consistency Heatmap**, Tone Mastery summary, **Interactive 5-Stage Vocabulary Bank Explorer** (searchable, pronounceable, one-tap status promote/demote), 7-day FSRS workload forecast, HSK 1–4 breakdown, and **Portable JSON Backup Export/Import**.
6. **Library & Onboarding (`js/ui/libraryModalController.ts`, `js/ui/onboardingController.ts`):**
   - 7 curated lessons (`Princess Iron Fan 1941`, `Housewarming Visit`, `Sichuan Dinner Plans`, `Morning Coffee & Commute`, `Weekend Mountain Escape`, `Product Team Standup`, `Feature Film Stress Test`) with live **Lesson Vocab Match %**.
   - **Custom Import Studio:** Drag-and-drop local Video + `.srt` / `.vtt` / `.txt` or paste bilingual dialogue with auto-timing.
   - **3-Step Graded Onboarding:** Script choice, HSK placement / 12-word calibration check (pre-seeds Known bank), and daily goal selection.

---

## 3. Persistence & Storage Inventory (All Local Today)

| Store / Module | Storage Engine & Key | Included in JSON Backup? |
|---|---|---|
| `progressStore.ts` | `localStorage`: `linguaplay_progress_v1` | Yes (root) |
| `mediaCardStore.ts` | `localStorage`: `linguaplay_media_cards_v2` | Yes |
| `wordStatusStore.ts` | `localStorage`: `linguaplay_word_status_v1` | Yes |
| `wordNotesStore.ts` | `localStorage`: `linguaplay_word_notes_v1` | Yes |
| `bookmarkStore.ts` | `localStorage`: `linguaplay_sentence_bookmarks_v1` | Yes |
| `toneStatsStore.ts` | `localStorage`: `linguaplay_tone_stats_v1` | Yes |
| `customLessonStore.ts` | `localStorage`: `linguaplay_custom_lessons_v1` | Yes |
| `learningMemory.ts` | `localStorage`: `linguaplay_memory_v1` | Runtime observational |
| `speechEngine.ts` | `localStorage`: `linguaplay_speech_prefs_v1` | Device preference |
| `themeController.ts` | `localStorage`: `linguaplay_theme_v2` | Device preference |
| `soundEffects.ts` | `localStorage`: `linguaplay_sfx_enabled` | Device preference |
| `onboardingController.ts` | `localStorage`: `linguaplay_onboarding_done_v1` | Device preference |
| `learningCoreController.ts` | `localStorage`: `linguaplay_overlay_trans_v1` | Device preference |
| `uiBindings.ts` | `localStorage`: `linguaplay_sub_scale_v1` | Device preference |
| `lexiconCache.ts` | `IndexedDB`: `linguaplay_lexicon_cache` | Derived cache |
| `hanziStrokeLoader.ts` | `IndexedDB`: `linguaplay_hanzi_strokes_v1` | Derived cache |

---

## 4. Next 10 Phases Roadmap (Ready for PM Prioritization & Grooming)

| Phase | Title | Strategic Value & Scope | Dependencies / Notes |
|---|---|---|---|
| **Phase 44** | **Firebase Auth & Offline-First Firestore Cross-Device Sync** | Sign in with Google (`signInWithPopup`) + real-time sync of `wordStatus`, `mediaCards`, `progress`, `wordNotes`, `bookmarks`, `toneStats`, and `customLessons` across iPhone, iPad, and desktop with quota-safe debounced writes. | Requires user approval of Firebase setup prompt. |
| **Phase 45** | **Bulk Vocabulary Importer (Pleco / Skritter / Hack Chinese / HSK Lists)** | Paste or upload `.txt`/`.csv`/`.tsv` lists (or one-tap HSK 1–6 level presets) with preview & conflict resolution so migrating learners immediately seed their Known / Learning banks without starting from zero. | Pure client-side; zero backend needed. |
| **Phase 46** | **Rich Anki `.apkg` / Media Package Export** | Upgrade TSV export to generate a complete Anki import bundle (`.apkg` or zipped TSV + captured frame `.jpg` thumbnails + HSK tags + personal notes + tone sandhi fields). | Pure client-side (`jszip` / SQLite or media zip). |
| **Phase 47** | **"Today's 5-Minute Session" Guided Daily Habit Launcher** | Add a focused 3-step launch card at the top of Progress (1. Clear Due FSRS Reviews → 2. Continue Watching 2 Minutes → 3. One 60-Second Tone/Write Drill) + "Words Moving to Known" weekly velocity chart. | Builds directly on existing Progress & Review controllers. |
| **Phase 48** | **HSK 5–6 Frequency & New HSK 3.0 Mastery Bands** | Expand `progressStore.getHSKBreakdown()` and transcript filters from HSK 1–4 to full HSK 1–6 (plus optional HSK 3.0 mapping) using the bundled 120K lexicon. | Pure client-side; verify bundle metadata. |
| **Phase 49** | **Multi-Character Handwriting Canvas & Radical Search Lookup** | Draw an unknown Hanzi on a quick lookup pad (or pick by radical + stroke count) in the Word Study search bar to find characters you can't type in pinyin. | Uses existing `hanziStrokeLoader` medians / stroke matching. |
| **Phase 50** | **Audio-Only Podcast / MP3 + Synced LRC/SRT Mode** | Support uploading `.mp3`/`.m4a`/`.wav` audio tracks with `.srt`/`.lrc` transcripts in a compact audio-wave stage (zero video jump, full transcript & immersion parity). | Extends `cinemaPlayerController` + `subtitleParser`. |
| **Phase 51** | **Subtitle Dual-Track Offset Fine-Tuner & AI/Heuristic Auto-Alignment** | Visual `±100ms` / `±500ms` sync bar + two-point drift correction when user-imported `.srt` files lag behind local videos. | Preserves Video Time Authority (`video.currentTime - offset`). |
| **Phase 52** | **Offline PWA Media & Lesson Pack Caching** | Explicit "Save Lesson Offline" toggle in Library caching video/SRT/strokes via Cache API + Service Worker so flights/commutes work with zero signal. | Builds on `vite-plugin-pwa` & `pwaController.ts`. |
| **Phase 53** | **Automated E2E & Visual Regression Harness (Playwright + Determinism Suite)** | Automated mobile (`390×844`) & desktop (`1440×900`) checks verifying zero video jump on every study click, RC-1 replay determinism, and zero horizontal overflow. | Dev/CI infrastructure; protects locked invariants. |

---

## 5. PM → Lead Engineer Working Protocol

When the Project Manager sends specs or experiments back to the Lead Engineer, include:
1. **Target Phase / Experiment Name** and whether it is **Core Production** or an **Isolated Experiment** (feature-flagged or reversible).
2. **User Problem & Acceptance Criteria** (2–5 crisp verifiable behaviors).
3. **Invariant Check:** Confirm whether `CONSTITUTION.md` (RC-1) or `#video-surface` stability is touched (default: **must remain untouched**).
4. **Batch Size:** Prefer cohesive 1–3 phase batches so every change ships verified (`tsc --noEmit` + `vite build` + Jest green).
