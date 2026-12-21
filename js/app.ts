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

  // 1. Prime curated lexicon synchronously (<1ms) so UI & Progress render safely on frame 1
  dictionaryEngine.initializeCuratedBaseline();

  // 2. Mount responsive UI & load initial lesson immediately on instant curated lexicon
  const { loadDemo, resegmentCurrentSubtitles } = initUI();
  await loadDemo();

  console.log(`[LinguaPlay] First interactive paint in ${Math.round(performance.now() - bootStart)}ms`);

  // 2. Defer 120k background lexicon worker until after first paint & initial media metadata
  //    so iPhone Safari never competes with 13MB JSON hydration during boot interaction.
  const scheduleIdle = (cb: () => void, delayMs: number) => {
    const win = window as Window & {
      requestIdleCallback?: (fn: () => void, opts?: { timeout: number }) => number;
    };
    if (typeof win.requestIdleCallback === 'function') {
      setTimeout(() => win.requestIdleCallback!(cb, { timeout: 2000 }), delayMs);
    } else {
      setTimeout(cb, delayMs);
    }
  };

  scheduleIdle(() => {
    const lexiconReadyPromise = dictionaryEngine.initializeInstant();
    lexiconReadyPromise.then(() => {
      scheduleIdle(() => {
        void resegmentCurrentSubtitles();
      }, 120);
    });
  }, 650);
}

bootstrap();
