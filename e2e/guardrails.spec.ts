import { expect, Page, test } from '@playwright/test';

interface RectSnapshot {
  x: number;
  y: number;
  width: number;
  height: number;
}

const LEARNER_TABS = ['transcript', 'word', 'lab', 'saved', 'progress'] as const;

async function bootAppCleanly(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('linguaplay_onboarding_done_v1', '1');
    window.localStorage.removeItem('linguaplay_subtitle_sync_v1');
  });

  // Stub external media requests so tests run fast and deterministically offline
  await page.route('**/*.mp4', (route) => route.abort());
  await page.route('https://**', (route) => route.abort());

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#transcript-panel .transcript-row', { timeout: 15_000 });
}

async function measureVideoSurface(page: Page): Promise<RectSnapshot> {
  return page.evaluate(() => {
    const el = document.getElementById('video-surface');
    if (!el) throw new Error('#video-surface not found');
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
}

function assertZeroVideoJump(before: RectSnapshot, after: RectSnapshot, context: string) {
  expect(Math.abs(after.x - before.x), `${context}: x shifted`).toBeLessThanOrEqual(1);
  expect(Math.abs(after.y - before.y), `${context}: y shifted`).toBeLessThanOrEqual(1);
  expect(Math.abs(after.width - before.width), `${context}: width shifted`).toBeLessThanOrEqual(1);
  expect(Math.abs(after.height - before.height), `${context}: height shifted`).toBeLessThanOrEqual(1);
}

async function selectLearnerTab(page: Page, tab: (typeof LEARNER_TABS)[number], isMobile: boolean) {
  const selector = isMobile
    ? `#mobile-tab-bar .mobile-tab-btn[data-tab="${tab}"]`
    : `#tab-bar .workspace-tab-btn[data-tab="${tab}"]`;
  await page.locator(selector).click();
  await page.waitForTimeout(80);
}

async function setTheme(page: Page, mode: 'dark' | 'light') {
  await page.evaluate((targetMode) => {
    const html = document.documentElement;
    if (targetMode === 'dark') {
      html.classList.add('dark');
      window.localStorage.setItem('linguaplay_theme', 'dark');
    } else {
      html.classList.remove('dark');
      window.localStorage.setItem('linguaplay_theme', 'light');
    }
  }, mode);
  await page.waitForTimeout(60);
}

test.describe('LinguaPlay Automated Study Guardrails (Phase 53)', () => {
  test('Zero Video Jump Guard across core study controls', async ({ page }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    await bootAppCleanly(page);

    const baseline = await measureVideoSurface(page);
    expect(baseline.width).toBeGreaterThan(200);
    expect(baseline.height).toBeGreaterThan(100);

    const isFocusV2 = await page.evaluate(() => document.body.classList.contains('ui-focus-v2'));

    if (isMobile && isFocusV2) {
      // On mobile Focus v2, Subtitle Sync & Search/HSK live inside the unified Options (...) sheet
      await page.locator('#btn-open-sheet').click();
      await expect(page.locator('#mobile-sheet')).toHaveClass(/is-open/);
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'open Options sheet');

      const sheetSyncHost = page.locator('#subtitle-sync-sheet-host');
      await sheetSyncHost.locator('[data-sync-nudge="100"]').click();
      await expect(sheetSyncHost.locator('[data-sync-readout]')).toHaveText('+100ms');
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Subtitle Sync +100ms');

      await sheetSyncHost.locator('[data-sync-nudge="-100"]').click();
      await expect(sheetSyncHost.locator('[data-sync-readout]')).toHaveText('0ms');
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Subtitle Sync -100ms');

      await page.locator('#btn-sheet-search-transcript').click();
      await expect(page.locator('#transcript-search-drawer')).toBeVisible();
      await page.locator('[data-transcript-filter="hsk12"]').click();
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'filter HSK 1-2');
      await page.locator('[data-transcript-filter="hsk34"]').click();
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'filter HSK 3-4');
      await page.locator('[data-transcript-filter="hsk56"]').click();
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'filter HSK 5-6');
      await page.locator('[data-transcript-filter="all"]').click();
      await page.locator('#btn-toggle-transcript-search').click({ force: true });
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'reset & close HSK drawer');
    } else {
      // 1. Open Lines View drawer & adjust Subtitle Sync stepper (+100ms, -100ms, Reset)
      await page.locator('#btn-transcript-view-menu').click();
      await expect(page.locator('#transcript-view-drawer')).toBeVisible();
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'open View drawer');

      const drawerHost = page.locator('#subtitle-sync-drawer-host');
      await drawerHost.locator('[data-sync-nudge="100"]').click();
      await expect(drawerHost.locator('[data-sync-readout]')).toHaveText('+100ms');
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Subtitle Sync +100ms');

      await drawerHost.locator('[data-sync-nudge="-100"]').click();
      await expect(drawerHost.locator('[data-sync-readout]')).toHaveText('0ms');
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Subtitle Sync -100ms');

      await drawerHost.locator('[data-sync-nudge="500"]').click();
      await expect(drawerHost.locator('[data-sync-readout]')).toHaveText('+500ms');
      await drawerHost.locator('[data-sync-reset]').click();
      await expect(drawerHost.locator('[data-sync-readout]')).toHaveText('0ms');
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Subtitle Sync Reset');

      // Close View drawer
      await page.locator('#btn-transcript-view-menu').click();
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'close View drawer');

      // 2. Open & close i+1 Vocab Briefing drawer
      await page.locator('#btn-scene-vocab').click();
      await expect(page.locator('#scene-vocab-drawer')).toBeVisible();
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'open i+1 Vocab briefing');

      await page.locator('#btn-scene-vocab').click();
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'close i+1 Vocab briefing');

      // 3. Open Search / HSK 1-6 filter drawer & toggle HSK 1-2, HSK 3-4, HSK 5-6, All
      await page.locator('#btn-toggle-transcript-search').click();
      await expect(page.locator('#transcript-search-drawer')).toBeVisible();
      await page.locator('[data-transcript-filter="hsk12"]').click();
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'filter HSK 1-2');
      await page.locator('[data-transcript-filter="hsk34"]').click();
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'filter HSK 3-4');
      await page.locator('[data-transcript-filter="hsk56"]').click();
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'filter HSK 5-6');
      await page.locator('[data-transcript-filter="all"]').click();
      await page.locator('#btn-toggle-transcript-search').click();
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'reset & close HSK drawer');
    }

    // 4. Tap a Chinese token in transcript -> open word popover / Word Study -> toggle familiarity
    const firstToken = page.locator('#transcript-panel .transcript-row .token').first();
    await expect(firstToken).toBeVisible();
    await firstToken.click();
    await page.waitForTimeout(120);
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'word tap inspection');

    const statusBtn = page.locator('[data-word-status="2"]').first();
    if (await statusBtn.isVisible()) {
      await statusBtn.click();
      await page.waitForTimeout(80);
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'word familiarity toggle');
    }

    // Dismiss floating mobile popover if open before tab switches
    await page.keyboard.press('Escape');
    await page.waitForTimeout(60);

    // 5. Switch across all 5 learner tabs and back to Lines
    for (const tab of ['word', 'lab', 'saved', 'progress'] as const) {
      await selectLearnerTab(page, tab, isMobile);
      if (isMobile) {
        // On phone (<768px), non-Lines tabs intentionally fold into compact Mini-Player
        const collapsed = await page.evaluate(() =>
          document.body.classList.contains('video-collapsed')
        );
        expect(collapsed, `mobile tab ${tab} activates mini-player`).toBe(true);
      } else {
        assertZeroVideoJump(baseline, await measureVideoSurface(page), `switch to tab ${tab}`);
      }
    }

    await selectLearnerTab(page, 'transcript', isMobile);
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'return to transcript tab');
  });

  test('Zero Horizontal Overflow, HSK 1–6 Bands & Touch Ergonomics in Dark and Daylight themes', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    await bootAppCleanly(page);

    for (const theme of ['dark', 'light'] as const) {
      await setTheme(page, theme);

      for (const tab of LEARNER_TABS) {
        await selectLearnerTab(page, tab, isMobile);

        const metrics = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth
        }));

        expect(
          metrics.scrollWidth,
          `Horizontal overflow on tab=${tab} theme=${theme} (${testInfo.project.name})`
        ).toBeLessThanOrEqual(metrics.innerWidth);

        if (tab === 'progress') {
          // Verify Phase 48: Full HSK 1–6 bands render cleanly
          const bandCount = await page.locator('[data-hsk-band-level]').count();
          expect(bandCount).toBe(6);

          // Toggle HSK 3.0 and ensure zero overflow
          await page.locator('[data-hsk-system="hsk3"]').click();
          await expect(page.locator('[data-hsk-band-level]')).toHaveCount(6);
          const afterHsk3 = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth
          }));
          expect(afterHsk3.scrollWidth).toBeLessThanOrEqual(afterHsk3.innerWidth);
          await page.locator('[data-hsk-system="hsk2"]').click();
        }
      }
    }

    if (isMobile) {
      // Assert mobile bottom tab bar ergonomics (>= 44px touch targets)
      const tabRects = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>('#mobile-tab-bar .mobile-tab-btn')).map(
          (btn) => {
            const r = btn.getBoundingClientRect();
            return { tab: btn.dataset.tab || '', width: r.width, height: r.height };
          }
        )
      );
      expect(tabRects.length).toBe(5);
      for (const rect of tabRects) {
        expect(rect.height, `mobile tab ${rect.tab} height >= 44px`).toBeGreaterThanOrEqual(44);
        expect(rect.width, `mobile tab ${rect.tab} width >= 44px`).toBeGreaterThanOrEqual(44);
      }
    }
  });

  test('RC-1 Temporal Sync Determinism across repeated timestamp seeks', async ({ page }) => {
    await bootAppCleanly(page);

    // Collect deterministic midpoint timestamps from rendered cues in the active track
    const seekTimestamps = await page.evaluate(() => {
      const rows = Array.from(
        document.querySelectorAll<HTMLElement>('#transcript-panel .transcript-row')
      );
      const picks = rows.slice(0, Math.min(8, rows.length)).filter((_, idx) => idx % 2 === 0);
      return picks
        .map((row) => {
          const start = parseFloat(row.dataset.start || '0');
          const end = parseFloat(row.dataset.end || String(start + 2));
          return Math.round(((start + end) / 2) * 1000) / 1000;
        })
        .filter((t) => Number.isFinite(t));
    });

    expect(seekTimestamps.length).toBeGreaterThanOrEqual(2);

    const runSeekSequence = async (timestamps: number[]) => {
      const observations: Array<{ time: number; activeId: string | null; tokens: string[] }> = [];
      for (const t of timestamps) {
        const snap = await page.evaluate((targetTime) => {
          const video = document.querySelector<HTMLVideoElement>('video');
          if (!video) throw new Error('<video> element not found');
          try {
            Object.defineProperty(video, 'currentTime', {
              configurable: true,
              writable: true,
              value: targetTime
            });
          } catch {
            video.currentTime = targetTime;
          }
          video.dispatchEvent(new Event('timeupdate'));

          const activeRow = document.querySelector<HTMLElement>(
            '#transcript-panel .transcript-row.active'
          );
          const overlayTokens = Array.from(
            document.querySelectorAll<HTMLElement>('#subtitle-display .sub-token')
          ).map((el) => el.dataset.token || el.textContent?.trim() || '');
          const rowTokens = activeRow
            ? Array.from(activeRow.querySelectorAll<HTMLElement>('.token')).map(
                (el) => el.dataset.token || el.textContent?.trim() || ''
              )
            : [];

          return {
            time: targetTime,
            activeId: activeRow?.dataset.id ?? null,
            tokens: overlayTokens.length > 0 ? overlayTokens : rowTokens
          };
        }, t);
        observations.push(snap);
      }
      return observations;
    };

    const run1 = await runSeekSequence(seekTimestamps);
    const run2 = await runSeekSequence(seekTimestamps);

    expect(run2).toEqual(run1);

    const distinctIds = new Set(run1.map((r) => r.activeId).filter(Boolean));
    expect(distinctIds.size).toBeGreaterThanOrEqual(2);
    for (const obs of run1) {
      expect(obs.activeId).not.toBeNull();
      expect(obs.tokens.length).toBeGreaterThan(0);
    }
  });

  test('Sprint 3: Audio Podcast + LRC Stage (Zero Video Jump) & Offline Lesson Packs', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const openLibrarySelector = isMobile ? '#btn-open-library-mobile' : '#btn-open-library';
    await bootAppCleanly(page);

    const baseline = await measureVideoSurface(page);
    expect(baseline.width).toBeGreaterThan(200);
    expect(baseline.height).toBeGreaterThan(100);

    // 1. Open Library and verify Offline Storage footer + per-lesson Save Offline / Remove flow
    await page.locator(openLibrarySelector).click();
    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);
    await expect(page.locator('#library-offline-footer')).toBeVisible();
    await expect(page.locator('#library-offline-footer')).toContainText('0 packs saved');

    const saveCommuteBtn = page.locator('[data-offline-save="morning_commute"]');
    await expect(saveCommuteBtn).toBeVisible();
    await saveCommuteBtn.click();

    const removeCommuteBtn = page.locator('[data-offline-remove="morning_commute"]');
    await expect(removeCommuteBtn).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('#library-offline-footer')).toContainText('1 pack saved');
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'save offline pack in Library');

    await removeCommuteBtn.click();
    await expect(saveCommuteBtn).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('#library-offline-footer')).toContainText('0 packs saved');

    // 2. Create an Audio Podcast + synced LRC lesson via + Create studio
    await page.locator('[data-library-view="create"]').click();
    await page.locator('[data-create-media-kind="audio"]').click();
    await page.locator('#btn-insert-sample-script').click();
    await page.locator('#btn-create-custom-lesson').click();

    // 3. Assert Audio Stage overlay is active inside #video-surface with Zero Video Jump (<= 1px)
    await expect(page.locator('#audio-stage-overlay')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('#video-surface')).toHaveClass(/is-audio-stage/);
    await expect(page.locator('#transcript-panel .transcript-row')).toHaveCount(3, {
      timeout: 10_000
    });
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'enter Audio Podcast lesson');

    // Verify zero horizontal overflow in Audio Podcast mode
    const overflowMetrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    expect(
      overflowMetrics.scrollWidth,
      `Horizontal overflow in Audio Podcast mode (${testInfo.project.name})`
    ).toBeLessThanOrEqual(overflowMetrics.innerWidth);

    // 4. Verify Audio badge in My Lessons and switch back to curated Video lesson with Zero Video Jump
    await page.locator(openLibrarySelector).click();
    await page.locator('[data-library-view="custom"]').click();
    await expect(page.locator('[data-audio-badge="true"]').first()).toBeVisible();

    await page.locator('[data-library-view="curated"]').click();
    await page.locator('[data-lesson-id="morning_commute"]').click();

    await expect(page.locator('#audio-stage-overlay')).toBeHidden({ timeout: 10_000 });
    await expect(page.locator('#video-surface')).not.toHaveClass(/is-audio-stage/);
    assertZeroVideoJump(
      baseline,
      await measureVideoSurface(page),
      'return from Audio Podcast to Video lesson'
    );
  });

  test('Sprint 4: Handwriting & Radical Lookup Pad + Rich Anki Media Export (Zero Video Jump)', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    await bootAppCleanly(page);

    const baseline = await measureVideoSurface(page);
    expect(baseline.width).toBeGreaterThan(200);
    expect(baseline.height).toBeGreaterThan(100);

    // 1. Open Word Study tab -> open Handwriting & Radical Lookup Pad
    await selectLearnerTab(page, 'word', isMobile);
    if (!isMobile) {
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'switch to Word Study tab');
    }

    const padTrigger = page.locator('#btn-toggle-hanzi-pad');
    await expect(padTrigger).toBeVisible();
    await padTrigger.click();
    await expect(page.locator('#hanzi-lookup-pad')).toBeVisible();
    if (!isMobile) {
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'open Handwriting/Radical Pad');
    }

    // Verify touch-action: none on drawing canvas
    const canvas = page.locator('#hanzi-lookup-canvas');
    await expect(canvas).toBeVisible();
    const touchAction = await canvas.evaluate((el) => getComputedStyle(el).touchAction);
    expect(touchAction).toBe('none');

    // Draw a horizontal stroke (一) across the canvas via pointer events
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width * 0.2, box!.y + box!.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width * 0.8, box!.y + box!.height * 0.5, { steps: 6 });
    await page.mouse.up();

    await expect(page.locator('#hanzi-draw-stroke-counter')).toHaveText('1 stroke');
    await expect(page.locator('#hanzi-draw-candidates [data-hanzi-candidate="一"]')).toBeVisible();

    // Verify Undo & Clear work deterministically
    await page.locator('#btn-hanzi-draw-undo').click();
    await expect(page.locator('#hanzi-draw-stroke-counter')).toHaveText('0 strokes');

    // Switch to Radical Lookup -> select 木 -> pick 木 and inspect full Word Study entry
    await page.locator('[data-hanzi-pad-mode="radical"]').click();
    await page.locator('[data-hanzi-radical="木"]').click();
    const woodChip = page.locator('.hanzi-rad-results-grid [data-hanzi-candidate="木"]');
    await expect(woodChip).toBeVisible();
    await woodChip.click();

    await expect(page.locator('#focus-panel')).toContainText('木');

    // Check zero horizontal overflow on Word Study with pad used
    const wordOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    expect(
      wordOverflow.scrollWidth,
      `Horizontal overflow in Word Study Hanzi Pad (${testInfo.project.name})`
    ).toBeLessThanOrEqual(wordOverflow.innerWidth);

    // Dismiss mobile quick-word popover if open so Review controls are unobstructed
    const closePopoverBtn = page.locator('#btn-close-popover');
    if (await closePopoverBtn.isVisible().catch(() => false)) {
      await closePopoverBtn.click();
    }

    // 2. Open Review -> Deck -> mine cards -> open Rich Anki Export sheet
    await selectLearnerTab(page, 'saved', isMobile);

    const exportBtn = page.locator('#btn-export-anki');
    await expect(async () => {
      if (!(await exportBtn.isVisible())) {
        await page.locator('#btn-mine-scene-cards').first().click();
      }
      await expect(exportBtn).toBeVisible({ timeout: 1_500 });
    }).toPass({ timeout: 15_000 });
    await exportBtn.click();

    const ankiModal = page.locator('#anki-export-modal');
    await expect(ankiModal).toHaveClass(/is-open/);
    await expect(ankiModal.locator('[data-anki-preview-summary]')).toContainText('card');
    await expect(ankiModal.locator('#btn-anki-download-zip')).toBeEnabled();
    await expect(ankiModal.locator('#btn-anki-download-tsv')).toBeEnabled();

    // Switch export scopes cleanly
    await ankiModal.locator('[data-anki-scope="due_learning"]').click();
    await ankiModal.locator('[data-anki-scope="all"]').click();

    if (!isMobile) {
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'open Rich Anki Export modal');
    }

    const exportOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    expect(
      exportOverflow.scrollWidth,
      `Horizontal overflow in Anki Export modal (${testInfo.project.name})`
    ).toBeLessThanOrEqual(exportOverflow.innerWidth);

    await ankiModal.locator('#btn-close-anki-export').click();
    await expect(ankiModal).not.toHaveClass(/is-open/);

    // Return to Lines and verify Zero Video Jump holds on both mobile and desktop
    await selectLearnerTab(page, 'transcript', isMobile);
    assertZeroVideoJump(
      baseline,
      await measureVideoSurface(page),
      'return to Lines after Sprint 4 tools'
    );
  });

  test('Sprint 5: Mobile Library Alignment, Create Format Sync & Touch Polish', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const openLibrarySelector = isMobile ? '#btn-open-library-mobile' : '#btn-open-library';
    await bootAppCleanly(page);

    const baseline = await measureVideoSurface(page);

    // 1. Open Library modal and assert flush full-width mobile geometry / symmetric centering
    await page.locator(openLibrarySelector).click();
    const libraryModal = page.locator('#library-modal');
    await expect(libraryModal).toHaveClass(/is-open/);
    await page.waitForTimeout(260);

    const modalMetrics = await page.evaluate(() => {
      const el = document.getElementById('library-modal');
      if (!el) throw new Error('#library-modal not found');
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, width: r.width, vw: window.innerWidth };
    });

    if (isMobile) {
      expect(modalMetrics.left, 'Mobile Library sheet left flush').toBeLessThanOrEqual(2);
      expect(modalMetrics.right, 'Mobile Library sheet right flush').toBeGreaterThanOrEqual(
        modalMetrics.vw - 2
      );
    } else {
      const rightMargin = modalMetrics.vw - modalMetrics.right;
      expect(Math.abs(modalMetrics.left - rightMargin), 'Desktop Library centered').toBeLessThanOrEqual(2);
    }

    // Verify disabled empty Clear Offline Cache action
    await expect(page.locator('#btn-clear-offline-cache')).toBeDisabled();

    // Verify sleek Import word list banner & inline poster shelf Save Offline control
    await expect(page.locator('#btn-library-import-vocab')).toBeVisible();
    await expect(page.locator('.cinema-poster-footer [data-offline-save="princess_iron_fan"]')).toBeVisible();

    // 2. Switch to + Create and verify Video / Script <-> Audio Podcast strict format sync
    await page.locator('[data-library-view="create"]').click();
    await expect(page.locator('#custom-lesson-title')).toHaveAttribute(
      'placeholder',
      'e.g. Beijing Coffee Shop Scene'
    );
    await expect(page.locator('#custom-lesson-dropzone-text')).toContainText('.mp4/.webm');
    await expect(page.locator('#btn-pick-audio-file')).toHaveText('Attach Video (.mp4 / .webm)');
    await expect(page.locator('#custom-lesson-audio-input')).toHaveAttribute('accept', '.mp4,.webm,video/*');

    await page.locator('[data-create-media-kind="audio"]').click();
    await expect(page.locator('#custom-lesson-title')).toHaveAttribute(
      'placeholder',
      'e.g. Beijing Morning Podcast'
    );
    await expect(page.locator('#custom-lesson-dropzone-text')).toContainText('.mp3/.m4a/.wav/.ogg');
    await expect(page.locator('#btn-pick-audio-file')).toHaveText('Attach Audio (.mp3 / .m4a / .wav)');
    await expect(page.locator('#custom-lesson-audio-input')).toHaveAttribute(
      'accept',
      '.mp3,.m4a,.wav,.ogg,audio/*'
    );

    await page.locator('[data-create-media-kind="video"]').click();
    await expect(page.locator('#btn-pick-audio-file')).toHaveText('Attach Video (.mp4 / .webm)');

    await page.locator('#btn-close-library').click();
    await expect(libraryModal).not.toHaveClass(/is-open/);
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'close Library after Sprint 5 check');

    // 3. On mobile, verify Keyboard Shortcuts is hidden in Studio Settings & idle mini-player text is crisp
    if (isMobile) {
      await page.locator('#btn-open-sheet').click();
      await expect(page.locator('#mobile-sheet')).toHaveClass(/is-open/);
      await page.locator('[data-settings-tab="media"]').click();
      await expect(page.locator('#sheet-btn-shortcuts')).toBeHidden();
      await page.locator('#btn-close-sheet').click();

      await selectLearnerTab(page, 'word', true);
      const miniLine = page.locator('#mini-player-line');
      await expect(miniLine).toBeVisible();
      await expect(miniLine).toHaveText('Ready · Tap Play');
      const isClipped = await miniLine.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
      expect(isClipped, 'Idle mini-player text must not truncate on 390px phone').toBe(false);
    }
  });

  test('Sprint 7: YouTube Embed Format Sync, Paired Immersion Stage & Zero Video Jump', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const openLibrarySelector = isMobile ? '#btn-open-library-mobile' : '#btn-open-library';

    // Inject deterministic YT.Player stub BEFORE app boot so we verify zero-network offline-safe E2E playback
    await page.addInitScript(() => {
      const mockRegistry: {
        instances: Array<{
          videoId: string;
          currentTime: number;
          duration: number;
          state: number;
          rate: number;
          muted: boolean;
          volume: number;
          destroyed: boolean;
          onStateChange?: (ev: { data: number }) => void;
        }>;
      } = { instances: [] };

      (window as unknown as Record<string, unknown>).__mockYtRegistry = mockRegistry;

      class MockYTPlayer {
        private record: (typeof mockRegistry.instances)[number];
        private hostEl: HTMLElement | null;

        constructor(
          elementOrId: string | HTMLElement,
          opts: {
            videoId: string;
            playerVars?: { start?: number };
            events?: {
              onReady?: () => void;
              onStateChange?: (ev: { data: number }) => void;
            };
          }
        ) {
          this.hostEl =
            typeof elementOrId === 'string'
              ? document.getElementById(elementOrId)
              : elementOrId;

          this.record = {
            videoId: opts.videoId,
            currentTime: opts.playerVars?.start ?? 0,
            duration: 180,
            state: 2,
            rate: 1,
            muted: false,
            volume: 100,
            destroyed: false,
            onStateChange: opts.events?.onStateChange
          };
          mockRegistry.instances.push(this.record);

          if (this.hostEl) {
            const iframe = document.createElement('iframe');
            iframe.setAttribute('data-mock-youtube-iframe', opts.videoId);
            iframe.src = 'about:blank';
            this.hostEl.appendChild(iframe);
          }

          setTimeout(() => {
            opts.events?.onReady?.();
          }, 10);
        }

        playVideo() {
          this.record.state = 1;
          this.record.onStateChange?.({ data: 1 });
        }
        pauseVideo() {
          this.record.state = 2;
          this.record.onStateChange?.({ data: 2 });
        }
        seekTo(sec: number) {
          this.record.currentTime = sec;
        }
        getCurrentTime() {
          return this.record.currentTime;
        }
        getDuration() {
          return this.record.duration;
        }
        getPlayerState() {
          return this.record.state;
        }
        setPlaybackRate(r: number) {
          this.record.rate = r;
        }
        getPlaybackRate() {
          return this.record.rate;
        }
        mute() {
          this.record.muted = true;
        }
        unMute() {
          this.record.muted = false;
        }
        isMuted() {
          return this.record.muted;
        }
        setVolume(v: number) {
          this.record.volume = v;
        }
        getVolume() {
          return this.record.volume;
        }
        destroy() {
          this.record.destroyed = true;
          if (this.hostEl) this.hostEl.innerHTML = '';
        }
      }

      (window as unknown as Record<string, unknown>).YT = {
        Player: MockYTPlayer
      };
    });

    await bootAppCleanly(page);

    // 1. Zero Startup Overhead: YouTube IFrame API script must NOT be loaded on app boot
    const ytScriptCountOnBoot = await page.evaluate(
      () => document.querySelectorAll('script[src*="youtube.com/iframe_api"]').length
    );
    expect(ytScriptCountOnBoot, 'No YouTube IFrame API script on initial boot').toBe(0);

    const baseline = await measureVideoSurface(page);

    // 2. Open Library -> + Create and verify 3-way format toggle sync & zero horizontal overflow
    await page.locator(openLibrarySelector).click();
    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);
    await page.locator('[data-library-view="create"]').click();

    await expect(page.locator('[data-create-media-kind="video"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#custom-lesson-youtube-section')).toBeHidden();

    await page.locator('[data-create-media-kind="audio"]').click();
    await expect(page.locator('[data-create-media-kind="audio"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#custom-lesson-youtube-section')).toBeHidden();

    await page.locator('[data-create-media-kind="youtube"]').click();
    await expect(page.locator('[data-create-media-kind="youtube"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#custom-lesson-youtube-section')).toBeVisible();
    await expect(page.locator('#btn-pick-audio-file')).toBeHidden();

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasHorizontalOverflow, '3-way format toggle must not overflow viewport').toBe(false);

    // 3. Enter YouTube URL + paired Mandarin SRT and assert live thumbnail/ID preview
    await page.locator('#custom-lesson-title').fill('YouTube Beijing Street Chat');
    await page.locator('#custom-lesson-youtube-url').fill('https://youtu.be/dQw4w9WgXcQ?t=1m30s');
    await expect(page.locator('[data-youtube-preview-id="dQw4w9WgXcQ"]')).toBeVisible();
    await expect(page.locator('#custom-lesson-youtube-preview')).toContainText('1:30');

    const pairedSrt = [
      '1',
      '00:00:01,000 --> 00:00:04,500',
      '大家好！欢迎来到北京街头中文课堂。',
      'Hello everyone! Welcome to Beijing street Mandarin class.',
      '',
      '2',
      '00:00:05,000 --> 00:00:09,000',
      '今天我们用油管视频和字幕一起学习生词。',
      'Today we use YouTube video and subtitles to study new words.'
    ].join('\n');

    await page.locator('#custom-lesson-text').fill(pairedSrt);
    await page.locator('#btn-create-custom-lesson').click();

    // 4. Verify YouTube stage activates with Zero Video Jump (<= 1px) and paired interactive subtitles sync
    await expect(page.locator('#video-surface')).toHaveClass(/is-youtube-stage/);
    await expect(page.locator('#youtube-stage-overlay')).toBeVisible();
    await expect(page.locator('[data-mock-youtube-iframe="dQw4w9WgXcQ"]')).toBeAttached();
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'enter YouTube immersion stage');

    await expect(page.locator('#transcript-panel .subtitle-row')).toHaveCount(2);

    // Advance mock YouTube clock into Cue 1 and verify RC-1 Clock Bridge renders interactive Hanzi overlay
    await page.evaluate(() => {
      const reg = (window as unknown as {
        __mockYtRegistry?: { instances: Array<{ currentTime: number }> };
      }).__mockYtRegistry;
      const last = reg?.instances[reg.instances.length - 1];
      if (last) last.currentTime = 2.0;
    });
    await expect(page.locator('#subtitle-display .token')).not.toHaveCount(0);
    await expect(page.locator('#subtitle-display')).toContainText('北京');

    // 5. Verify My Lessons displays clean YouTube badge and switching back to curated video restores stage cleanly
    await page.locator(openLibrarySelector).click();
    await page.locator('[data-library-view="custom"]').click();
    await expect(page.locator('[data-youtube-badge="true"]')).toHaveText('YouTube');

    await page.locator('[data-library-view="curated"]').click();
    await page.locator('[data-lesson-id="princess_iron_fan"]').click();

    await expect(page.locator('#video-surface')).not.toHaveClass(/is-youtube-stage/);
    await expect(page.locator('#youtube-stage-overlay')).toBeHidden();
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'return to curated video lesson');
  });

  test('Phase 44: Cloud Sync Card in Progress Tab (Offline-First, Zero Overflow & Zero Video Jump)', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    await bootAppCleanly(page);

    const baseline = await measureVideoSurface(page);

    // Switch to Progress tab and verify Cloud Sync card renders cleanly in signed-out offline-first mode
    await selectLearnerTab(page, 'progress', isMobile);
    if (!isMobile) {
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'switch to Progress tab for Cloud Sync');
    }

    const cloudCard = page.locator('#cloud-sync-card');
    await expect(cloudCard).toBeVisible();
    await expect(page.locator('#btn-cloud-signin')).toBeVisible();
    await expect(page.locator('#btn-cloud-signin')).toContainText('Sign in with Google');

    // Verify zero horizontal overflow at both 390x844 and 1440x900
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    expect(
      overflow.scrollWidth,
      `Cloud Sync card must not cause horizontal overflow (${testInfo.project.name})`
    ).toBeLessThanOrEqual(overflow.innerWidth);

    // Verify offline-first local study (daily review goal change) works cleanly without signing in
    const beforeGoalRect = await measureVideoSurface(page);
    const goal30Btn = page.locator('[data-goal-reviews="30"]');
    await goal30Btn.click();
    await expect(goal30Btn).toHaveAttribute('aria-pressed', 'true');
    assertZeroVideoJump(beforeGoalRect, await measureVideoSurface(page), 'update local goal while signed out');
  });

  test('v0.6.1: 5-Film Classic Cinema Showcase, Starter SRT Shortcut & Demo Startup Toggle OFF Welcome Stage (Zero Video Jump)', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    await bootAppCleanly(page);

    const baseline = await measureVideoSurface(page);

    // 1. Open Lesson Library -> Classic Film filter lists all 5 verified Archive.org films
    const openLibBtn = isMobile ? page.locator('#btn-open-library-mobile') : page.locator('#btn-open-library');
    await openLibBtn.click();
    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);

    await page.locator('#btn-toggle-catalog-filters').click();
    await expect(page.locator('#catalog-filters-drawer')).toBeVisible();
    await page.locator('[data-library-filter="film"]').click();

    const expectedClassicIds = [
      'princess_iron_fan',
      'street_angel',
      'spring_in_a_small_town',
      'shizijietou',
      'song_at_midnight'
    ];
    for (const filmId of expectedClassicIds) {
      await expect(page.locator(`#library-list [data-lesson-id="${filmId}"]`)).toBeVisible();
      await expect(page.locator(`#library-list [data-offline-save="${filmId}"]`)).toBeVisible();
    }

    // 2. Launch a lazy-loaded full-length Classic Film and verify full subtitles load cleanly (no starter banner) with Zero Video Jump
    await page.locator('#library-list [data-lesson-id="spring_in_a_small_town"]').click();
    await expect(page.locator('#library-modal')).not.toHaveClass(/is-open/);
    await expect(page.locator('#transcript-panel .transcript-row').first()).toBeVisible();
    await expect(page.locator('#transcript-starter-banner')).toBeHidden();
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'launch Spring in a Small Town full bilingual film');

    // 3. Open Studio Settings -> Media & App, verify Cloud Sync shortcut & toggle Demo Film on Startup OFF
    await page.locator('#btn-open-sheet').click();
    await expect(page.locator('#mobile-sheet')).toHaveClass(/is-open/);
    await page.locator('[data-settings-tab="media"]').click();

    await expect(page.locator('#settings-cloud-sync-row')).toBeVisible();
    await expect(page.locator('#btn-settings-cloud-sync')).toBeVisible();

    const demoToggle = page.locator('#toggle-autoload-demo');
    await expect(demoToggle).toBeChecked();
    await page.locator('label.studio-switch-label:has(#toggle-autoload-demo)').click();
    await expect(demoToggle).not.toBeChecked();

    await page.locator('#btn-close-sheet').click();
    await expect(page.locator('#mobile-sheet')).not.toHaveClass(/is-open/);

    // 4. Welcome Stage Overlay renders inside #video-surface with <= 1px shift and zero overflow
    await expect(page.locator('#video-surface')).toHaveClass(/is-welcome-stage/);
    await expect(page.locator('#welcome-stage-overlay')).toBeVisible();
    await expect(page.locator('#btn-welcome-library')).toBeVisible();
    await expect(page.locator('#btn-welcome-import')).toBeVisible();
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Demo Film on Startup toggle OFF -> Welcome Stage');

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    expect(
      overflow.scrollWidth,
      `Welcome Stage must not cause horizontal overflow (${testInfo.project.name})`
    ).toBeLessThanOrEqual(overflow.innerWidth);

    // 5. Reload page to confirm OFF preference persists cleanly on startup
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#transcript-panel .transcript-row', { timeout: 15_000 });
    await expect(page.locator('#welcome-stage-overlay')).toBeVisible();
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Welcome Stage on reload with startup OFF');

    // 6. Welcome Stage Import button opens Create / Import tab cleanly
    await page.locator('#btn-welcome-import').click();
    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);
    await expect(page.locator('#custom-lesson-dropzone')).toBeVisible();
  });

  test('Phase 55: Scalable Catalog Search, Format/HSK Filters, Full Subtitles Only & Zero Video Jump', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    await bootAppCleanly(page);

    const baseline = await measureVideoSurface(page);

    const openLibBtn = isMobile ? page.locator('#btn-open-library-mobile') : page.locator('#btn-open-library');
    await openLibBtn.click();
    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);

    const searchInput = page.locator('#catalog-search-input');
    await expect(searchInput).toBeVisible();

    // Verify zero horizontal overflow with the scalable filter bar visible
    const checkNoOverflow = async (label: string) => {
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth
      }));
      expect(
        overflow.scrollWidth,
        `Catalog filter bar must not overflow horizontally (${label} · ${testInfo.project.name})`
      ).toBeLessThanOrEqual(overflow.innerWidth);
    };
    await checkNoOverflow('initial curated view');

    // 1. Live English search + focus preservation
    await searchInput.fill('Small Town');
    await expect(page.locator('#library-list [data-lesson-id="spring_in_a_small_town"]')).toBeVisible();
    await expect(page.locator('#library-list [data-lesson-id="street_angel"]')).toHaveCount(0);

    // 2. Live Hanzi search
    await searchInput.fill('马路天使');
    await expect(page.locator('#library-list [data-lesson-id="street_angel"]')).toBeVisible();
    await expect(page.locator('#library-list [data-lesson-id="spring_in_a_small_town"]')).toHaveCount(0);

    // 3. Clear search button
    await page.locator('#btn-clear-catalog-search').click();
    await expect(searchInput).toHaveValue('');

    // 4. Expand compact Filters drawer -> Format filter (Classic Film) + Full Subtitles Only toggle keeps all 5/5 promoted full Classic Films visible
    await expect(page.locator('#catalog-filters-drawer')).toBeHidden();
    await page.locator('#btn-toggle-catalog-filters').click();
    await expect(page.locator('#catalog-filters-drawer')).toBeVisible();

    await page.locator('[data-library-filter="film"]').click();
    await expect(page.locator('#btn-toggle-catalog-filters')).toContainText('Filters (1)');
    for (const id of ['princess_iron_fan', 'street_angel', 'spring_in_a_small_town', 'shizijietou', 'song_at_midnight']) {
      await expect(page.locator(`#library-list [data-lesson-id="${id}"]`)).toBeVisible();
    }

    await page.locator('label.catalog-fullsubs-toggle').click();
    await expect(page.locator('#toggle-full-subtitles-only')).toBeChecked();
    await expect(page.locator('#btn-toggle-catalog-filters')).toContainText('Filters (2)');
    for (const id of ['princess_iron_fan', 'street_angel', 'spring_in_a_small_town', 'shizijietou', 'song_at_midnight']) {
      await expect(page.locator(`#library-list [data-lesson-id="${id}"]`)).toBeVisible();
    }

    // Turn Full Subtitles Only back off
    await page.locator('label.catalog-fullsubs-toggle').click();
    await expect(page.locator('#toggle-full-subtitles-only')).not.toBeChecked();

    // 4b. Wave 1 Short & Podcast format filters show verified full-subtitle lessons
    await page.locator('[data-library-filter="short"]').click();
    await expect(page.locator('#library-list [data-lesson-id="where_is_mama"]')).toBeVisible();
    await expect(page.locator('#library-list [data-lesson-id="fishing_child"]')).toBeVisible();
    await expect(page.locator('#library-list [data-lesson-id="conceited_general"]')).toBeVisible();

    await page.locator('[data-library-filter="podcast"]').click();
    await expect(page.locator('#library-list [data-lesson-id="modern_mandarin_ep1"]')).toBeVisible();
    await expect(page.locator('#library-list [data-lesson-id="modern_mandarin_ep2"]')).toBeVisible();
    await expect(page.locator('#library-list [data-lesson-id="modern_mandarin_ep3"]')).toBeVisible();

    // 5. HSK Band filters (HSK 1-2 -> housewarming & modern_mandarin_ep1; HSK 5-6 -> song_at_midnight)
    await page.locator('[data-library-filter="all"]').click();
    await page.locator('[data-catalog-hsk="1-2"]').click();
    await expect(page.locator('#library-list [data-lesson-id="housewarming"]')).toBeVisible();
    await expect(page.locator('#library-list [data-lesson-id="modern_mandarin_ep1"]')).toBeVisible();
    await expect(page.locator('#library-list [data-lesson-id="song_at_midnight"]')).toHaveCount(0);

    await page.locator('[data-catalog-hsk="5-6"]').click();
    await expect(page.locator('#library-list [data-lesson-id="song_at_midnight"]')).toBeVisible();
    await expect(page.locator('#library-list [data-lesson-id="housewarming"]')).toHaveCount(0);

    // 6. Empty state & Reset Filters button
    await searchInput.fill('zzzz_nonexistent_film_query');
    await expect(page.locator('#btn-reset-catalog-filters')).toBeVisible();
    await page.locator('#btn-reset-catalog-filters').click();
    await expect(searchInput).toHaveValue('');
    await expect(page.locator('#library-list [data-lesson-id="princess_iron_fan"]')).toBeVisible();
    await expect(page.locator('#library-list [data-lesson-id="housewarming"]')).toBeVisible();

    await checkNoOverflow('after filter interactions');

    // Close modal & verify Zero Video Jump
    await page.locator('#btn-close-library').click();
    await expect(page.locator('#library-modal')).not.toHaveClass(/is-open/);
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Phase 55 catalog search & filters');
  });

  test('v0.7.1: Above-the-Fold Classic Cinema Shelf & 1-Tap Player Movie Switcher (Zero Video Jump)', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    await bootAppCleanly(page);

    const baseline = await measureVideoSurface(page);
    const viewport = page.viewportSize() || { width: isMobile ? 390 : 1440, height: isMobile ? 844 : 900 };

    const isFocusV2 = await page.evaluate(() => document.body.classList.contains('ui-focus-v2'));

    // 1. Top-bar Library trigger (Focus v2 mobile merges active lesson title into topbar)
    const topLibBtn = isMobile ? page.locator('#btn-open-library-mobile') : page.locator('#btn-open-library');
    await expect(topLibBtn).toBeVisible();
    if (isMobile && isFocusV2) {
      await expect(topLibBtn).toContainText('Princess Iron Fan');
      await topLibBtn.click();
    } else {
      await expect(topLibBtn).toContainText('Library');
      // 2. Active film title on player HUD is a 1-tap switcher button that opens Classic Cinema directly
      const switcherBtn = page.locator('#btn-cinema-switch-film');
      await expect(switcherBtn).toBeVisible();
      await expect(switcherBtn).toContainText('Princess Iron Fan');
      await switcherBtn.click();
    }

    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);
    await expect(page.locator('#catalog-filters-drawer')).toBeHidden();
    await expect(page.locator('#classic-cinema-shelf')).toBeVisible();

    // Wait for modal slide-up / scale-in transition to settle before measuring bounding boxes
    await page.waitForTimeout(320);

    // 3. Verify dynamic shelf count (9 Full Films) and at least 2 Classic Film posters peek side-by-side above the fold
    await expect(page.locator('.cinema-shelf-section .cinema-shelf-count')).toContainText('9 Full Films');
    const posterCards = page.locator('#classic-cinema-shelf .cinema-poster-card');
    await expect(posterCards).toHaveCount(9);

    const visibleInInitialViewport = await page.evaluate(
      ({ vw, vh }) => {
        const cards = Array.from(
          document.querySelectorAll<HTMLElement>('#classic-cinema-shelf .cinema-poster-card')
        );
        return cards
          .map((card) => {
            const rect = card.getBoundingClientRect();
            const isAboveFold =
              rect.width > 0 &&
              rect.height > 0 &&
              rect.top >= 0 &&
              rect.top + 80 <= vh &&
              rect.left >= 0 &&
              rect.left + 60 <= vw;
            return {
              id: card.dataset.lessonId || '',
              top: Math.round(rect.top),
              bottom: Math.round(rect.bottom),
              left: Math.round(rect.left),
              right: Math.round(rect.right),
              isAboveFold
            };
          })
          .filter((item) => item.isAboveFold);
      },
      { vw: viewport.width, vh: viewport.height }
    );

    expect(
      visibleInInitialViewport.length,
      `Expected >= 2 Classic Film posters visible above the fold at ${viewport.width}x${viewport.height}, got ${JSON.stringify(visibleInInitialViewport)}`
    ).toBeGreaterThanOrEqual(2);

    // Verify Playing vs Watch cues on poster cards
    await expect(
      page.locator('#classic-cinema-shelf [data-lesson-id="princess_iron_fan"] .cinema-poster-cue')
    ).toContainText('Playing');
    await expect(
      page.locator('#classic-cinema-shelf [data-lesson-id="street_angel"] .cinema-poster-cue')
    ).toContainText('Watch');

    // Verify zero document-level horizontal overflow (horizontal scroll stays inside #classic-cinema-shelf)
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    expect(
      overflow.scrollWidth,
      `Classic Cinema poster shelf must not cause page horizontal overflow (${testInfo.project.name})`
    ).toBeLessThanOrEqual(overflow.innerWidth);

    // 4. Tap a second Classic Film poster (Street Angel) -> switches movie, loads subtitles, <= 1px video shift
    await page.locator('#classic-cinema-shelf [data-lesson-id="street_angel"]').click();
    await expect(page.locator('#library-modal')).not.toHaveClass(/is-open/);
    await expect(page.locator('#cinema-stage-title')).toContainText('Street Angel');
    await expect(page.locator('#transcript-panel .transcript-row').first()).toBeVisible();
    assertZeroVideoJump(baseline, await measureVideoSurface(page), '1-tap switch from Princess Iron Fan to Street Angel');
  });

  test('Phase 58A: YouTube oEmbed Pre-Exam, Study Fit Card & Curated YouTube Filter (Zero Overflow & Zero Video Jump)', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');

    // Intercept YouTube oEmbed deterministically so E2E is hermetic & tests live OK status + title auto-fill
    await page.route('https://www.youtube.com/oembed**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          title: '一周的生活 | Slow Chinese Stories',
          author_name: 'Mandarin Click',
          thumbnail_url: 'https://i.ytimg.com/vi/PcergOJuC1M/hqdefault.jpg'
        })
      });
    });

    await bootAppCleanly(page);
    const baseline = await measureVideoSurface(page);

    const openLibBtn = isMobile ? page.locator('#btn-open-library-mobile') : page.locator('#btn-open-library');
    await openLibBtn.click();
    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);

    // 1. Curated Library -> Filters -> YouTube lists all 4 pre-examined modern Mandarin YouTube lessons
    await page.locator('#btn-toggle-catalog-filters').click();
    await expect(page.locator('#catalog-filters-drawer')).toBeVisible();
    await page.locator('[data-library-filter="youtube"]').click();

    const expectedYoutubeIds = [
      'yt_a_week_in_the_life',
      'yt_marys_daily_life',
      'yt_i_caught_a_cold',
      'yt_mike_in_china'
    ];
    for (const id of expectedYoutubeIds) {
      await expect(page.locator(`#library-list [data-lesson-id="${id}"]`)).toBeVisible();
    }

    // 2. Switch to + Create -> YouTube, paste YouTube URL and verify live Embeddable status + title auto-fill
    await page.locator('[data-library-view="create"]').click();
    await page.locator('[data-create-media-kind="youtube"]').click();

    await page.locator('#custom-lesson-youtube-url').fill('https://www.youtube.com/watch?v=PcergOJuC1M');
    await expect(page.locator('[data-youtube-embed-status="ok"]')).toBeVisible();
    await expect(page.locator('[data-youtube-embed-status="ok"]')).toContainText('Embeddable');
    await expect(page.locator('[data-youtube-embed-status="ok"]')).toContainText('Mandarin Click');
    await expect(page.locator('#custom-lesson-title')).toHaveValue('一周的生活 | Slow Chinese Stories');

    // 3. Paste bilingual Mandarin SRT -> Study Fit Card renders verdict, % Known, HSK band, speech pace, Hanzi purity
    const sampleBilingualSrt = [
      '1',
      '00:00:01,000 --> 00:00:05,000',
      '王小姐二十五岁，住在北京。',
      'Ms. Wang is 25 years old and lives in Beijing.',
      '',
      '2',
      '00:00:05,500 --> 00:00:09,500',
      '她的爸爸和妈妈都是老师。',
      'Her father and mother are both teachers.',
      '',
      '3',
      '00:00:10,000 --> 00:00:14,000',
      '今天天气很舒服，他们一起去公园散步。',
      'The weather is comfortable today, so they go for a walk in the park together.'
    ].join('\n');

    await page.locator('#custom-lesson-text').fill(sampleBilingualSrt);
    const fitCard = page.locator('#study-fit-card');
    await expect(fitCard).toBeVisible();
    await expect(fitCard).toContainText(/% Known/);
    await expect(fitCard).toContainText(/HSK/);
    await expect(fitCard).toContainText(/chars\/min/);
    await expect(fitCard).toContainText(/% Hanzi/);

    // 4. Verify zero horizontal overflow & <= 1px Zero Video Jump
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    expect(
      overflow.scrollWidth,
      `Phase 58A Study Fit Card must not overflow horizontally (${testInfo.project.name})`
    ).toBeLessThanOrEqual(overflow.innerWidth);

    await page.locator('#btn-close-library').click();
    await expect(page.locator('#library-modal')).not.toHaveClass(/is-open/);
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Phase 58A YouTube pre-exam & Study Fit Card');
  });

  test('Phase 58B: Vercel Auto-Captions (/api/youtube-inspect), Study Fit Card, Graceful Fallback & Zero Video Jump', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');

    const autoFetchedSrt = [
      '1',
      '00:00:01,000 --> 00:00:05,000',
      '王小姐二十五岁，住在北京。',
      'Ms. Wang is 25 years old and lives in Beijing.',
      '',
      '2',
      '00:00:05,500 --> 00:00:09,500',
      '她的爸爸和妈妈都是老师。',
      'Her father and mother are both teachers.',
      '',
      '3',
      '00:00:10,000 --> 00:00:14,000',
      '今天天气很舒服，他们一起去公园散步。',
      'The weather is comfortable today, so they go for a walk in the park together.'
    ].join('\n');

    // Hermetic mock YouTube IFrame API so creating & opening the lesson never loads external scripts
    await page.addInitScript(() => {
      class MockYTPlayer {
        private hostEl: HTMLElement | null;
        private currentTime = 0;
        private state = 2;
        constructor(
          host: string | HTMLElement,
          opts: { videoId: string; events?: { onReady?: () => void } }
        ) {
          this.hostEl = typeof host === 'string' ? document.getElementById(host) : host;
          if (this.hostEl) {
            this.hostEl.innerHTML = `<div data-mock-youtube-iframe="${opts.videoId}" style="width:100%;height:100%;">Mock YouTube</div>`;
          }
          setTimeout(() => opts.events?.onReady?.(), 10);
        }
        playVideo() {
          this.state = 1;
        }
        pauseVideo() {
          this.state = 2;
        }
        seekTo(sec: number) {
          this.currentTime = sec;
        }
        getCurrentTime() {
          return this.currentTime;
        }
        getDuration() {
          return 120;
        }
        getPlayerState() {
          return this.state;
        }
        setPlaybackRate() {}
        getPlaybackRate() {
          return 1;
        }
        mute() {}
        unMute() {}
        isMuted() {
          return false;
        }
        setVolume() {}
        getVolume() {
          return 100;
        }
        destroy() {
          if (this.hostEl) this.hostEl.innerHTML = '';
        }
      }
      (window as unknown as Record<string, unknown>).YT = { Player: MockYTPlayer };
    });

    await page.route('https://www.youtube.com/oembed**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          title: '一周的生活 | Slow Chinese Stories',
          author_name: 'Mandarin Click',
          thumbnail_url: 'https://i.ytimg.com/vi/PcergOJuC1M/hqdefault.jpg'
        })
      });
    });

    await page.route('**/api/youtube-inspect**', async (route) => {
      const reqUrl = new URL(route.request().url());
      const vid = reqUrl.searchParams.get('v') || '';
      if (vid === 'NoCapVideo1') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({
            ok: true,
            videoId: vid,
            title: 'Uncaptioned Vlog',
            authorName: 'Test Creator',
            embeddable: true,
            captionSource: 'none',
            hasEnglishTrack: false,
            srt: null,
            availableLanguages: []
          })
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({
          ok: true,
          videoId: vid || 'PcergOJuC1M',
          title: '一周的生活 | Slow Chinese Stories',
          authorName: 'Mandarin Click',
          embeddable: true,
          captionSource: 'manual-zh',
          hasEnglishTrack: true,
          srt: autoFetchedSrt,
          availableLanguages: ['zh-Hans', 'en']
        })
      });
    });

    await bootAppCleanly(page);
    const baseline = await measureVideoSurface(page);

    const openLibBtn = isMobile ? page.locator('#btn-open-library-mobile') : page.locator('#btn-open-library');
    await openLibBtn.click();
    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);
    await page.locator('[data-library-view="create"]').click();
    await page.locator('[data-create-media-kind="youtube"]').click();

    // 1. Video with no Mandarin captions degrades cleanly to manual .srt paste prompt
    await page.locator('#custom-lesson-youtube-url').fill('https://www.youtube.com/watch?v=NoCapVideo1');
    await expect(page.locator('#btn-fetch-youtube-captions')).toBeVisible();
    await expect(page.locator('#youtube-caption-fetch-status')).toContainText(
      'No auto-captions available — paste or drop an .srt below'
    );
    await expect(page.locator('#custom-lesson-text')).toHaveValue('');

    // Clear title so the next video can auto-fill cleanly
    await page.locator('#custom-lesson-title').fill('');

    // 2. Paste captioned Mandarin YouTube URL -> auto-populates transcript, title & Study Fit Card
    await page.locator('#custom-lesson-youtube-url').fill('https://www.youtube.com/watch?v=PcergOJuC1M');
    await expect(page.locator('#youtube-caption-fetch-status')).toContainText(
      'Manual Mandarin captions loaded · Bilingual'
    );
    await expect(page.locator('#custom-lesson-text')).toHaveValue(/王小姐二十五岁，住在北京。/);
    await expect(page.locator('#custom-lesson-title')).toHaveValue('一周的生活 | Slow Chinese Stories');

    const fitCard = page.locator('#study-fit-card');
    await expect(fitCard).toBeVisible();
    await expect(fitCard).toContainText(/% Known/);
    await expect(fitCard).toContainText(/HSK/);
    await expect(fitCard).toContainText(/chars\/min/);
    await expect(fitCard).toContainText(/% Hanzi/);

    // 3. Verify zero horizontal overflow across both mobile (390x844) and desktop (1440x900)
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    expect(
      overflow.scrollWidth,
      `Phase 58B YouTube caption bar & Study Fit Card must not overflow horizontally (${testInfo.project.name})`
    ).toBeLessThanOrEqual(overflow.innerWidth);

    // 4. Create & open lesson -> YouTube stage activates with fetched cues & <= 1px Zero Video Jump
    await page.locator('#btn-create-custom-lesson').click();
    await expect(page.locator('#video-surface')).toHaveClass(/is-youtube-stage/);
    await expect(page.locator('#transcript-panel .subtitle-row')).toHaveCount(3);
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Phase 58B launch auto-captioned YouTube lesson');
  });

  test('Phase 59: Internal YouTube Finder, IndexedDB Caption Cache, Auto-Caption Sync Shortcut & Paste/Promote (Zero Overflow & Zero Video Jump)', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');

    const longAutoSrt = Array.from({ length: 12 }, (_, i) => {
      const startSec = i * 6 + 1;
      const endSec = startSec + 4;
      const fmt = (s: number) =>
        `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')},000`;
      return `${i + 1}\n${fmt(startSec)} --> ${fmt(endSec)}\n今天天气真舒服，我们一起去北京公园散步聊天第${i + 1}段。\nThe weather is nice today, let us walk in the park.`;
    }).join('\n\n');

    // Hermetic mock YouTube IFrame API
    await page.addInitScript(() => {
      class MockYTPlayer {
        private hostEl: HTMLElement | null;
        private currentTime = 0;
        private state = 2;
        constructor(
          host: string | HTMLElement,
          opts: { videoId: string; events?: { onReady?: () => void } }
        ) {
          this.hostEl = typeof host === 'string' ? document.getElementById(host) : host;
          if (this.hostEl) {
            this.hostEl.innerHTML = `<div data-mock-youtube-iframe="${opts.videoId}" style="width:100%;height:100%;">Mock YouTube</div>`;
          }
          setTimeout(() => opts.events?.onReady?.(), 10);
        }
        playVideo() { this.state = 1; }
        pauseVideo() { this.state = 2; }
        seekTo(sec: number) { this.currentTime = sec; }
        getCurrentTime() { return this.currentTime; }
        getDuration() { return 180; }
        getPlayerState() { return this.state; }
        setPlaybackRate() {}
        getPlaybackRate() { return 1; }
        mute() {}
        unMute() {}
        isMuted() { return false; }
        setVolume() {}
        getVolume() { return 100; }
        destroy() { if (this.hostEl) this.hostEl.innerHTML = ''; }
      }
      (window as unknown as Record<string, unknown>).YT = { Player: MockYTPlayer };
    });

    const inspectHitsByVideoId: Record<string, number> = {};
    await page.route('**/api/youtube-inspect**', async (route) => {
      const reqUrl = new URL(route.request().url());
      const vid = reqUrl.searchParams.get('v') || '';
      inspectHitsByVideoId[vid] = (inspectHitsByVideoId[vid] || 0) + 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({
          ok: true,
          videoId: vid,
          title: 'Verified Auto-Caption Mandarin Lesson',
          authorName: 'Mandarin Studio',
          embeddable: true,
          captionSource: 'auto-zh',
          hasEnglishTrack: true,
          srt: longAutoSrt,
          availableLanguages: ['zh-Hans', 'en']
        })
      });
    });

    await page.route('https://www.youtube.com/oembed**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          title: '全新北京胡同散步故事',
          author_name: 'New Mandarin Creator',
          thumbnail_url: 'https://i.ytimg.com/vi/NewUnidx123/hqdefault.jpg'
        })
      });
    });

    await bootAppCleanly(page);
    const baseline = await measureVideoSurface(page);

    const openLibBtn = isMobile ? page.locator('#btn-open-library-mobile') : page.locator('#btn-open-library');
    await openLibBtn.click();
    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);

    // 1. Switch to first-class YouTube Finder tab & verify live verified index (>= 50 videos)
    await page.locator('[data-library-view="youtube"]').click();
    await expect(page.locator('#youtube-finder-search')).toBeVisible();
    await expect(page.locator('.yt-finder-card').first()).toBeVisible();
    await expect(page.locator('#yt-finder-count')).toContainText(/verified videos/);
    const totalCards = await page.locator('.yt-finder-card').count();
    expect(totalCards).toBeGreaterThanOrEqual(50);

    // 2. Exercise filter-within-a-filter (HSK 1-2, Under 10 min, Manual Captions, Topic, Search)
    await page.locator('[data-yt-preset="1-2"]').click();
    const hsk12Cards = await page.locator('.yt-finder-card').count();
    expect(hsk12Cards).toBeGreaterThan(0);
    expect(hsk12Cards).toBeLessThan(totalCards);

    await page.locator('[data-yt-preset="under10"]').click();
    await page.locator('[data-yt-preset="manual_zh"]').click();
    await expect(page.locator('.yt-finder-card').first()).toBeVisible();

    await page.locator('#youtube-finder-search').fill('zzzz_no_such_mandarin_video');
    await expect(page.locator('#btn-yt-finder-reset')).toBeVisible();
    await page.locator('#btn-yt-finder-reset').click();
    await expect(page.locator('.yt-finder-card').first()).toBeVisible();

    // Check zero horizontal page overflow in YouTube Finder
    const finderOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    expect(
      finderOverflow.scrollWidth,
      `Phase 59 YouTube Finder must not overflow horizontally (${testInfo.project.name})`
    ).toBeLessThanOrEqual(finderOverflow.innerWidth);

    // 3. One-tap launch a non-curated verified index video (triggers /api/youtube-inspect once + caches under yt:<id>)
    // Filter to HSK 5-6 so we pick a video outside the 4 local-SRT curated items
    await page.locator('[data-yt-preset="5-6"]').click();
    const targetCard = page.locator('.yt-finder-card').first();
    const targetVideoId = (await targetCard.getAttribute('data-yt-finder-id')) || '';
    expect(targetVideoId).toMatch(/^[A-Za-z0-9_-]{11}$/);

    await targetCard.click();
    await expect(page.locator('#library-modal')).not.toHaveClass(/is-open/);
    await expect(page.locator('#video-surface')).toHaveClass(/is-youtube-stage/);
    await expect(page.locator('#transcript-panel .subtitle-row')).toHaveCount(12);
    expect(inspectHitsByVideoId[targetVideoId]).toBe(1);
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Phase 59 one-tap YouTube Finder launch');

    // 4. Auto-caption sync shortcut appears inside #youtube-stage-overlay, opens Subtitle Sync, and dismisses cleanly
    const syncShortcut = page.locator('#youtube-autosync-shortcut');
    await expect(syncShortcut).toBeVisible();
    await expect(syncShortcut).toContainText('Auto-captions');
    await expect(syncShortcut).toContainText('Adjust sync');

    await page.locator('#btn-youtube-adjust-sync').click();
    await expect(page.locator('#mobile-sheet')).toHaveClass(/is-open/);
    await expect(page.locator('#subtitle-sync-sheet-host')).toBeVisible();
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Phase 59 auto-caption Adjust sync shortcut');

    await page.locator('#btn-close-sheet').click();
    await expect(page.locator('#mobile-sheet')).not.toHaveClass(/is-open/);

    await page.locator('#btn-youtube-dismiss-sync').click();
    await expect(syncShortcut).toBeHidden();

    // 5. Repeat launch of the SAME video uses IndexedDB yt:<videoId> cache (no 2nd /api/youtube-inspect call!)
    await openLibBtn.click();
    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);
    await page.locator('[data-library-view="youtube"]').click();
    await page.locator(`.yt-finder-card[data-yt-finder-id="${targetVideoId}"]`).click();
    await expect(page.locator('#library-modal')).not.toHaveClass(/is-open/);
    expect(inspectHitsByVideoId[targetVideoId]).toBe(1);

    // 6. Paste & Promote seam inside Library -> + Create -> YouTube (signed-out clean state)
    await openLibBtn.click();
    await page.locator('[data-library-view="create"]').click();
    await page.locator('[data-create-media-kind="youtube"]').click();
    await page.locator('#custom-lesson-youtube-url').fill('https://www.youtube.com/watch?v=NewUnidx123');
    await expect(page.locator('[data-youtube-embed-status="ok"]')).toBeVisible();
    await expect(page.locator('#study-fit-card')).toBeVisible();
    await expect(page.locator('#btn-create-custom-lesson')).toContainText('Play & Save to My Library');
    await expect(page.locator('#youtube-promote-bar-host')).toBeVisible();
    await expect(page.locator('#youtube-promote-bar-host')).toContainText(
      'Sign in to suggest for the shared index'
    );
    await expect(page.locator('#btn-suggest-youtube-index')).toBeDisabled();

    await page.locator('#btn-close-library').click();
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Phase 59 Paste & Promote check');
  });

  test('Phase 60 (v1.0.0): Lazy Feature Chunks, Honest Est.->Transcript Upgrade & Repeated Modal Cycles (Zero Video Jump)', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const autoUpgradeSrt = Array.from({ length: 10 }, (_, i) => {
      const startSec = i * 5 + 1;
      const endSec = startSec + 4;
      const fmt = (s: number) =>
        `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')},000`;
      return `${i + 1}\n${fmt(startSec)} --> ${fmt(endSec)}\n今天天气非常好，我和朋友一起去北京公园散步聊天第${i + 1}句。\nGreat weather today for a walk in Beijing.`;
    }).join('\n\n');

    await page.addInitScript(() => {
      class MockYTPlayer {
        private hostEl: HTMLElement | null;
        private currentTime = 0;
        private state = 2;
        constructor(
          host: string | HTMLElement,
          opts: { videoId: string; events?: { onReady?: () => void } }
        ) {
          this.hostEl = typeof host === 'string' ? document.getElementById(host) : host;
          if (this.hostEl) {
            this.hostEl.innerHTML = `<div data-mock-youtube-iframe="${opts.videoId}" style="width:100%;height:100%;">Mock YouTube</div>`;
          }
          setTimeout(() => opts.events?.onReady?.(), 10);
        }
        playVideo() { this.state = 1; }
        pauseVideo() { this.state = 2; }
        seekTo(sec: number) { this.currentTime = sec; }
        getCurrentTime() { return this.currentTime; }
        getDuration() { return 180; }
        getPlayerState() { return this.state; }
        setPlaybackRate() {}
        getPlaybackRate() { return 1; }
        mute() {}
        unMute() {}
        isMuted() { return false; }
        setVolume() {}
        getVolume() { return 100; }
        destroy() { if (this.hostEl) this.hostEl.innerHTML = ''; }
      }
      (window as unknown as Record<string, unknown>).YT = { Player: MockYTPlayer };
    });

    await page.route('**/api/youtube-inspect**', async (route) => {
      const reqUrl = new URL(route.request().url());
      const vid = reqUrl.searchParams.get('v') || '';
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({
          ok: true,
          videoId: vid,
          title: 'Phase 60 Upgrade Test Video',
          authorName: 'Mandarin Studio',
          embeddable: true,
          captionSource: 'auto-zh',
          hasEnglishTrack: true,
          srt: autoUpgradeSrt,
          availableLanguages: ['zh-Hans', 'en']
        })
      });
    });

    await bootAppCleanly(page);
    const baseline = await measureVideoSurface(page);
    const openLibBtn = isMobile ? page.locator('#btn-open-library-mobile') : page.locator('#btn-open-library');

    // 1. Lazy-load YouTube Finder, confirm honest "~XX% Est." badge on metadata_estimated cards,
    //    launch an estimated card, then re-open YouTube Finder to verify it upgraded to "transcript"
    await openLibBtn.click();
    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);
    await page.locator('[data-library-view="youtube"]').click();
    await expect(page.locator('.yt-finder-card').first()).toBeVisible();

    const estCard = page.locator('.yt-finder-card[data-fingerprint-source="metadata_estimated"]').first();
    await expect(estCard).toBeVisible();
    await expect(estCard.locator('.yt-finder-card-meta')).toContainText('Est.');
    const upgradedVideoId = (await estCard.getAttribute('data-yt-finder-id')) || '';
    expect(upgradedVideoId).toMatch(/^[A-Za-z0-9_-]{11}$/);

    await estCard.click();
    await expect(page.locator('#library-modal')).not.toHaveClass(/is-open/);
    await expect(page.locator('#transcript-panel .subtitle-row')).toHaveCount(10);
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Phase 60 lazy YouTube Finder launch');

    // Re-open YouTube Finder -> same card should now be upgraded from metadata_estimated -> transcript
    await openLibBtn.click();
    await page.locator('[data-library-view="youtube"]').click();
    const upgradedCard = page.locator(`.yt-finder-card[data-yt-finder-id="${upgradedVideoId}"]`);
    await expect(upgradedCard).toHaveAttribute('data-fingerprint-source', 'transcript');
    await expect(upgradedCard.locator('.yt-finder-card-meta')).toContainText('% Known');
    await page.locator('#btn-close-library').click();
    await expect(page.locator('#library-modal')).not.toHaveClass(/is-open/);

    // 2. Exercise lazy-loaded Vocab Importer modal twice from Progress tab (verifies idempotent listener binding)
    await selectLearnerTab(page, 'progress', isMobile);
    await page.locator('#btn-open-vocab-importer').click();
    await expect(page.locator('#vocab-import-modal')).toHaveClass(/is-open/);
    await page.locator('#btn-close-vocab-import').click();
    await expect(page.locator('#vocab-import-modal')).not.toHaveClass(/is-open/);
    await page.locator('#btn-open-vocab-importer').click();
    await expect(page.locator('#vocab-import-modal')).toHaveClass(/is-open/);
    await page.locator('#btn-close-vocab-import').click();
    await expect(page.locator('#vocab-import-modal')).not.toHaveClass(/is-open/);
    if (!isMobile) {
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Phase 60 lazy Vocab Importer cycle');
    }

    // 3. Exercise lazy-loaded Handwriting Lookup Pad in Word Study tab (open -> close -> reopen cleanly)
    await selectLearnerTab(page, 'word', isMobile);
    const padToggle = page.locator('#btn-toggle-hanzi-pad');
    await expect(padToggle).toBeVisible();
    await padToggle.click();
    await expect(page.locator('#hanzi-lookup-pad-host')).toBeVisible();
    await padToggle.click();
    await expect(page.locator('#hanzi-lookup-pad-host')).toBeHidden();
    await padToggle.click();
    await expect(page.locator('#hanzi-lookup-pad-host')).toBeVisible();
    if (!isMobile) {
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Phase 60 lazy Hanzi Pad cycle');
    }

    // 4. Mine scene cards in Saved tab then exercise lazy-loaded Anki Export modal twice
    await selectLearnerTab(page, 'saved', isMobile);
    const exportBtn = page.locator('#btn-export-anki');
    await expect(async () => {
      if (!(await exportBtn.isVisible())) {
        await page.locator('#btn-mine-scene-cards').first().click();
      }
      await expect(exportBtn).toBeVisible({ timeout: 1_500 });
    }).toPass({ timeout: 15_000 });
    await exportBtn.click();
    await expect(page.locator('#anki-export-modal')).toHaveClass(/is-open/);
    await page.locator('#btn-close-anki-export').click();
    await expect(page.locator('#anki-export-modal')).not.toHaveClass(/is-open/);
    if (!isMobile) {
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Phase 60 lazy Anki Export cycle');
    }

    expect(pageErrors).toEqual([]);
  });

  test('Phase 61: Reading Studio Reader — Starter Text, Ruby Pinyin for Unknowns, Word Inspector, Live Known Update & FSRS Save (Zero Overflow & Zero Video Jump)', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await bootAppCleanly(page);
    const baseline = await measureVideoSurface(page);

    // 1. Open Reading Studio from top-level Read button (lazy-loaded chunk)
    const openReadBtn = isMobile
      ? page.locator('#btn-open-reading-studio-mobile')
      : page.locator('#btn-open-reading-studio');
    await expect(openReadBtn).toBeVisible();
    await openReadBtn.click();

    await expect(page.locator('#reading-studio-modal')).toHaveClass(/is-open/);
    await expect(page.locator('[data-rs-doc-card="starter_weekend_teahouse"]')).toBeVisible();
    await expect(page.locator('[data-rs-doc-card="starter_hutong_morning"]')).toBeVisible();

    // 2. Open starter text -> verify interactive Hanzi tokens render cleanly with zero horizontal overflow
    await page.locator('[data-rs-open-doc="starter_weekend_teahouse"]').first().click();
    await expect(page.locator('#rs-prose')).toBeVisible();
    const firstToken = page.locator('#rs-prose [data-rs-token]').first();
    await expect(firstToken).toBeVisible();

    // 3. Toggle Display Controls (Aa) -> Ruby Pinyin (Unknown Only) & Warm Sepia theme
    await page.locator('#btn-rs-toggle-display').click();
    await expect(page.locator('#rs-display-controls')).toBeVisible();
    await page.locator('[data-rs-ruby="unknown"]').click();
    await page.locator('#rs-display-controls button[data-rs-theme="daylight"]').click();
    await expect(page.locator('#reading-studio-modal')).toHaveAttribute('data-rs-theme', 'daylight');
    await page.locator('#rs-display-controls button[data-rs-theme="sepia"]').click();
    await expect(page.locator('#reading-studio-modal')).toHaveAttribute('data-rs-theme', 'sepia');
    await expect(page.locator('#rs-prose rt.rs-rt').first()).toBeVisible();

    // Check zero horizontal overflow inside Reading Studio
    const readerOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    expect(
      readerOverflow.scrollWidth,
      `Reading Studio reader must not overflow horizontally (${testInfo.project.name})`
    ).toBeLessThanOrEqual(readerOverflow.innerWidth);

    // 4. Tap an unknown Hanzi token -> Word Inspector opens -> Mark Known -> ruby hides on known word -> Save to FSRS Review
    const unknownToken = page.locator('#rs-prose [data-rs-token].is-unknown').first();
    const tappedWord = (await unknownToken.getAttribute('data-rs-token')) || '';
    expect(tappedWord.length).toBeGreaterThan(0);

    await unknownToken.click();
    await expect(page.locator('#rs-word-inspector')).toBeVisible();
    await expect(page.locator('#rs-word-inspector')).toContainText(tappedWord);

    await page.locator('#rs-word-inspector [data-rs-set-status="3"]').click();
    await expect(
      page.locator(`#rs-prose [data-rs-token="${tappedWord}"]`).first()
    ).toHaveClass(/is-known/);
    await expect(
      page.locator(`#rs-prose [data-rs-token="${tappedWord}"] rt.rs-rt`)
    ).toHaveCount(0);

    await page.locator('#btn-rs-save-fsrs').click();
    await expect(page.locator('#btn-rs-save-fsrs')).toContainText('Saved in FSRS');

    // Mark a second unknown word Known -> live personal % Known strictly increases
    const knownAfterFirstText = (await page.locator('#rs-reader-live-stats').textContent()) || '0% Known';
    const secondUnknown = page.locator('#rs-prose [data-rs-token].is-unknown').first();
    await secondUnknown.click();
    await page.locator('#rs-word-inspector [data-rs-set-status="3"]').click();
    const knownAfterSecondText = (await page.locator('#rs-reader-live-stats').textContent()) || '0% Known';
    expect(parseInt(knownAfterSecondText, 10)).toBeGreaterThan(parseInt(knownAfterFirstText, 10));

    // 5. Close Reading Studio & verify Zero Video Jump (<= 1px) and zero uncaught errors
    await page.locator('#btn-close-reading-studio').click();
    await expect(page.locator('#reading-studio-modal')).not.toHaveClass(/is-open/);
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Phase 61 Reading Studio reader flow');
    expect(pageErrors).toEqual([]);
  });

  test('Phase 61: Universal Reading Importer — Pasted Text, Mocked Web Article, Mocked Photo/Manga OCR Review & Reload Persistence (Zero Overflow & Zero Video Jump)', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // Inject fast deterministic OCR provider via the Phase 61 OcrProvider seam
    await page.addInitScript(() => {
      (window as unknown as Record<string, unknown>).__linguaPlayOcrProvider = {
        name: 'e2e-mock-ocr',
        async runOcr(
          _image: Blob,
          opts: { lang: 'chi_sim' | 'chi_tra'; onProgress?: (pct: number, status: string) => void }
        ) {
          opts.onProgress?.(50, 'Recognizing characters...');
          opts.onProgress?.(100, 'Complete');
          return {
            text: '漫 画 书 店 ： 今 天 新 到 了 一 批 中 文 故 事 书 。\n\n我 们 一 起 去 看 看 吧 ！',
            confidence: 96,
            hanziCount: 24,
            lang: opts.lang || 'chi_sim',
            providerName: 'e2e-mock-ocr'
          };
        }
      };
    });

    // Mock /api/article-extract hermetically
    await page.route('**/api/article-extract**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({
          ok: true,
          title: '西湖慢步笔记',
          sourceUrl: 'https://example.org/west-lake',
          paragraphs: [
            '清晨的西湖水面上飘着一层薄雾，远处的山峰若隐若现。',
            '沿着苏堤慢慢散步，听着鸟鸣，心情变得格外平静。'
          ],
          hanziCount: 44
        })
      });
    });

    await bootAppCleanly(page);
    const baseline = await measureVideoSurface(page);

    const openReadBtn = isMobile
      ? page.locator('#btn-open-reading-studio-mobile')
      : page.locator('#btn-open-reading-studio');
    await openReadBtn.click();
    await expect(page.locator('#reading-studio-modal')).toHaveClass(/is-open/);

    // 1. Import pasted Mandarin text -> live Study Fit preview -> Save & Open in Reader
    await page.locator('#btn-rs-open-import').click();
    await page.locator('#input-rs-title').fill('咖啡馆随笔');
    await page
      .locator('#input-rs-paste-text')
      .fill('今天下午我在街角咖啡馆点了一杯拿铁。窗外下着小雨，非常适合安静地读中文。');
    await expect(page.locator('#rs-import-study-fit')).toBeVisible();
    await expect(page.locator('#rs-import-study-fit')).toContainText('% Known');
    await page.locator('#btn-rs-save-open').click();

    await expect(page.locator('#rs-prose')).toBeVisible();
    await expect(page.locator('#reading-studio-title')).toContainText('咖啡馆随笔');

    // 2. Import mocked Web Article -> Fetch -> Study Fit preview -> Save & Open
    await page.locator('#btn-rs-back-library').click();
    await page.locator('#btn-rs-open-import').click();
    await page.locator('[data-rs-import-tab="article"]').click();
    await page.locator('#input-rs-article-url').fill('https://example.org/west-lake');
    await page.locator('#btn-rs-fetch-article').click();
    await expect(page.locator('#rs-import-study-fit')).toBeVisible();
    await page.locator('#btn-rs-save-open').click();
    await expect(page.locator('#reading-studio-title')).toContainText('西湖慢步笔记');

    // 3. Import Photo / Manga OCR -> upload PNG -> Run OCR -> review text -> Save & Open
    await page.locator('#btn-rs-back-library').click();
    await page.locator('#btn-rs-open-import').click();
    await page.locator('[data-rs-import-tab="ocr"]').click();

    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    await page.locator('#input-rs-ocr-file').setInputFiles({
      name: 'manga-page-1.png',
      mimeType: 'image/png',
      buffer: Buffer.from(tinyPngBase64, 'base64')
    });
    await page.locator('#btn-rs-run-ocr').click();
    await expect(page.locator('#input-rs-ocr-text')).toHaveValue(/漫画书店：今天新到了一批中文故事书。/);
    await expect(page.locator('#rs-import-study-fit')).toBeVisible();
    await page.locator('#btn-rs-save-open').click();
    await expect(page.locator('#rs-prose')).toContainText('漫画书店');

    // Check zero horizontal overflow
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    expect(
      overflow.scrollWidth,
      `Reading Studio importer must not overflow horizontally (${testInfo.project.name})`
    ).toBeLessThanOrEqual(overflow.innerWidth);

    // 4. Reload page & verify imported documents persist in Reading Library
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#transcript-panel .transcript-row', { timeout: 15_000 });
    await openReadBtn.click();
    await expect(page.locator('#reading-studio-modal')).toHaveClass(/is-open/);
    await expect(page.locator('#rs-doc-list')).toContainText('咖啡馆随笔');
    await expect(page.locator('#rs-doc-list')).toContainText('西湖慢步笔记');

    await page.locator('#btn-close-reading-studio').click();
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Phase 61 Universal Importer & Persistence');
    expect(pageErrors).toEqual([]);
  });

  test('Phase 62: Podcast RSS Subscriber, 3-Tier Transcript Launch & Zero Video Jump', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const mockVtt = [
      'WEBVTT',
      '',
      '00:01.000 --> 00:05.000',
      '大家好，欢迎收听今天的慢速中文播客。',
      '',
      '00:05.500 --> 00:10.000',
      '今天我们聊聊在北京咖啡馆点单的常用句子。'
    ].join('\n');

    await page.route('**/api/rss-proxy**', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (reqUrl.searchParams.get('transcriptUrl')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({
            ok: true,
            transcriptUrl: reqUrl.searchParams.get('transcriptUrl'),
            contentType: 'text/vtt',
            content: mockVtt
          })
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({
          ok: true,
          feedUrl: reqUrl.searchParams.get('url') || 'https://anchor.fm/s/b76efc0/podcast/rss',
          title: 'Yoyo Mo Slow Chinese',
          author: 'Yoyo Mo',
          description: 'Slow Mandarin stories with built-in transcripts.',
          language: 'zh',
          episodes: [
            {
              guid: 'pod-ep-transcript-1',
              title: '第一集：在北京喝咖啡',
              audioUrl: 'https://cdn.example.org/ep1.mp3',
              durationSec: 600,
              pubDate: 'Mon, 10 Nov 2025 08:00:00 GMT',
              description: '北京咖啡馆对话练习。',
              transcriptUrl: 'https://cdn.example.org/ep1.vtt',
              transcriptType: 'text/vtt'
            },
            {
              guid: 'pod-ep-notes-2',
              title: '第二集：周末去公园散步',
              audioUrl: 'https://cdn.example.org/ep2.mp3',
              durationSec: 420,
              pubDate: 'Mon, 03 Nov 2025 08:00:00 GMT',
              description:
                '周末天气非常好，我跟朋友一起去公园散步，一边聊天一边喝热茶，感觉非常放松和开心。'
            }
          ]
        })
      });
    });

    await bootAppCleanly(page);
    const baseline = await measureVideoSurface(page);

    const openLibBtn = isMobile
      ? page.locator('#btn-open-library-mobile')
      : page.locator('#btn-open-library');
    await openLibBtn.click();
    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);

    // Switch to Podcasts & Music tab
    await page.locator('[data-library-view="audio"]').click();
    await expect(page.locator('.podcast-directory-grid .podcast-dir-card').first()).toBeVisible({
      timeout: 10_000
    });

    // Open & subscribe to the first directory podcast with transcript tag
    await page.locator('[data-open-podcast-feed][data-auto-subscribe="true"]').first().click();
    await expect(page.locator('.podcast-detail-title')).toContainText('Yoyo Mo Slow Chinese');
    await expect(page.locator('.podcast-episode-row')).toHaveCount(2);
    await expect(page.locator('.podcast-episode-row').first()).toContainText('Transcript Ready');
    await expect(page.locator('.podcast-episode-row').nth(1)).toContainText('Show Notes');

    // Verify zero horizontal overflow inside Library Podcasts Studio
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    expect(
      overflow.scrollWidth,
      `Phase 62 Podcasts Studio must not overflow horizontally (${testInfo.project.name})`
    ).toBeLessThanOrEqual(overflow.innerWidth);

    // Launch Episode 1 into Audio Stage with synced VTT transcript
    await page.locator('[data-study-episode-guid="pod-ep-transcript-1"]').click();
    await expect(page.locator('#library-modal')).not.toHaveClass(/is-open/);
    await expect(page.locator('#video-surface')).toHaveClass(/is-audio-stage/);
    await expect(page.locator('#transcript-panel .transcript-row')).toHaveCount(2);
    await expect(page.locator('#transcript-panel')).toContainText('播客');
    await expect(page.locator('#transcript-panel')).toContainText('咖啡馆');

    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Phase 62 Podcast RSS Episode Launch');
    expect(pageErrors).toEqual([]);
  });

  test('Phase 62: Music-to-Lyrics LRCLIB Lookup, Tap-to-Sync (.lrc), Persistence & Zero Video Jump', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/api/lyrics-lookup**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({
          ok: true,
          candidates: [
            {
              id: 8801,
              trackName: '稻香',
              artistName: '周杰伦',
              albumName: '魔杰座',
              durationSec: 223,
              syncedLyrics:
                '[00:12.40]对这个世界如果你有太多的抱怨\n[00:16.20]跌倒了就不敢继续往前走\n[00:20.50]为什么人要这么的脆弱堕落',
              plainLyrics:
                '对这个世界如果你有太多的抱怨\n跌倒了就不敢继续往前走\n为什么人要这么的脆弱堕落',
              hasSynced: true,
              hanziCount: 37,
              isMandarin: true
            },
            {
              id: 8802,
              trackName: '稻香 (Plain)',
              artistName: '周杰伦',
              albumName: '魔杰座',
              durationSec: 223,
              syncedLyrics: null,
              plainLyrics:
                '[Verse 1]\n对这个世界如果你有太多的抱怨\n跌倒了就不敢继续往前走\n为什么人要这么的脆弱堕落',
              hasSynced: false,
              hanziCount: 37,
              isMandarin: true
            }
          ]
        })
      });
    });

    await bootAppCleanly(page);
    const baseline = await measureVideoSurface(page);

    const openLibBtn = isMobile
      ? page.locator('#btn-open-library-mobile')
      : page.locator('#btn-open-library');
    await openLibBtn.click();
    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);

    // Switch to Podcasts & Music -> Music & Lyrics mode
    await page.locator('[data-library-view="audio"]').click();
    await page.locator('[data-audio-studio-mode="music"]').click();
    await expect(page.locator('#music-track-input')).toBeVisible();

    // Search LRCLIB mock
    await page.locator('#music-track-input').fill('稻香');
    await page.locator('#music-artist-input').fill('周杰伦');
    await page.locator('#btn-music-search-lyrics').click();

    await expect(page.locator('.music-candidate-row')).toHaveCount(2);
    await expect(page.locator('.music-candidate-row').first()).toContainText('Synced .lrc');
    await expect(page.locator('[data-music-study-fit="true"]')).toContainText('% known');
    await expect(page.locator('[data-music-study-fit="true"]')).toContainText('HSK');

    // Select plain candidate -> open Tap-to-Sync Studio
    await page.locator('[data-select-lyrics-idx="1"]').click();
    await page.locator('#btn-music-open-tap-sync').click();
    await expect(page.locator('#lyric-sync-modal')).toHaveClass(/is-open/);
    await expect(page.locator('.lyric-sync-row')).toHaveCount(3);

    // Stamp line 1, stamp line 2, undo line 2, re-stamp line 2 & line 3
    await page.locator('#btn-lyric-stamp').click();
    await page.locator('#btn-lyric-stamp').click();
    await expect(page.locator('#lyric-sync-progress')).toContainText('2 / 3');
    await page.locator('#btn-lyric-undo').click();
    await expect(page.locator('#lyric-sync-progress')).toContainText('1 / 3');
    await page.locator('#btn-lyric-stamp').click();
    await page.locator('#btn-lyric-stamp').click();
    await expect(page.locator('#lyric-sync-progress')).toContainText('3 / 3');

    // Verify zero horizontal overflow in Tap-to-Sync modal
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    expect(
      overflow.scrollWidth,
      `Phase 62 Tap-to-Sync modal must not overflow horizontally (${testInfo.project.name})`
    ).toBeLessThanOrEqual(overflow.innerWidth);

    // Save & Launch into player -> verify synced lines & persistence in My Lessons
    await page.locator('#btn-lyric-save-launch').click();
    await expect(page.locator('#lyric-sync-modal')).not.toHaveClass(/is-open/);
    await expect(page.locator('#video-surface')).toHaveClass(/is-audio-stage/);
    await expect(page.locator('#transcript-panel .transcript-row')).toHaveCount(3);
    await expect(page.locator('#transcript-panel')).toContainText('世界');
    await expect(page.locator('#transcript-panel')).toContainText('抱怨');

    // Open My Lessons to verify song persisted cleanly
    await openLibBtn.click();
    await page.locator('[data-library-view="custom"]').click();
    await expect(page.locator('#library-list')).toContainText('稻香');
    await page.locator('#btn-close-library').click();

    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Phase 62 Music LRCLIB & Tap-to-Sync Launch');
    expect(pageErrors).toEqual([]);
  });

  test('Phase 63: AI Content Studio i+1 Story Generation, 4/4 Quality Gate, Reading Studio Handoff & Zero Video Jump', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/api/content-generate**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ ok: true, available: false, reason: 'no_api_key' })
      });
    });

    await bootAppCleanly(page);
    const baseline = await measureVideoSurface(page);

    const openLibBtn = isMobile
      ? page.locator('#btn-open-library-mobile')
      : page.locator('#btn-open-library');
    await openLibBtn.click();
    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);

    // Switch to lazy-loaded AI Studio tab
    const aiStudioTab = page.locator('[data-library-view="ai-studio"]');
    await aiStudioTab.scrollIntoViewIfNeeded();
    await aiStudioTab.click();
    await expect(page.locator('#btn-cs-generate')).toBeVisible();

    // Add a custom target word and select Café setting
    await page.locator('#input-cs-custom-word').fill('旅行');
    await page.locator('#btn-cs-add-word').click();
    await expect(page.locator('#cs-target-words-list')).toContainText('旅行');
    await page.locator('[data-cs-setting="cafe"]').click();

    // Generate & run 4 automated quality checks
    await page.locator('#btn-cs-generate').click();
    await expect(page.locator('#cs-result-card')).toBeVisible();
    await expect(page.locator('#cs-scorecard-badge')).toContainText('4/4 Checks Passed');
    await expect(page.locator('#cs-quality-scorecard')).toContainText('Offline Composer');
    await expect(page.locator('#cs-lines-list .cs-target-hit').first()).toBeVisible();
    await expect(page.locator('#cs-lines-list')).toContainText('旅行');

    // Verify zero horizontal overflow in AI Studio
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    expect(
      overflow.scrollWidth,
      `Phase 63 AI Studio must not overflow horizontally (${testInfo.project.name})`
    ).toBeLessThanOrEqual(overflow.innerWidth);

    // 1-Tap handoff into Reading Studio opens directly into the Interactive Reader for the generated story
    await page.locator('#btn-cs-open-reading').click();
    await expect(page.locator('#reading-studio-modal')).toHaveClass(/is-open/);
    await expect(page.locator('#rs-prose')).toBeVisible();
    await expect(page.locator('#rs-prose')).toContainText('旅行');

    // Close Reading Studio & verify Zero Video Jump
    await page.locator('#btn-close-reading-studio').click();
    await expect(page.locator('#reading-studio-modal')).not.toHaveClass(/is-open/);
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Phase 63 AI Story & Reading Studio Handoff');
    expect(pageErrors).toEqual([]);
  });

  test('Phase 63: AI Content Studio Vocab Song (.lrc), Audio Library Save & Zero Video Jump', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/api/content-generate**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ ok: true, available: false, reason: 'no_api_key' })
      });
    });

    await bootAppCleanly(page);
    const baseline = await measureVideoSurface(page);

    const openLibBtn = isMobile
      ? page.locator('#btn-open-library-mobile')
      : page.locator('#btn-open-library');
    await openLibBtn.click();
    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);

    const aiStudioTab = page.locator('[data-library-view="ai-studio"]');
    await aiStudioTab.scrollIntoViewIfNeeded();
    await aiStudioTab.click();
    await expect(page.locator('#btn-cs-generate')).toBeVisible();

    // Switch format to Vocab Song and generate
    await page.locator('[data-cs-format="song"]').click();
    await page.locator('#btn-cs-generate').click();

    await expect(page.locator('#cs-result-card')).toBeVisible();
    await expect(page.locator('#cs-scorecard-badge')).toContainText('4/4 Checks Passed');
    await expect(page.locator('#cs-lrc-preview')).toBeVisible();
    await expect(page.locator('#cs-lrc-preview')).toContainText('[00:00.00]');
    await expect(page.locator('#btn-cs-play-song')).toBeVisible();

    // Save to Audio Library -> launches directly into Audio Stage with synced lyrics
    await page.locator('#btn-cs-save-audio').click();
    await expect(page.locator('#library-modal')).not.toHaveClass(/is-open/);
    await expect(page.locator('#video-surface')).toHaveClass(/is-audio-stage/);
    const rowCount = await page.locator('#transcript-panel .transcript-row').count();
    expect(rowCount).toBeGreaterThanOrEqual(6);

    // Verify song persisted cleanly in My Lessons
    await openLibBtn.click();
    await page.locator('[data-library-view="custom"]').click();
    await expect(page.locator('#library-list')).toContainText('Vocab Song');
    await page.locator('#btn-close-library').click();

    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Phase 63 Vocab Song Save & Audio Stage Launch');
    expect(pageErrors).toEqual([]);
  });

  test('Phase 64: Companion Extension #lp-import= Bridge, Toast, Hash Cleanup, Settings Card & Zero Video Jump', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await bootAppCleanly(page);
    const baseline = await measureVideoSurface(page);

    // Build a UTF-8 Base64URL #lp-import= payload simulating Netflix Companion sync (including an XSS attempt)
    const encodedPayload = Buffer.from(
      JSON.stringify({
        v: 1,
        source: 'linguaplay-companion',
        cards: [
          {
            token: '<b>决定</b>',
            pinyin: 'jué dìng',
            meaning: '<script>alert(1)</script>to decide; decision',
            sentence: '我们决定明天去旅行。',
            platformName: 'Netflix',
            pageTitle: 'Three-Body · Ep 1',
            timestampSec: 120
          },
          {
            token: '旅行',
            pinyin: 'lǚ xíng',
            meaning: 'to travel; journey',
            sentence: '我喜欢和朋友一起旅行。',
            platformName: 'Netflix',
            pageTitle: 'Three-Body · Ep 1',
            timestampSec: 135
          }
        ]
      }),
      'utf8'
    )
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');

    // Trigger hashchange handoff cleanly on the active PWA session
    await page.evaluate((h) => {
      window.location.hash = h;
    }, `#lp-import=${encodedPayload}`);

    // 1. Calm toast confirms Netflix import and URL hash is cleared via history.replaceState
    const toast = page.locator('#extension-import-toast');
    await expect(toast).toHaveClass(/is-visible/, { timeout: 10_000 });
    await expect(toast).toContainText('Imported 2 cards from Netflix into your FSRS deck');

    const clearedHash = await page.evaluate(() => window.location.hash);
    expect(clearedHash).toBe('');

    // 2. Verify sanitized cards persisted in mediaCardStore (zero HTML/script tags)
    const storedCards = await page.evaluate(() => {
      const raw = localStorage.getItem('linguaplay_media_cards_v2') || '[]';
      return JSON.parse(raw) as Array<{ token: string; meaning: string; lessonTitle: string }>;
    });
    const jueding = storedCards.find((c) => c.token === '决定');
    const lvxing = storedCards.find((c) => c.token === '旅行');
    expect(jueding).toBeTruthy();
    expect(jueding!.meaning).toBe('to decide; decision');
    expect(jueding!.meaning).not.toContain('<script>');
    expect(jueding!.lessonTitle).toContain('Netflix');
    expect(lvxing).toBeTruthy();

    // 3. Verify Streaming Extension info card in Studio Settings -> Media & App with zero horizontal overflow
    const sheetBtn = page.locator('#btn-open-sheet');
    await sheetBtn.click();
    await expect(page.locator('#mobile-sheet')).toHaveClass(/is-open/);
    await page.locator('[data-settings-tab="media"]').click();
    await expect(page.locator('#streaming-extension-info-card')).toBeVisible();
    await expect(page.locator('#streaming-extension-info-card')).toContainText('dist-extension/');

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    expect(
      overflow.scrollWidth,
      `Phase 64 Settings & Extension toast must not overflow horizontally (${testInfo.project.name} · isMobile=${isMobile})`
    ).toBeLessThanOrEqual(overflow.innerWidth);

    await page.locator('#btn-close-sheet').click();
    await expect(page.locator('#mobile-sheet')).not.toHaveClass(/is-open/);

    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Phase 64 Companion Extension Bridge & Settings Card');
    expect(pageErrors).toEqual([]);
  });

  test('Branch ui-focus-v2: Active Subtitle Dock Typography, Zero Video Collision, Lower-Third Word Sheet & Layout Toggle (Zero Video Jump)', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await bootAppCleanly(page);
    const baseline = await measureVideoSurface(page);

    // 1. Focus v2 is active by default with Confirmed Defaults (chips + unknown-only pinyin + English on)
    const bodyClasses = await page.evaluate(() => Array.from(document.body.classList));
    expect(bodyClasses).toContain('ui-focus-v2');
    expect(bodyClasses).toContain('focus-dock-active');
    expect(bodyClasses).toContain('focus-style-chips');
    expect(bodyClasses).toContain('focus-pinyin-unknown');

    // Wait for full 120k dictionary hydration so tone-marked Pinyin renders in Active Subtitle Dock
    await page.waitForSelector('#transcript-panel .pinyin-line', { timeout: 15_000 });

    // Trigger a live subtitle cue by clicking the first transcript row replay / row area
    await page.locator('#transcript-panel .transcript-row .replay-btn').first().click();
    await page.waitForSelector('#active-subtitle-dock-slot #subtitle-display .pinyin', { timeout: 10_000 });
    await page.waitForTimeout(80);

    // 2. Active Subtitle Dock sits strictly below #video-surface (zero YouTube/video collision)
    const dockMetrics = await page.evaluate(() => {
      const videoRect = document.getElementById('video-surface')!.getBoundingClientRect();
      const dockRect = document.getElementById('active-subtitle-dock')!.getBoundingClientRect();
      const chineseEl = document.querySelector<HTMLElement>(
        '#active-subtitle-dock-slot .subtitle-row.overlay-active .chinese-line'
      );
      const pinyinEl = document.querySelector<HTMLElement>(
        '#active-subtitle-dock-slot .subtitle-row.overlay-active .pinyin'
      );
      const englishEl = document.querySelector<HTMLElement>('#active-subtitle-dock-slot #subtitle-translation');
      const tokenBox = document.querySelector<HTMLElement>(
        '#active-subtitle-dock-slot .subtitle-row.overlay-active .token-container'
      );

      return {
        videoBottom: videoRect.bottom,
        dockTop: dockRect.top,
        dockBottom: dockRect.bottom,
        hanziFontSize: chineseEl ? parseFloat(getComputedStyle(chineseEl).fontSize) : 0,
        pinyinFontSize: pinyinEl ? parseFloat(getComputedStyle(pinyinEl).fontSize) : 0,
        pinyinTone: pinyinEl?.dataset.tone || '',
        englishVisible: englishEl ? getComputedStyle(englishEl).display !== 'none' : false,
        englishFontSize: englishEl ? parseFloat(getComputedStyle(englishEl).fontSize) : 0,
        chipHeight: tokenBox ? tokenBox.getBoundingClientRect().height : 0
      };
    });

    expect(dockMetrics.dockTop).toBeGreaterThanOrEqual(dockMetrics.videoBottom - 1);
    // Default Script Balance preset is Speaking / Pinyin+ (50/50): ~18.5px Hanzi, ~16px Pinyin
    expect(dockMetrics.hanziFontSize).toBeGreaterThanOrEqual(17.5);
    expect(dockMetrics.hanziFontSize).toBeLessThanOrEqual(20.5);
    expect(dockMetrics.pinyinFontSize).toBeGreaterThanOrEqual(15);
    expect(dockMetrics.pinyinFontSize).toBeLessThanOrEqual(17.5);
    expect(['1', '2', '3', '4', '5']).toContain(dockMetrics.pinyinTone);
    expect(dockMetrics.englishVisible).toBe(true);
    expect(dockMetrics.englishFontSize).toBeGreaterThanOrEqual(13);
    expect(dockMetrics.chipHeight).toBeGreaterThanOrEqual(37);

    // 3. Tapping a word in the Active Subtitle Dock opens Lower-Third Word Sheet strictly below dock on mobile
    await page.locator('#active-subtitle-dock-slot .token').first().click();
    await page.waitForTimeout(160);
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'tap word in Active Subtitle Dock');

    if (isMobile) {
      const sheet = page.locator('#mobile-word-sheet');
      await expect(sheet).toHaveClass(/is-open/);
      const sheetGeom = await page.evaluate(() => {
        const dockRect = document.getElementById('active-subtitle-dock')!.getBoundingClientRect();
        const videoRect = document.getElementById('video-surface')!.getBoundingClientRect();
        const sheetRect = document.getElementById('mobile-word-sheet')!.getBoundingClientRect();
        return {
          videoBottom: videoRect.bottom,
          dockBottom: dockRect.bottom,
          sheetTop: sheetRect.top
        };
      });
      expect(sheetGeom.sheetTop).toBeGreaterThanOrEqual(sheetGeom.videoBottom - 1);
      expect(sheetGeom.sheetTop).toBeGreaterThanOrEqual(sheetGeom.dockBottom - 1);

      // Dismiss cleanly via close button
      await page.locator('#mobile-word-sheet [data-quick-dismiss]').click();
      await expect(sheet).not.toHaveClass(/is-open/);
      assertZeroVideoJump(baseline, await measureVideoSurface(page), 'dismiss lower-third Word Sheet');
    }

    // 4. Unified Options (...) Sheet controls + Live Layout: Focus v2 <-> Classic Zero Video Jump
    await page.locator('#btn-open-sheet').click();
    await expect(page.locator('#mobile-sheet')).toHaveClass(/is-open/);
    await page.locator('[data-settings-tab="display"]').click();

    await page.locator('[data-focus-sub-style="clean"]').click();
    await expect(page.locator('body')).toHaveClass(/focus-style-clean/);
    await page.locator('[data-focus-sub-style="chips"]').click();
    await expect(page.locator('body')).toHaveClass(/focus-style-chips/);

    await page.locator('[data-focus-pinyin="all"]').click();
    await expect(page.locator('body')).toHaveClass(/focus-pinyin-all/);
    await page.locator('[data-focus-pinyin="off"]').click();
    await expect(page.locator('body')).toHaveClass(/focus-pinyin-off/);
    await page.locator('[data-focus-pinyin="unknown"]').click();
    await expect(page.locator('body')).toHaveClass(/focus-pinyin-unknown/);

    await page.locator('[data-focus-english="off"]').click();
    await expect(page.locator('body')).toHaveClass(/focus-english-off/);
    await page.locator('[data-focus-english="on"]').click();
    await expect(page.locator('body')).not.toHaveClass(/focus-english-off/);

    await page.locator('#toggle-focus-karaoke').check({ force: true });
    await expect(page.locator('body')).toHaveClass(/focus-karaoke/);
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'toggle 2-Line Karaoke Focus');
    await page.locator('#toggle-focus-karaoke').uncheck({ force: true });

    await page.locator('#toggle-focus-zen').check({ force: true });
    await expect(page.locator('body')).toHaveClass(/focus-zen/);
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'toggle Zen Mode');
    await page.locator('#toggle-focus-zen').uncheck({ force: true });

    // Switch live to Classic -> assert <= 1px Zero Video Jump -> switch back to Focus v2
    await page.locator('[data-focus-layout="classic"]').click();
    await page.waitForTimeout(100);
    await expect(page.locator('body')).not.toHaveClass(/ui-focus-v2/);
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'switch Focus v2 -> Classic');

    await page.locator('[data-focus-layout="focus-v2"]').click();
    await page.waitForTimeout(100);
    await expect(page.locator('body')).toHaveClass(/ui-focus-v2/);
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'switch Classic -> Focus v2');

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);

    await page.locator('#btn-close-sheet').click();
    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'close Options sheet');
    expect(pageErrors).toEqual([]);
  });

  test('Branch ui-focus-v2: Zero iOS Transcript Row Overlap Before & After Scroll in Focus v2 and Classic', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await bootAppCleanly(page);
    const baseline = await measureVideoSurface(page);

    const assertNoTranscriptRowOverlap = async (label: string) => {
      const check = await page.evaluate(() => {
        const rows = Array.from(document.querySelectorAll<HTMLElement>('#transcript-panel .transcript-row'));
        const rects = rows
          .map((row) => ({
            id: row.dataset.id || '',
            top: row.getBoundingClientRect().top,
            bottom: row.getBoundingClientRect().bottom,
            height: row.getBoundingClientRect().height
          }))
          .filter((r) => r.height > 0)
          .sort((a, b) => a.top - b.top);

        const overlaps: Array<{ prevId: string; nextId: string; overlapPx: number }> = [];
        for (let i = 0; i < rects.length - 1; i++) {
          const overlapPx = rects[i].bottom - rects[i + 1].top;
          if (overlapPx > 1) {
            overlaps.push({
              prevId: rects[i].id,
              nextId: rects[i + 1].id,
              overlapPx: Number(overlapPx.toFixed(2))
            });
          }
        }
        return { count: rects.length, overlaps };
      });
      expect(check.count, `${label}: expected visible transcript rows`).toBeGreaterThan(2);
      expect(check.overlaps, `${label}: transcript rows overlapped`).toEqual([]);
    };

    // 1. Verify Focus v2 before and after programmatic scroll across multiple offsets
    await assertNoTranscriptRowOverlap('Focus v2 initial');
    for (const scrollY of [280, 760, 1420, 0]) {
      await page.evaluate((y) => {
        const panel = document.getElementById('transcript-panel');
        if (panel) panel.scrollTop = y;
      }, scrollY);
      await page.waitForTimeout(140);
      await assertNoTranscriptRowOverlap(`Focus v2 scrollTop=${scrollY}`);
    }

    // 2. Switch to Classic and verify Zero Video Jump + Zero Row Overlap before & after scroll
    await page.locator('#btn-open-sheet').click();
    await page.locator('[data-settings-tab="display"]').click();
    await page.locator('[data-focus-layout="classic"]').click();
    await page.locator('#btn-close-sheet').click();
    await page.waitForTimeout(180);

    assertZeroVideoJump(baseline, await measureVideoSurface(page), 'Classic transcript overlap check');
    await assertNoTranscriptRowOverlap('Classic initial');
    for (const scrollY of [320, 880, 0]) {
      await page.evaluate((y) => {
        const panel = document.getElementById('transcript-panel');
        if (panel) panel.scrollTop = y;
      }, scrollY);
      await page.waitForTimeout(140);
      await assertNoTranscriptRowOverlap(`Classic scrollTop=${scrollY}`);
    }

    expect(pageErrors).toEqual([]);
  });

  test('ui-focus-v2.1: Locked 118px Dock, Zero-Transport-Jump Across 0/Short/Long Cues, Dimmed Gap Hold & 3-State View Lock', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await bootAppCleanly(page);
    await page.waitForSelector('#transcript-panel .pinyin-line', { timeout: 15_000 });

    const videoBaseline = await measureVideoSurface(page);
    const measureTransportTop = async () =>
      page.evaluate(() => document.getElementById('immersion-bar')!.getBoundingClientRect().top);
    const measureDockHeight = async () =>
      page.evaluate(() => document.getElementById('active-subtitle-dock')!.getBoundingClientRect().height);

    // 1. Empty initial state (0 lines before first cue)
    const transportTopEmpty = await measureTransportTop();
    const dockHeightEmpty = await measureDockHeight();
    if (isMobile) {
      expect(Math.abs(dockHeightEmpty - 132)).toBeLessThanOrEqual(1);
    } else {
      expect(Math.abs(dockHeightEmpty - 115)).toBeLessThanOrEqual(1);
    }

    // 2. Short cue (~6 chars: "片名：铁扇公主")
    await page.locator('#transcript-panel .transcript-row .replay-btn').first().click();
    await page.waitForSelector('#active-subtitle-dock-slot #subtitle-display .token', { timeout: 10_000 });
    await page.waitForTimeout(80);

    const transportTopShort = await measureTransportTop();
    expect(Math.abs(transportTopShort - transportTopEmpty)).toBeLessThanOrEqual(1);
    assertZeroVideoJump(videoBaseline, await measureVideoSurface(page), 'short cue');

    // 3. Long cue (20+ chars wrapping across multiple rows inside locked dock)
    // Pick the longest visible cue or scroll to find one >= 18 chars and activate it
    const longCueActivated = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll<HTMLElement>('#transcript-panel .transcript-row'));
      let bestRow: HTMLElement | null = null;
      let bestLen = 0;
      for (const row of rows) {
        const text = (row.querySelector('.chinese-line')?.textContent || '').replace(/\s+/g, '');
        if (text.length > bestLen) {
          bestLen = text.length;
          bestRow = row;
        }
      }
      if (!bestRow) return { length: 0, text: '' };
      const replay = bestRow.querySelector<HTMLButtonElement>('.replay-btn');
      replay?.click();
      return { length: bestLen, text: (bestRow.querySelector('.chinese-line')?.textContent || '').trim() };
    });
    expect(longCueActivated.length).toBeGreaterThanOrEqual(12);
    await page.waitForTimeout(100);

    // Also stress-test a synthetic 30-char 3-line subtitle inside #active-subtitle-dock-slot to guarantee zero bounce
    await page.evaluate(() => {
      const line = document.querySelector<HTMLElement>(
        '#active-subtitle-dock-slot .subtitle-row.overlay-active .chinese-line'
      );
      if (line) {
        const extra = document.createElement('span');
        extra.className = 'token-container';
        extra.innerHTML =
          '<span class="pinyin" data-tone="1">zhè shì yí gè fēi cháng cháng de cè shì jù</span><span class="sub-token token">这是一个非常长的三行测试句子用来验证锁定高度绝不跳动</span>';
        line.appendChild(extra);
      }
      document.getElementById('active-subtitle-dock')?.classList.add('is-long-cue');
    });
    await page.waitForTimeout(60);

    const transportTopLong = await measureTransportTop();
    const dockHeightLong = await measureDockHeight();
    expect(Math.abs(transportTopLong - transportTopEmpty)).toBeLessThanOrEqual(1);
    expect(Math.abs(transportTopLong - transportTopShort)).toBeLessThanOrEqual(1);
    if (isMobile) {
      expect(Math.abs(dockHeightLong - 132)).toBeLessThanOrEqual(1);
    } else {
      expect(Math.abs(dockHeightLong - 115)).toBeLessThanOrEqual(1);
    }
    assertZeroVideoJump(videoBaseline, await measureVideoSurface(page), 'long 3-line cue');

    // 4. Silence gap between cues holds last cue softly dimmed (ZERO empty-state flicker + ZERO transport jump)
    // Cue 1 ends around 00:05 and Cue 2 starts around 02:03 -> t = 45s is guaranteed silence gap!
    await page.evaluate(() => {
      const video = document.querySelector<HTMLVideoElement>('video');
      if (video) {
        Object.defineProperty(video, 'currentTime', {
          value: 45,
          configurable: true,
          writable: true
        });
        video.dispatchEvent(new Event('timeupdate'));
      }
    });
    await page.waitForTimeout(320);

    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const slot = document.getElementById('active-subtitle-dock-slot');
            return slot ? parseFloat(getComputedStyle(slot).opacity) : 1;
          }),
        { timeout: 3_000 }
      )
      .toBeLessThanOrEqual(0.55);

    const gapState = await page.evaluate(() => {
      const dock = document.getElementById('active-subtitle-dock')!;
      const emptyEl = document.getElementById('subtitle-dock-empty')!;
      const slot = document.getElementById('active-subtitle-dock-slot')!;
      return {
        holdingGap: dock.classList.contains('is-holding-gap'),
        emptyHidden: emptyEl.classList.contains('hidden'),
        slotOpacity: parseFloat(getComputedStyle(slot).opacity),
        hasTokens: slot.querySelectorAll('.token').length > 0,
        transportTop: document.getElementById('immersion-bar')!.getBoundingClientRect().top
      };
    });
    expect(gapState.holdingGap).toBe(true);
    expect(gapState.emptyHidden).toBe(true);
    expect(gapState.hasTokens).toBe(true);
    expect(gapState.slotOpacity).toBeLessThanOrEqual(0.55);
    expect(Math.abs(gapState.transportTop - transportTopEmpty)).toBeLessThanOrEqual(1);

    // 5. Cycle 3-State View Lock via 1-tap Transport Row button: Split -> Focus -> Lines -> Split
    const viewLockBtn = page.locator('#btn-view-lock-cycle');
    await expect(viewLockBtn).toBeVisible();
    await expect(viewLockBtn).toContainText('Split');
    await expect(page.locator('body')).toHaveClass(/focus-view-split/);

    // Split -> Focus (Dock Lock: hides mobile transcript, expands calm 24px Karaoke dock, Zero Video Jump)
    await viewLockBtn.click();
    await page.waitForTimeout(100);
    await expect(page.locator('body')).toHaveClass(/focus-view-focus/);
    await expect(viewLockBtn).toContainText('Focus');
    await expect(page.locator('#active-subtitle-dock')).toBeVisible();
    if (isMobile) {
      await expect(page.locator('#study-workspace')).toBeHidden();
    }
    const focusHanziSize = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>(
        '#active-subtitle-dock-slot .subtitle-row.overlay-active .chinese-line'
      );
      return el ? parseFloat(getComputedStyle(el).fontSize) : 0;
    });
    expect(focusHanziSize).toBeGreaterThanOrEqual(20);
    assertZeroVideoJump(videoBaseline, await measureVideoSurface(page), 'View Lock -> Focus');

    // Focus -> Lines (Transcript Lock: hides dock, maximizes scrollable transcript, Zero Video Jump)
    await viewLockBtn.click();
    await page.waitForTimeout(100);
    await expect(page.locator('body')).toHaveClass(/focus-view-lines/);
    await expect(viewLockBtn).toContainText('Lines');
    await expect(page.locator('#active-subtitle-dock')).toBeHidden();
    await expect(page.locator('#study-workspace')).toBeVisible();
    assertZeroVideoJump(videoBaseline, await measureVideoSurface(page), 'View Lock -> Lines');

    // Lines -> Split (Restores locked dock and exact Transport Row position <= 1px, Zero Video Jump)
    await viewLockBtn.click();
    await page.waitForTimeout(100);
    await expect(page.locator('body')).toHaveClass(/focus-view-split/);
    await expect(viewLockBtn).toContainText('Split');
    await expect(page.locator('#active-subtitle-dock')).toBeVisible();
    await expect(page.locator('#study-workspace')).toBeVisible();
    const transportTopRestored = await measureTransportTop();
    expect(Math.abs(transportTopRestored - transportTopEmpty)).toBeLessThanOrEqual(1);
    assertZeroVideoJump(videoBaseline, await measureVideoSurface(page), 'View Lock -> Split restored');

    // Verify zero horizontal overflow across the 6-button Transport Row at 390px & 1440px
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
    expect(pageErrors).toEqual([]);
  });

  test('ui-focus-v2.2: Dismissed Word Card Never Ghost-Reopens on Cue Change & 2-Row English Fits Cleanly in 132px Dock', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await bootAppCleanly(page);
    await page.waitForSelector('#transcript-panel .pinyin-line', { timeout: 15_000 });

    const videoBaseline = await measureVideoSurface(page);
    const transportBaseline = await page.evaluate(
      () => document.getElementById('immersion-bar')!.getBoundingClientRect().top
    );

    // 1. Activate cue 1 -> tap a word token to open Word Card bottom sheet
    await page.locator('#transcript-panel .transcript-row .replay-btn').first().click();
    await page.waitForSelector('#active-subtitle-dock-slot #subtitle-display .token', { timeout: 10_000 });

    const firstDockToken = page.locator('#active-subtitle-dock-slot .token').first();
    await firstDockToken.click();
    await page.waitForTimeout(140);

    const sheet = page.locator('#mobile-word-sheet');
    if (isMobile) {
      await expect(sheet).toHaveClass(/is-open/);
      await expect(sheet).toHaveAttribute('aria-hidden', 'false');

      // 2. Click × to dismiss Word Card
      await page.locator('#mobile-word-sheet [data-quick-dismiss]').click();
      await expect(sheet).not.toHaveClass(/is-open/);
      await expect(sheet).toHaveAttribute('aria-hidden', 'true');
    }

    // 3. Advance / activate the next 2 subtitle cues -> assert Word Card stays CLOSED on every transition
    await page.locator('#btn-next-line').click();
    await page.waitForTimeout(180);
    await expect(sheet).not.toHaveClass(/is-open/);
    await expect(sheet).toHaveAttribute('aria-hidden', 'true');

    // Verify 2-row wrapped Chinese cue + English fits inside locked 132px mobile dock without bottom clipping
    if (isMobile) {
      const dockClipCheck = await page.evaluate(() => {
        const dock = document.getElementById('active-subtitle-dock')!;
        const en = document.querySelector<HTMLElement>('#active-subtitle-dock-slot #subtitle-translation');
        const dockRect = dock.getBoundingClientRect();
        const enRect = en ? en.getBoundingClientRect() : null;
        return {
          dockHeight: dockRect.height,
          dockBottom: dockRect.bottom,
          enBottom: enRect ? enRect.bottom : 0,
          transportTop: document.getElementById('immersion-bar')!.getBoundingClientRect().top
        };
      });
      expect(Math.abs(dockClipCheck.dockHeight - 132)).toBeLessThanOrEqual(1);
      expect(dockClipCheck.enBottom).toBeLessThanOrEqual(dockClipCheck.dockBottom + 1);
      expect(Math.abs(dockClipCheck.transportTop - transportBaseline)).toBeLessThanOrEqual(1);
    }

    // Cue 3 transition via Next button
    await page.locator('#btn-next-line').click();
    await page.waitForTimeout(180);
    await expect(sheet).not.toHaveClass(/is-open/);
    await expect(sheet).toHaveAttribute('aria-hidden', 'true');

    // 4. Verify explicit re-tap on a word token DOES cleanly re-open Word Card on mobile
    if (isMobile) {
      await page.locator('#active-subtitle-dock-slot .token').first().click();
      await page.waitForTimeout(140);
      await expect(sheet).toHaveClass(/is-open/);
      await expect(sheet).toHaveAttribute('aria-hidden', 'false');
      await page.locator('#mobile-word-sheet [data-quick-dismiss]').click();
      await expect(sheet).not.toHaveClass(/is-open/);
    }

    assertZeroVideoJump(videoBaseline, await measureVideoSurface(page), 'ui-focus-v2.2 ghost card regression');
    expect(pageErrors).toEqual([]);
  });

  test('Focus v2 Discoverability & Build Stamp: Visible Library Button, Studios Quick-Jump Row, Build Stamp & Zero Video Jump', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await bootAppCleanly(page);
    await page.waitForSelector('#transcript-panel .pinyin-line', { timeout: 15_000 });

    const videoBaseline = await measureVideoSurface(page);

    if (isMobile) {
      // 1. Visible 1-tap Library button in 44px mobile top bar with >= 44px touch target & zero overflow at 390px and 375px
      const topbarMetrics = await page.evaluate(() => {
        const bar = document.getElementById('controls-bar')!;
        const libBtn = document.getElementById('btn-focus-library-mobile')!;
        const readBtn = document.getElementById('btn-open-reading-studio-mobile')!;
        const sheetBtn = document.getElementById('btn-open-sheet')!;
        return {
          barHeight: bar.getBoundingClientRect().height,
          libVisible: getComputedStyle(libBtn).display !== 'none',
          libHeight: libBtn.getBoundingClientRect().height,
          readHeight: readBtn.getBoundingClientRect().height,
          sheetHeight: sheetBtn.getBoundingClientRect().height,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth
        };
      });
      expect(Math.abs(topbarMetrics.barHeight - 44)).toBeLessThanOrEqual(1);
      expect(topbarMetrics.libVisible).toBe(true);
      expect(topbarMetrics.libHeight).toBeGreaterThanOrEqual(44);
      expect(topbarMetrics.readHeight).toBeGreaterThanOrEqual(44);
      expect(topbarMetrics.sheetHeight).toBeGreaterThanOrEqual(44);
      expect(topbarMetrics.scrollWidth).toBeLessThanOrEqual(topbarMetrics.innerWidth);

      // Verify zero overflow at 375px iPhone SE width too
      await page.setViewportSize({ width: 375, height: 844 });
      await page.waitForTimeout(80);
      const narrowMetrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        barHeight: document.getElementById('controls-bar')!.getBoundingClientRect().height
      }));
      expect(narrowMetrics.scrollWidth).toBeLessThanOrEqual(narrowMetrics.innerWidth);
      expect(Math.abs(narrowMetrics.barHeight - 44)).toBeLessThanOrEqual(1);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(80);

      // 2. Tap the visible Focus v2 Library button -> opens Library modal with YouTube, Podcasts & AI Studio tabs accessible
      await page.locator('#btn-focus-library-mobile').click();
    } else {
      await page.locator('#btn-open-library').click();
    }

    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);
    await expect(page.locator('#library-modal [data-library-view="youtube"]')).toBeVisible();
    await expect(page.locator('#library-modal [data-library-view="audio"]')).toBeVisible();
    await expect(page.locator('#library-modal [data-library-view="ai-studio"]')).toBeVisible();
    assertZeroVideoJump(videoBaseline, await measureVideoSurface(page), 'Focus v2 Library button -> open modal');

    await page.locator('#btn-close-library').click();
    await expect(page.locator('#library-modal')).not.toHaveClass(/is-open/);

    // 3. Open Options (⋯) sheet -> verify Build Stamp footer and Studios & Content quick-jump row
    await page.locator('#btn-open-sheet').click();
    await expect(page.locator('#mobile-sheet')).toHaveClass(/is-open/);

    const buildStamp = await page.locator('#sheet-build-stamp').textContent();
    expect(buildStamp || '').toMatch(/^LinguaPlay v\d+\.\d+\.\d+ · .+ · .+ · .+UTC$/);

    // Quick-jump directly to AI Studio via Options sheet in 1 tap
    await page.locator('#sheet-studios-quick-jump [data-studio-jump="ai-studio"]').click();
    await expect(page.locator('#mobile-sheet')).not.toHaveClass(/is-open/);
    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);
    await expect(page.locator('#library-modal [data-library-view="ai-studio"]')).toHaveClass(/is-active/);
    assertZeroVideoJump(videoBaseline, await measureVideoSurface(page), 'Options sheet -> AI Studio quick jump');

    await page.locator('#btn-close-library').click();
    expect(pageErrors).toEqual([]);
  });

  test('Hanzi / Pinyin Visual Balance: Balanced -> Pinyin+ (50/50) >= 20% Boost, Zero Video/Transport Jump, Zero Row Overlap & Reload Persistence', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await bootAppCleanly(page);
    await page.waitForSelector('#transcript-panel .pinyin-line', { timeout: 15_000 });

    // Activate cue 1 so Active Subtitle Dock has live Hanzi + Pinyin chips
    await page.locator('#transcript-panel .transcript-row .replay-btn').first().click();
    await page.waitForSelector('#active-subtitle-dock-slot .pinyin', { timeout: 10_000 });

    const videoBaseline = await measureVideoSurface(page);
    const transportBaseline = await page.evaluate(
      () => document.getElementById('immersion-bar')!.getBoundingClientRect().top
    );

    const measureBalance = () =>
      page.evaluate(() => {
        const dockPinyin = document.querySelector<HTMLElement>('#active-subtitle-dock-slot .pinyin');
        const dockHanzi = document.querySelector<HTMLElement>('#active-subtitle-dock-slot .chinese-line');
        const trPinyin = document.querySelector<HTMLElement>('#transcript-panel .pinyin-line');
        const rows = Array.from(document.querySelectorAll<HTMLElement>('#transcript-panel .transcript-row'));
        let overlapCount = 0;
        for (let i = 0; i < rows.length - 1; i++) {
          const r1 = rows[i].getBoundingClientRect();
          const r2 = rows[i + 1].getBoundingClientRect();
          if (r1.height > 0 && r2.height > 0 && r1.bottom > r2.top + 1) {
            overlapCount++;
          }
        }
        return {
          attr: document.documentElement.dataset.scriptBalance || '',
          dockPinyinPx: dockPinyin ? parseFloat(getComputedStyle(dockPinyin).fontSize) : 0,
          dockHanziPx: dockHanzi ? parseFloat(getComputedStyle(dockHanzi).fontSize) : 0,
          trPinyinPx: trPinyin ? parseFloat(getComputedStyle(trPinyin).fontSize) : 0,
          transportTop: document.getElementById('immersion-bar')!.getBoundingClientRect().top,
          overlapCount
        };
      });

    // Default should be speaking (Pinyin+ 50/50)
    const initial = await measureBalance();
    expect(initial.attr).toBe('speaking');
    expect(initial.overlapCount).toBe(0);

    // Open Options (⋯) -> Display tab
    await page.locator('#btn-open-sheet').click();
    await expect(page.locator('#mobile-sheet')).toHaveClass(/is-open/);
    await page.locator('#mobile-sheet [data-settings-tab="display"]').click();

    // 1. Switch to Balanced
    await page.locator('#mobile-sheet [data-script-balance="balanced"]').click();
    await page.waitForTimeout(80);
    const balanced = await measureBalance();
    expect(balanced.attr).toBe('balanced');
    expect(balanced.overlapCount).toBe(0);
    expect(Math.abs(balanced.transportTop - transportBaseline)).toBeLessThanOrEqual(1);
    assertZeroVideoJump(videoBaseline, await measureVideoSurface(page), 'Script Balance -> Balanced');

    // 2. Switch Balanced -> Pinyin+ (50/50) and verify >= 20% computed Pinyin boost
    await page.locator('#mobile-sheet [data-script-balance="speaking"]').click();
    await page.waitForTimeout(80);
    const speaking = await measureBalance();
    expect(speaking.attr).toBe('speaking');
    expect(speaking.dockPinyinPx).toBeGreaterThanOrEqual(balanced.dockPinyinPx * 1.2);
    expect(speaking.trPinyinPx).toBeGreaterThanOrEqual(balanced.trPinyinPx * 1.2);
    expect(speaking.dockHanziPx).toBeLessThan(balanced.dockHanziPx);
    expect(speaking.overlapCount).toBe(0);
    expect(Math.abs(speaking.transportTop - transportBaseline)).toBeLessThanOrEqual(1);
    assertZeroVideoJump(videoBaseline, await measureVideoSurface(page), 'Script Balance -> Pinyin+ (50/50)');

    // 3. Switch to Reading (Hanzi+) and verify persistence across reload
    await page.locator('#mobile-sheet [data-script-balance="reading"]').click();
    await page.waitForTimeout(80);
    const reading = await measureBalance();
    expect(reading.attr).toBe('reading');
    expect(reading.dockHanziPx).toBeGreaterThan(balanced.dockHanziPx);
    expect(reading.overlapCount).toBe(0);
    expect(Math.abs(reading.transportTop - transportBaseline)).toBeLessThanOrEqual(1);
    assertZeroVideoJump(videoBaseline, await measureVideoSurface(page), 'Script Balance -> Hanzi+');

    await page.locator('#btn-close-sheet').click();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#transcript-panel .pinyin-line', { timeout: 15_000 });
    const afterReloadAttr = await page.evaluate(() => document.documentElement.dataset.scriptBalance || '');
    expect(afterReloadAttr).toBe('reading');

    // Reset back to speaking (Pinyin+ 50/50) and confirm reload persistence
    await page.locator('#btn-open-sheet').click();
    await page.locator('#mobile-sheet [data-settings-tab="display"]').click();
    await page.locator('#mobile-sheet [data-script-balance="speaking"]').click();
    await page.locator('#btn-close-sheet').click();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#transcript-panel .pinyin-line', { timeout: 15_000 });
    const speakingAfterReload = await page.evaluate(() => ({
      attr: document.documentElement.dataset.scriptBalance || '',
      pyVar: getComputedStyle(document.documentElement).getPropertyValue('--lp-pinyin-scale').trim()
    }));
    expect(speakingAfterReload.attr).toBe('speaking');
    expect(parseFloat(speakingAfterReload.pyVar)).toBeCloseTo(1.28, 2);
    expect(pageErrors).toEqual([]);
  });
});








