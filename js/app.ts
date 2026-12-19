/**
 * PURPOSE: Application Entry Point.
 * WHY THIS EXISTS: Orchestrates instant non-blocking boot and engine lifecycle.
 *
 * RUNTIME INVARIANTS (RC-1):
 *   - Video Time Authority: video.currentTime is the sole source of truth for subtitle sync.
 *   - Deterministic Tokenization: Identical input text + lexicon always produces identical token streams.
 *   - Lexicon Authority: Explicitly tracks FALLBACK -> FULL upgrade when off-thread worker completes.
 */

import { initUI } from './uiBindings.ts';
import { dictionaryEngine } from './dictionaryEngine.ts';

async function bootstrap() {
  const bootStart = performance.now();

  // 1. Instant non-blocking lexicon startup (curated FALLBACK in <5ms, Worker FULL in background)
  const lexiconReadyPromise = dictionaryEngine.initializeInstant();

  // 2. Mount responsive UI & load initial lesson immediately without blocking paint
  const { loadDemo, resegmentCurrentSubtitles } = initUI();
  await loadDemo();

  console.log(`[LinguaPlay] First interactive paint in ${Math.round(performance.now() - bootStart)}ms`);

  // 3. Once full 120k lexicon finishes off-thread (IndexedDB or network), upgrade active subtitles seamlessly
  lexiconReadyPromise.then(() => {
    void resegmentCurrentSubtitles();
  });
}

bootstrap();
