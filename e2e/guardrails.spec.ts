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
});
