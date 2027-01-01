/**
 * PURPOSE: Phase 66 (v1.5.0) — Permanent Anti-Drift Regression Lock Suite.
 * WHY THIS EXISTS: Permanently enforces every historical failure mode on both
 *                  390x844 mobile and 1440x900 desktop so future work can never
 *                  regress boot stability, lazy bundle hygiene, navigation reachability,
 *                  Double Zero-Jump (<= 1px), ghost Word Card auto-reopen, or overlap.
 */

import { expect, Page, test } from '@playwright/test';

interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
  bottom: number;
}

const LEARNER_TABS = ['word', 'lab', 'saved', 'progress', 'transcript'] as const;

async function measureRect(page: Page, selector: string): Promise<RectBox> {
  return page.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) throw new Error(`${sel} missing`);
    const r = el.getBoundingClientRect();
    return { top: r.top, left: r.left, width: r.width, height: r.height, bottom: r.bottom };
  }, selector);
}

function assertLocked(base: RectBox, next: RectBox, label: string, elementName: string) {
  expect(Math.abs(next.top - base.top), `${elementName} top jumped after: ${label}`).toBeLessThanOrEqual(1);
  expect(Math.abs(next.left - base.left), `${elementName} left jumped after: ${label}`).toBeLessThanOrEqual(1);
  expect(Math.abs(next.width - base.width), `${elementName} width changed after: ${label}`).toBeLessThanOrEqual(1);
  expect(Math.abs(next.height - base.height), `${elementName} height changed after: ${label}`).toBeLessThanOrEqual(1);
}

async function seekVideoTo(page: Page, timeSec: number) {
  await page.evaluate((sec) => {
    const video = document.getElementById('video-player') as HTMLVideoElement | null;
    if (!video) return;
    try {
      Object.defineProperty(video, 'currentTime', {
        configurable: true,
        writable: true,
        value: sec
      });
    } catch {
      video.currentTime = sec;
    }
    video.dispatchEvent(new Event('timeupdate'));
    video.dispatchEvent(new Event('seeked'));
  }, timeSec);
  await page.waitForTimeout(140);
}

async function selectLearnerTab(page: Page, tab: (typeof LEARNER_TABS)[number], isMobile: boolean) {
  const selector = isMobile
    ? `#mobile-tab-bar .mobile-tab-btn[data-tab="${tab}"]`
    : `#tab-bar .workspace-tab-btn[data-tab="${tab}"]`;
  await page.locator(selector).click();
  await page.waitForTimeout(100);
}

async function bootForLockdown(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('linguaplay_onboarding_done_v1', '1');
    window.localStorage.removeItem('linguaplay_subtitle_sync_v1');
  });

  // Deterministic offline stubs for external media so tests stay fast and flake-free
  await page.route('**/*.mp4', (route) => route.abort());
  await page.route('https://**', (route) => route.abort());

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#transcript-panel .transcript-row', { timeout: 15_000 });
  await page.waitForFunction(() => {
    const panel = document.getElementById('transcript-panel');
    return Boolean(panel && !panel.textContent?.includes('Loading subtitles...'));
  });
  await page.waitForTimeout(160);
}

test.describe('Phase 66 Anti-Drift Lock-Down Suite (v1.5.0)', () => {
  test('Lock 1: Clean Boot, Zero FOUC, Immediate Focus v2 + Pinyin+ (50/50) & Strict Lazy Vendor Chunks', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const failedLocalResponses: string[] = [];
    const loadedScriptUrls: string[] = [];

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!/archive\.org|fonts\.gstatic|fonts\.googleapis|ERR_FAILED|ERR_INTERNET_DISCONNECTED/i.test(text)) {
          consoleErrors.push(text);
        }
      }
    });
    page.on('response', (res) => {
      const url = res.url();
      if (url.startsWith('http://127.0.0.1') || url.startsWith('http://localhost')) {
        if (url.includes('/assets/') && url.endsWith('.js')) {
          loadedScriptUrls.push(url);
        }
        if (res.status() >= 400) {
          failedLocalResponses.push(`${res.status()} ${url}`);
        }
      }
    });

    await page.addInitScript(() => {
      window.localStorage.setItem('linguaplay_onboarding_done_v1', '1');
    });
    await page.route('**/*.mp4', (route) => route.abort());
    await page.route('https://**', (route) => route.abort());

    await page.goto('/', { waitUntil: 'domcontentloaded' });

    // Pre-paint inline bootstrap must have applied ui-focus-v2 & Pinyin+ (50/50) synchronously before first paint
    const preHydrationState = await page.evaluate(() => ({
      hasFocusV2: document.body.classList.contains('ui-focus-v2'),
      hasDockActive: document.body.classList.contains('focus-dock-active'),
      scriptBalance: document.documentElement.dataset.scriptBalance || '',
      pinyinScale: getComputedStyle(document.documentElement).getPropertyValue('--lp-pinyin-scale').trim(),
      hanziScale: getComputedStyle(document.documentElement).getPropertyValue('--lp-hanzi-scale').trim()
    }));

    expect(preHydrationState.hasFocusV2).toBe(true);
    expect(preHydrationState.hasDockActive).toBe(true);
    expect(preHydrationState.scriptBalance).toBe('speaking');
    expect(parseFloat(preHydrationState.pinyinScale)).toBeCloseTo(1.28, 2);
    expect(parseFloat(preHydrationState.hanziScale)).toBeCloseTo(0.86, 2);

    await page.waitForSelector('#transcript-panel .transcript-row', { timeout: 15_000 });
    await page.waitForFunction(() => {
      const panel = document.getElementById('transcript-panel');
      return Boolean(panel && !panel.textContent?.includes('Loading subtitles...'));
    });
    await page.waitForTimeout(260);

    // Zero startup errors and zero failed local requests
    expect(pageErrors, `Unexpected pageerror(s): ${pageErrors.join(' | ')}`).toEqual([]);
    expect(consoleErrors, `Unexpected console.error(s): ${consoleErrors.join(' | ')}`).toEqual([]);
    expect(failedLocalResponses, `Failed local response(s): ${failedLocalResponses.join(' | ')}`).toEqual([]);

    // Strict lazy-loading lock: heavy studios & vendor-firebase must NOT load on signed-out cold boot
    const joinedScripts = loadedScriptUrls.join('\n');
    expect(joinedScripts).not.toMatch(/vendor-firebase/i);
    expect(joinedScripts).not.toMatch(/cloudSyncRuntime/i);
    expect(joinedScripts).not.toMatch(/vendor-pdfjs/i);
    expect(joinedScripts).not.toMatch(/vendor-tesseract/i);
    expect(joinedScripts).not.toMatch(/readingStudioView/i);
    expect(joinedScripts).not.toMatch(/podcastStudioView/i);
    expect(joinedScripts).not.toMatch(/contentStudioView/i);
    expect(joinedScripts).not.toMatch(/youtubeFinderView/i);
  });

  test('Lock 2: Navigation & Studio Reachability (Library 5 Hubs, Read Studio & Live Build Stamp)', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    await bootForLockdown(page);

    // 1. Visible 1-tap Library button opens all 5 hubs
    const libBtn = page.locator(isMobile ? '#btn-focus-library-mobile' : '#btn-open-library');
    await expect(libBtn).toBeVisible();
    if (isMobile) {
      const box = await libBtn.boundingBox();
      expect(box && box.height).toBeGreaterThanOrEqual(44);
    }
    await libBtn.click();
    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);

    for (const hub of ['curated', 'youtube', 'audio', 'ai-studio', 'create']) {
      const hubBtn = page.locator(`#library-modal [data-library-view="${hub}"]`).first();
      await expect(hubBtn).toBeVisible();
      await hubBtn.click();
      await page.waitForTimeout(140);
      await expect(hubBtn).toHaveClass(/is-active/);
    }

    await page.locator('#btn-close-library').click();
    await expect(page.locator('#library-modal')).not.toHaveClass(/is-open/);

    // 2. Visible top-bar Read button opens Reading & OCR Studio
    const readBtn = page.locator(isMobile ? '#btn-open-reading-studio-mobile' : '#btn-open-reading-studio');
    await expect(readBtn).toBeVisible();
    await readBtn.click();
    await expect(page.locator('#reading-studio-modal')).toHaveClass(/is-open/);
    await page.locator('#btn-close-reading-studio').click();
    await expect(page.locator('#reading-studio-modal')).not.toHaveClass(/is-open/);

    // 3. Options (...) sheet displays live v1.6.0 Build Stamp & Studios Quick-Jump row
    await page.locator('#btn-open-sheet').click();
    await expect(page.locator('#mobile-sheet')).toHaveClass(/is-open/);
    await expect(page.locator('#sheet-studios-quick-jump')).toBeVisible();

    const buildStamp = (await page.locator('#sheet-build-stamp').textContent()) || '';
    expect(buildStamp).toMatch(/^LinguaPlay v1\.6\.0 · .+ · .+ · .+$/);

    await page.locator('#btn-close-sheet').click();
    await expect(page.locator('#mobile-sheet')).not.toHaveClass(/is-open/);
  });

  test('Lock 3: Double Zero-Jump (<= 1px on #video-surface & Transport Row) Across Cues, View Lock, Balance + Extremes & Tabs', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    await bootForLockdown(page);

    // Activate Cue 1 cleanly so dock renders real tokens & English
    await page.locator('#transcript-panel .transcript-row .replay-btn').first().click();
    await page.waitForSelector('#active-subtitle-dock-slot #subtitle-display .token', { timeout: 10_000 });
    await page.waitForTimeout(120);

    const videoBase = await measureRect(page, '#video-surface');
    const transportBase = await measureRect(page, '#immersion-bar');

    // 1. Empty gap -> Cue 1 (short) -> Cue 2 (longer 2-row cue) -> Cue 3
    await seekVideoTo(page, 0.05);
    assertLocked(videoBase, await measureRect(page, '#video-surface'), 'empty gap', '#video-surface');
    assertLocked(transportBase, await measureRect(page, '#immersion-bar'), 'empty gap', '#immersion-bar');

    await page.locator('#transcript-panel .transcript-row .replay-btn').first().click();
    await page.waitForTimeout(140);
    assertLocked(videoBase, await measureRect(page, '#video-surface'), 'Cue 1', '#video-surface');
    assertLocked(transportBase, await measureRect(page, '#immersion-bar'), 'Cue 1', '#immersion-bar');

    await page.locator('#btn-next-line').click();
    await page.waitForTimeout(140);
    assertLocked(videoBase, await measureRect(page, '#video-surface'), 'Cue 2 (2-row)', '#video-surface');
    assertLocked(transportBase, await measureRect(page, '#immersion-bar'), 'Cue 2 (2-row)', '#immersion-bar');

    await page.locator('#btn-next-line').click();
    await page.waitForTimeout(140);
    assertLocked(videoBase, await measureRect(page, '#video-surface'), 'Cue 3', '#video-surface');
    assertLocked(transportBase, await measureRect(page, '#immersion-bar'), 'Cue 3', '#immersion-bar');

    // 2. View Lock switches: Split -> Focus -> Lines -> Split
    const viewCycleBtn = page.locator('#btn-view-lock-cycle');
    await expect(viewCycleBtn).toBeVisible();
    await viewCycleBtn.click(); // Focus
    await page.waitForTimeout(120);
    assertLocked(videoBase, await measureRect(page, '#video-surface'), 'View Lock -> Focus', '#video-surface');

    await viewCycleBtn.click(); // Lines
    await page.waitForTimeout(120);
    assertLocked(videoBase, await measureRect(page, '#video-surface'), 'View Lock -> Lines', '#video-surface');

    await viewCycleBtn.click(); // Split
    await page.waitForTimeout(120);
    assertLocked(videoBase, await measureRect(page, '#video-surface'), 'View Lock -> Split', '#video-surface');
    assertLocked(transportBase, await measureRect(page, '#immersion-bar'), 'View Lock -> Split', '#immersion-bar');

    // 3. Script Balance presets (Pinyin+ -> Balanced -> Hanzi+ -> Pinyin+) + slider extremes (-2, +2)
    await page.locator('#btn-open-sheet').click();
    await page.locator('#mobile-sheet [data-settings-tab="display"]').click();
    await page.waitForTimeout(100);

    for (const preset of ['balanced', 'reading', 'speaking'] as const) {
      await page.locator(`#mobile-sheet [data-script-balance="${preset}"]`).click();
      await page.waitForTimeout(100);
      assertLocked(videoBase, await measureRect(page, '#video-surface'), `Script Balance -> ${preset}`, '#video-surface');
      assertLocked(transportBase, await measureRect(page, '#immersion-bar'), `Script Balance -> ${preset}`, '#immersion-bar');
    }

    for (const offset of ['-2', '2', '0']) {
      await page.locator('#input-script-balance-finetune').evaluate((el, val) => {
        const input = el as HTMLInputElement;
        input.value = val;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }, offset);
      await page.waitForTimeout(100);
      assertLocked(videoBase, await measureRect(page, '#video-surface'), `Balance fine-tune ${offset}`, '#video-surface');
      assertLocked(transportBase, await measureRect(page, '#immersion-bar'), `Balance fine-tune ${offset}`, '#immersion-bar');
    }

    await page.locator('#btn-close-sheet').click();
    await page.waitForTimeout(100);

    // 4. Learner tab switches (desktop stays <= 1px on every tab; mobile collapses to mini-player on study tabs & restores <= 1px on transcript)
    for (const tab of LEARNER_TABS) {
      await selectLearnerTab(page, tab, isMobile);
      if (!isMobile || tab === 'transcript') {
        assertLocked(videoBase, await measureRect(page, '#video-surface'), `Tab -> ${tab}`, '#video-surface');
        assertLocked(transportBase, await measureRect(page, '#immersion-bar'), `Tab -> ${tab}`, '#immersion-bar');
      }
    }
  });

  test('Lock 4: Ghost Word Card Never Re-Opens Across 3 Consecutive Subtitle Cue Transitions', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    await bootForLockdown(page);

    // Cue 1: activate and tap word token in Active Subtitle Dock
    await page.locator('#transcript-panel .transcript-row .replay-btn').first().click();
    await page.waitForSelector('#active-subtitle-dock-slot #subtitle-display .token', { timeout: 10_000 });

    const dockToken = page.locator('#active-subtitle-dock-slot .token').first();
    await expect(dockToken).toBeVisible();
    await dockToken.click();
    await page.waitForTimeout(150);

    const sheet = page.locator('#mobile-word-sheet');
    if (isMobile) {
      await expect(sheet).toHaveClass(/is-open/);
      await expect(sheet).toHaveAttribute('aria-hidden', 'false');
      await page.locator('#mobile-word-sheet [data-quick-dismiss]').click();
      await page.waitForTimeout(120);
      await expect(sheet).not.toHaveClass(/is-open/);
      await expect(sheet).toHaveAttribute('aria-hidden', 'true');
    } else {
      await expect(sheet).not.toHaveClass(/is-open/);
    }

    // Advance through 3 consecutive cue transitions via Next Line and assert Word Card stays strictly closed
    for (let i = 1; i <= 3; i++) {
      await page.locator('#btn-next-line').click();
      await page.waitForTimeout(160);
      await expect(sheet, `Word Card ghost-reopened on cue transition #${i}`).not.toHaveClass(/is-open/);
      await expect(sheet, `Word Card aria-hidden flipped on cue transition #${i}`).toHaveAttribute('aria-hidden', 'true');
    }
  });

  test('Lock 5: Zero Video/Dock Collision, Zero Transcript Row Overlap Before & After Scroll & Zero Horizontal Overflow', async ({
    page
  }) => {
    await bootForLockdown(page);

    // Activate first cue in dock
    const firstStart = await page.evaluate(() => {
      const row = document.querySelector<HTMLElement>('#transcript-panel .transcript-row[data-start]');
      return row ? parseFloat(row.dataset.start || '1.5') + 0.35 : 1.5;
    });
    await seekVideoTo(page, firstStart);

    // 1. Active Subtitle Dock strictly below #video-surface + zero horizontal overflow
    const geometry = await page.evaluate(() => {
      const videoRect = document.getElementById('video-surface')!.getBoundingClientRect();
      const dockRect = document.getElementById('active-subtitle-dock')!.getBoundingClientRect();
      return {
        videoBottom: videoRect.bottom,
        dockTop: dockRect.top,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth
      };
    });
    expect(geometry.dockTop).toBeGreaterThanOrEqual(geometry.videoBottom - 1);
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth);

    // 2. Consecutive transcript rows never overlap before and after scrolling
    const checkNoRowOverlap = async (phaseLabel: string) => {
      const overlaps = await page.evaluate(() => {
        const rows = Array.from(document.querySelectorAll<HTMLElement>('#transcript-panel .transcript-row'))
          .filter((el) => el.getBoundingClientRect().height > 0);
        const bad: string[] = [];
        for (let i = 0; i < rows.length - 1; i++) {
          const ra = rows[i].getBoundingClientRect();
          const rb = rows[i + 1].getBoundingClientRect();
          if (ra.bottom > rb.top + 1) {
            bad.push(`row[${i}].bottom=${ra.bottom.toFixed(1)} > row[${i + 1}].top=${rb.top.toFixed(1)}`);
          }
        }
        return { rowCount: rows.length, bad };
      });
      expect(overlaps.rowCount, `No transcript rows rendered (${phaseLabel})`).toBeGreaterThan(2);
      expect(overlaps.bad, `Transcript row overlap (${phaseLabel}): ${overlaps.bad.join('; ')}`).toEqual([]);
    };

    await checkNoRowOverlap('initial top');

    for (const scrollTop of [350, 900]) {
      await page.evaluate((y) => {
        const panel = document.getElementById('transcript-panel');
        if (panel) panel.scrollTop = y;
      }, scrollTop);
      await page.waitForTimeout(160);
      await checkNoRowOverlap(`scrolled y=${scrollTop}`);
    }
  });
});
