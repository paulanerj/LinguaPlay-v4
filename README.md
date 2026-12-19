# LinguaPlay

LinguaPlay is a deterministic, offline-capable Mandarin language learning studio driven by synchronized video subtitles, acoustic tone analysis, and FSRS spaced repetition.

## Tech Stack
- **TypeScript + Vite** (SPA with `vite-plugin-pwa` offline precaching)
- **Tailwind CSS v4** with semantic Light/Dark Studio design tokens (`css/app.css`)
- **Web Worker + IndexedDB** off-main-thread lexicon engine (`js/workers/lexiconWorker.ts`)
- **Web Audio API & Canvas** real-time YIN F0 pitch tracker and Tianzige writing lab

## Core Architecture
- **Deterministic Runtime Core (`js/`)**: `app.ts`, `state.ts`, `subtitleParser.ts` (SRT/WebVTT + bilingual tracks), `subtitleSync.ts`, `subtitleRenderer.ts`, `tokenTrie.ts`, `segmentationPostProcessor.ts`, `dictionaryEngine.ts`, `attentionEngine.ts`, `frequencyHeatmap.ts`, `learningMemory.ts`, `pedagogy.ts`, and `uiBindings.ts`.
- **Pedagogical & Audio Engines (`js/engine/`)**:
  - `lexiconCodec.ts`, `lexiconCache.ts`, `lexiconWorkerClient.ts`: Binary-packed CEDICT trie + IndexedDB cache.
  - `linguisticAnalyzer.ts`, `toneContour.ts`, `characterBreakdown.ts`: Simplified/Traditional conversion, tone sandhi detection, grammar patterns, 5-level Chao tone contours, radical decomposition, and stroke animations.
  - `pitchTracker.ts`, `dictationGrader.ts`, `commuteAudioPlayer.ts`: Real-time F0 pitch scoring, active listening dictation grading, tone-pair minimal ear drills, and hands-free commute audio playback.
  - `fsrsEngine.ts`, `mediaCardStore.ts`, `progressStore.ts`, `comprehensibleInput.ts`, `customLessonStore.ts`: FSRS-4.5 review scheduling, media flashcards, streaks, HSK bands, JSON/Anki export, custom paste-to-SRT lessons, and scene vocab briefings.
- **Scoped UI Controllers (`js/ui/`)**: `learningCoreController.ts`, `transcriptController.ts`, `wordStudyController.ts`, `sentenceLabController.ts`, `savedAndDevController.ts`, `progressController.ts`, `libraryModalController.ts`, `studyWorkspaceTabs.ts`, `writingLabWidget.ts`, `translationService.ts`, and `pwaController.ts`.

## Scripts
- `npm run dev` — Start development server on port 3000
- `npm run build` — Production build + PWA service worker bundle
- `npm run lint` — Strict TypeScript check (`tsc --noEmit`)
- `npm test` — Run Jest unit test suite
