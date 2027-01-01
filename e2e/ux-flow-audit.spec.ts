/**
 * PURPOSE: Phase 66B (v1.5.1) — Automated Mobile & Desktop UX Flow, Context Purity,
 *          Spoiler-Free Lab, Deterministic Word-Tap / Auto-Pause / Overlay & WCAG AA Audit.
 * WHY THIS EXISTS: Permanently enforces every real-iPhone walkthrough finding so
 *                  non-Lines tabs reclaim +132px, Lab never leaks Mandarin spoilers,
 *                  first taps on inactive/active transcript words behave identically,
 *                  overlays remain mutually exclusive with universal exit hatches,
 *                  and contrast (>= 4.5:1) + tap targets (>= 44px) never regress.
 */

import { expect, Page, test } from '@playwright/test';

const HANZI_RE = /[\u3400-\u9fff\uf900-\ufaff]/;

async function bootForUxAudit(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('linguaplay_onboarding_done_v1', '1');
    window.localStorage.removeItem('linguaplay_subtitle_sync_v1');
    window.localStorage.removeItem('linguaplay_theme_v1');
  });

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

/**
 * Instruments the real <video> element with deterministic in-memory play/pause/paused state
 * so HtmlMediaPlaybackAdapter and frozen uiBindings.ts run their exact real pause/resume codepaths
 * offline without needing an external MP4 stream.
 */
async function installDeterministicVideoMock(page: Page) {
  await page.evaluate(() => {
    const video = document.querySelector<HTMLVideoElement>('video');
    if (!video) throw new Error('video missing');
    let isPaused = true;
    let currentTimeVal = 1.5;

    Object.defineProperty(video, 'paused', {
      configurable: true,
      get: () => isPaused
    });
    Object.defineProperty(video, 'duration', {
      configurable: true,
      get: () => 300
    });
    Object.defineProperty(video, 'currentTime', {
      configurable: true,
      get: () => currentTimeVal,
      set: (v: number) => {
        currentTimeVal = Number(v) || 0;
      }
    });
    video.play = () => {
      isPaused = false;
      video.dispatchEvent(new Event('play'));
      return Promise.resolve();
    };
    video.pause = () => {
      isPaused = true;
      video.dispatchEvent(new Event('pause'));
    };
  });
}

async function isVideoPaused(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const video = document.querySelector<HTMLVideoElement>('video');
    return Boolean(!video || video.paused);
  });
}

async function measureContrastForSelectors(
  page: Page,
  targets: Array<{ label: string; selector: string }>
): Promise<Array<{ label: string; selector: string; ratio: number; fg: string; bg: string; missing?: boolean }>> {
  return page.evaluate((items) => {
    type Rgba = { r: number; g: number; b: number; a: number };

    function parseColor(raw: string): Rgba {
      const m = raw.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/i);
      if (!m) return { r: 0, g: 0, b: 0, a: 0 };
      return {
        r: Number(m[1]),
        g: Number(m[2]),
        b: Number(m[3]),
        a: m[4] === undefined ? 1 : Number(m[4])
      };
    }

    function composite(fg: Rgba, bg: Rgba): Rgba {
      const a = fg.a + bg.a * (1 - fg.a);
      if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 };
      return {
        r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a,
        g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a,
        b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a,
        a
      };
    }

    function getEffectiveBg(el: Element): Rgba {
      const layers: Rgba[] = [];
      let cur: Element | null = el;
      while (cur) {
        const style = getComputedStyle(cur);
        const bg = parseColor(style.backgroundColor);
        const opacity = Number(style.opacity || '1');
        if (bg.a > 0) {
          layers.push({ ...bg, a: bg.a * opacity });
        }
        if (bg.a * opacity >= 0.999) break;
        cur = cur.parentElement;
      }
      const rootDark = document.documentElement.classList.contains('dark');
      let acc: Rgba = rootDark ? { r: 11, g: 17, b: 32, a: 1 } : { r: 246, g: 248, b: 251, a: 1 };
      for (let i = layers.length - 1; i >= 0; i--) {
        acc = composite(layers[i], acc);
      }
      return acc;
    }

    function luminance(c: Rgba): number {
      const lin = [c.r, c.g, c.b].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
    }

    function contrastRatio(fg: Rgba, bg: Rgba): number {
      const blendedFg = fg.a < 1 ? composite(fg, bg) : fg;
      const l1 = luminance(blendedFg);
      const l2 = luminance(bg);
      const hi = Math.max(l1, l2);
      const lo = Math.min(l1, l2);
      return Number(((hi + 0.05) / (lo + 0.05)).toFixed(2));
    }

    return items.map((item) => {
      const el = document.querySelector<HTMLElement>(item.selector);
      if (!el) {
        return { label: item.label, selector: item.selector, ratio: 0, fg: '', bg: '', missing: true };
      }
      const style = getComputedStyle(el);
      const opacity = Number(style.opacity || '1');
      const fgRaw = parseColor(style.color);
      const fg: Rgba = { ...fgRaw, a: fgRaw.a * opacity };
      const bg = getEffectiveBg(el);
      const ratio = contrastRatio(fg, bg);
      return {
        label: item.label,
        selector: item.selector,
        ratio,
        fg: `rgb(${Math.round(fg.r)},${Math.round(fg.g)},${Math.round(fg.b)})`,
        bg: `rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})`
      };
    });
  }, targets);
}

test.describe('Phase 66B Automated UX Flow Audit (v1.5.1)', () => {
  test('Audit 1: Context Purity & Lab Spoiler Check (Lines -> Study -> Lab -> Review -> Progress)', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    test.skip(!isMobile, 'Mobile 390x844 context-only workspace & slim mini-player check');

    await bootForUxAudit(page);

    // Activate Cue 1 on Lines so Subtitle Dock has active Mandarin text
    await page.locator('#transcript-panel .transcript-row .replay-btn').first().click();
    await page.waitForSelector('#active-subtitle-dock-slot #subtitle-display .token', { timeout: 10_000 });
    await page.waitForTimeout(140);

    const activeCueText = (
      (await page.locator('#active-subtitle-dock-slot #subtitle-display .chinese-line').textContent()) || ''
    ).trim();
    expect(activeCueText.length).toBeGreaterThan(0);

    // On Lines tab, Active Subtitle Dock MUST be visible and locked at 132px
    const dock = page.locator('#active-subtitle-dock');
    await expect(dock).toBeVisible();
    const dockBoxOnLines = await dock.boundingBox();
    expect(dockBoxOnLines && Math.abs(dockBoxOnLines.height - 132)).toBeLessThanOrEqual(1);

    // Switch through Study, Lab, Review, Progress: Dock MUST be hidden (+132px reclaimed) & slim 44px mini-player visible
    for (const tab of ['word', 'lab', 'saved', 'progress'] as const) {
      await page.locator(`#mobile-tab-bar .mobile-tab-btn[data-tab="${tab}"]`).click();
      await page.waitForTimeout(120);

      await expect(dock, `#active-subtitle-dock leaked onto ${tab} tab`).toBeHidden();
      const miniBar = page.locator('#mini-player-bar');
      await expect(miniBar, `#mini-player-bar missing on ${tab} tab`).toBeVisible();
      const miniBox = await miniBar.boundingBox();
      expect(miniBox && miniBox.height, `#mini-player-bar exceeded slim 44px height on ${tab}`).toBeLessThanOrEqual(45);

      if (tab === 'lab') {
        const miniText = ((await page.locator('#mini-player-line').textContent()) || '').trim();
        expect(miniText.length, 'Lab mini-player label should be non-empty').toBeGreaterThan(3);
        expect(HANZI_RE.test(miniText), `Lab mini-player leaked Mandarin spoiler: "${miniText}"`).toBe(false);
        expect(miniText, 'Lab mini-player should display neutral timestamp').toMatch(/\d+:\d{2}/);
      }
    }

    // Return to Lines -> Active Subtitle Dock returns cleanly at 132px
    await page.locator('#mobile-tab-bar .mobile-tab-btn[data-tab="transcript"]').click();
    await page.waitForTimeout(120);
    await expect(dock).toBeVisible();
    const restoredDockBox = await dock.boundingBox();
    expect(restoredDockBox && Math.abs(restoredDockBox.height - 132)).toBeLessThanOrEqual(1);
  });

  test('Audit 2: First-Tap Consistency (Inactive Row Word Chip, Same-Word Re-Tap, Active Row & Non-Word Row Seek)', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    test.skip(!isMobile, 'Mobile 390x844 Word Card first-tap consistency check');

    await bootForUxAudit(page);

    // Activate Row 1 so Row 3 is guaranteed INACTIVE
    await page.locator('#transcript-panel .transcript-row .replay-btn').first().click();
    await page.waitForSelector('#active-subtitle-dock-slot #subtitle-display .token', { timeout: 10_000 });
    await page.waitForTimeout(140);

    const sheet = page.locator('#mobile-word-sheet');
    const sheetBackdrop = page.locator('#mobile-word-sheet-backdrop');

    // 1. First tap on a word chip inside an INACTIVE transcript row (Row 3) MUST open Word Card immediately
    const inactiveRow = page.locator('#transcript-panel .transcript-row:not(.active)').nth(1);
    const inactiveToken = inactiveRow.locator('.token[data-token]').first();
    const tappedInactiveWord = (await inactiveToken.getAttribute('data-token')) || '';
    expect(tappedInactiveWord.length).toBeGreaterThan(0);

    await inactiveToken.click();
    await page.waitForTimeout(180);

    await expect(sheet, 'Word Card failed to open on FIRST tap of inactive transcript word').toHaveClass(/is-open/);
    await expect(sheet).toHaveAttribute('aria-hidden', 'false');
    await expect(sheetBackdrop).toHaveClass(/is-open/);
    await expect(sheet.locator('.mobile-word-hanzi')).toContainText(tappedInactiveWord);

    // Dismiss via X button
    await sheet.locator('[data-quick-dismiss]').click();
    await page.waitForTimeout(120);
    await expect(sheet).not.toHaveClass(/is-open/);
    await expect(sheetBackdrop).not.toHaveClass(/is-open/);

    // 2. Re-tapping the EXACT SAME word on the now-active row MUST open Word Card on first tap
    const activeToken = page.locator('#transcript-panel .transcript-row.active .token[data-token]').first();
    await activeToken.click();
    await page.waitForTimeout(160);
    await expect(sheet, 'Word Card failed to reopen on first tap of active row / same word').toHaveClass(/is-open/);

    // 3. Universal exit hatch: Escape closes Word Card
    await page.keyboard.press('Escape');
    await page.waitForTimeout(120);
    await expect(sheet).not.toHaveClass(/is-open/);

    // 4. Universal exit hatch: Switching bottom tabs while Word Card is open closes it
    await activeToken.click();
    await page.waitForTimeout(150);
    await expect(sheet).toHaveClass(/is-open/);

    await page.locator('#mobile-tab-bar .mobile-tab-btn[data-tab="word"]').click();
    await page.waitForTimeout(120);
    await expect(sheet, 'Switching bottom tab failed to close Word Card').not.toHaveClass(/is-open/);

    // Return to Lines and verify tapping non-word timestamp / replay button seeks WITHOUT opening Word Card
    await page.locator('#mobile-tab-bar .mobile-tab-btn[data-tab="transcript"]').click();
    await page.waitForTimeout(120);
    await page.locator('#transcript-panel .transcript-row .replay-btn').nth(1).click();
    await page.waitForTimeout(160);
    await expect(sheet, 'Non-word replay button must NOT open Word Card').not.toHaveClass(/is-open/);
  });

  test('Audit 3: Repeatability (2x Cycles), Deterministic Auto-Pause/Resume & Single Active Overlay Contract', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    test.skip(!isMobile, 'Mobile 390x844 overlay lifecycle & auto-pause/resume check');

    await bootForUxAudit(page);
    await installDeterministicVideoMock(page);

    // Activate Cue 1 so Active Subtitle Dock has multiple word tokens
    await page.locator('#transcript-panel .transcript-row .replay-btn').first().click();
    await page.waitForSelector('#active-subtitle-dock-slot #subtitle-display .token', { timeout: 10_000 });
    await page.waitForTimeout(140);

    const sheet = page.locator('#mobile-word-sheet');
    const wordBackdrop = page.locator('#mobile-word-sheet-backdrop');
    const optionsSheet = page.locator('#mobile-sheet');

    // Run full Play -> Tap Word -> Verify Paused -> Swap Word -> Dismiss -> Verify Resumed -> Open (...) -> Backdrop Close TWICE
    for (let cycle = 1; cycle <= 2; cycle++) {
      await page.evaluate(() => {
        const video = document.querySelector<HTMLVideoElement>('video');
        return video?.play();
      });
      await page.waitForTimeout(80);
      expect(await isVideoPaused(page), `Cycle ${cycle}: video should be playing before word tap`).toBe(false);

      // Tap first token in Active Subtitle Dock
      const dockTokens = page.locator('#active-subtitle-dock-slot .token[data-token]');
      await dockTokens.first().click();
      await page.waitForTimeout(180);

      await expect(sheet, `Cycle ${cycle}: Word Card should open`).toHaveClass(/is-open/);
      await expect(wordBackdrop, `Cycle ${cycle}: Word Card backdrop should open`).toHaveClass(/is-open/);
      expect(await isVideoPaused(page), `Cycle ${cycle}: video must auto-pause on word tap`).toBe(true);

      // Swap to second token (if present) while Word Card is open — must preserve wasPlayingBeforeInspect!
      const tokenCount = await dockTokens.count();
      if (tokenCount > 1) {
        const secondWord = (await dockTokens.nth(1).getAttribute('data-token')) || '';
        const box = await dockTokens.nth(1).boundingBox();
        if (box) {
          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
          await page.waitForTimeout(160);
          await expect(sheet, `Cycle ${cycle}: Word Card should stay open after swapping words`).toHaveClass(/is-open/);
          await expect(sheet.locator('.mobile-word-hanzi')).toContainText(secondWord);
          expect(await isVideoPaused(page), `Cycle ${cycle}: video must stay paused after word swap`).toBe(true);
        }
      }

      // Dismiss Word Card: Cycle 1 via X button, Cycle 2 via dimmed backdrop tap
      if (cycle === 1) {
        await sheet.locator('[data-quick-dismiss]').click();
      } else {
        // Click safely in upper dimmed backdrop area over video (no word tokens underneath)
        await page.mouse.click(20, 110);
      }
      await page.waitForTimeout(140);

      await expect(sheet, `Cycle ${cycle}: Word Card should close`).not.toHaveClass(/is-open/);
      await expect(wordBackdrop, `Cycle ${cycle}: Word Card backdrop should close`).not.toHaveClass(/is-open/);
      expect(await isVideoPaused(page), `Cycle ${cycle}: video must auto-resume after Word Card dismiss`).toBe(false);

      // Open (...) Options sheet -> close via backdrop tap
      await page.locator('#btn-open-sheet').click();
      await page.waitForTimeout(120);
      await expect(optionsSheet, `Cycle ${cycle}: Options sheet should open`).toHaveClass(/is-open/);
      await page.locator('#mobile-sheet-backdrop').click({ position: { x: 20, y: 20 } });
      await page.waitForTimeout(120);
      await expect(optionsSheet, `Cycle ${cycle}: Options sheet should close on backdrop tap`).not.toHaveClass(/is-open/);
    }

    // Already-paused contract: when paused before tap, dismissing Word Card MUST stay paused
    await page.evaluate(() => document.querySelector<HTMLVideoElement>('video')?.pause());
    await page.waitForTimeout(60);
    expect(await isVideoPaused(page)).toBe(true);
    await page.locator('#active-subtitle-dock-slot .token[data-token]').first().click();
    await page.waitForTimeout(150);
    await expect(sheet).toHaveClass(/is-open/);
    await sheet.locator('[data-quick-dismiss]').click();
    await page.waitForTimeout(120);
    expect(await isVideoPaused(page), 'Video must stay paused if it was already paused before word tap').toBe(true);

    // Single Active Overlay contract: Word Card -> Options -> Library -> Read (never two open at once)
    await page.locator('#active-subtitle-dock-slot .token[data-token]').first().click();
    await page.waitForTimeout(150);
    await expect(sheet).toHaveClass(/is-open/);

    await page.locator('#btn-open-sheet').click();
    await page.waitForTimeout(120);
    await expect(optionsSheet).toHaveClass(/is-open/);
    await expect(sheet, 'Opening Options must close Word Card').not.toHaveClass(/is-open/);

    await page.locator('#sheet-studios-quick-jump [data-studio-jump="curated"]').click();
    await page.waitForTimeout(140);
    await expect(page.locator('#library-modal')).toHaveClass(/is-open/);
    await expect(optionsSheet, 'Opening Library must close Options').not.toHaveClass(/is-open/);

    await page.locator('#btn-close-library').click();
    await page.waitForTimeout(100);
    await expect(page.locator('#library-modal')).not.toHaveClass(/is-open/);
  });

  test('Audit 4: Programmatic WCAG AA Contrast (>= 4.5:1 Dark & Daylight) & Mobile Tap-Target (>= 44px) Audit', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    await bootForUxAudit(page);

    // Activate Cue 2 (rich Mandarin dialogue with tone-colored Pinyin once 120K lexicon hydrates)
    await page.locator('#transcript-panel .transcript-row .replay-btn').nth(1).click();
    await page.waitForSelector('#active-subtitle-dock-slot #subtitle-display .pinyin', { timeout: 10_000 });
    await page.waitForTimeout(160);

    if (isMobile) {
      await page.locator('#active-subtitle-dock-slot .token[data-token]').first().click();
      await page.waitForTimeout(160);
      await expect(page.locator('#mobile-word-sheet')).toHaveClass(/is-open/);
    }

    const contrastTargets = isMobile
      ? [
          { label: 'Dock Hanzi token', selector: '#active-subtitle-dock-slot .token' },
          { label: 'Dock Pinyin', selector: '#active-subtitle-dock-slot .pinyin' },
          { label: 'Dock English', selector: '#active-subtitle-dock-slot .subtitle-translation-text' },
          { label: 'Transcript Hanzi', selector: '#transcript-panel .transcript-row .token' },
          { label: 'Transcript English', selector: '#transcript-panel .transcript-row .transcript-en-line' },
          { label: 'Word Card Hanzi', selector: '#mobile-word-sheet .mobile-word-hanzi' },
          { label: 'Word Card Pinyin', selector: '#mobile-word-sheet .mobile-word-pinyin' },
          { label: 'Word Card Meaning', selector: '#mobile-word-sheet .mobile-word-sheet-top .text-sm' },
          { label: 'Word Card Save Btn', selector: '#mobile-word-sheet [data-quick-save]' },
          { label: 'Bottom Tab Active', selector: '#mobile-tab-bar .mobile-tab-btn[aria-selected="true"]' },
          { label: 'Bottom Tab Inactive', selector: '#mobile-tab-bar .mobile-tab-btn[aria-selected="false"]' },
          { label: 'Top Bar Library Btn', selector: '#btn-focus-library-mobile' },
          { label: 'Top Bar Read Btn', selector: '#btn-open-reading-studio-mobile' }
        ]
      : [
          { label: 'Dock Hanzi token', selector: '#active-subtitle-dock-slot .token' },
          { label: 'Dock Pinyin', selector: '#active-subtitle-dock-slot .pinyin' },
          { label: 'Dock English', selector: '#active-subtitle-dock-slot .subtitle-translation-text' },
          { label: 'Transcript Hanzi', selector: '#transcript-panel .transcript-row .token' },
          { label: 'Transcript English', selector: '#transcript-panel .transcript-row .transcript-en-line' },
          { label: 'Desktop Tab Active', selector: '#tab-bar .workspace-tab-btn[aria-selected="true"]' },
          { label: 'Desktop Tab Inactive', selector: '#tab-bar .workspace-tab-btn[aria-selected="false"]' },
          { label: 'Top Bar Library Btn', selector: '#btn-open-library' }
        ];

    for (const theme of ['dark', 'light'] as const) {
      await page.evaluate((mode) => {
        document.documentElement.classList.toggle('dark', mode === 'dark');
        document.documentElement.setAttribute('data-theme', mode);
      }, theme);
      await page.waitForTimeout(350);

      const results = await measureContrastForSelectors(page, contrastTargets);
      for (const r of results) {
        expect(r.missing, `[${theme}] Missing contrast target ${r.label} (${r.selector})`).not.toBe(true);
        expect(
          r.ratio,
          `[${theme}] WCAG AA contrast failure on ${r.label}: ${r.ratio}:1 (fg=${r.fg}, bg=${r.bg}) < 4.5:1`
        ).toBeGreaterThanOrEqual(4.5);
      }
    }

    // Restore Dark theme for tap-target audit
    await page.evaluate(() => document.documentElement.classList.add('dark'));

    if (!isMobile) return;

    // Mobile >= 44px Tap-Target Audit across every primary control
    const checkTapTargets = async (selectors: Array<{ label: string; selector: string }>) => {
      for (const item of selectors) {
        const box = await page.locator(item.selector).first().boundingBox();
        expect(box, `Missing visible tap target: ${item.label} (${item.selector})`).not.toBeNull();
        expect(
          box!.height,
          `Tap target ${item.label} height ${box!.height.toFixed(1)}px < 44px`
        ).toBeGreaterThanOrEqual(43.5);
        expect(
          box!.width,
          `Tap target ${item.label} width ${box!.width.toFixed(1)}px < 44px`
        ).toBeGreaterThanOrEqual(43.5);
      }
    };

    // Word Card buttons while open
    await checkTapTargets([
      { label: 'Word Card Close', selector: '#mobile-word-sheet [data-quick-dismiss]' },
      { label: 'Word Card Hear', selector: '#mobile-word-sheet [data-quick-speak]' },
      { label: 'Word Card Save', selector: '#mobile-word-sheet [data-quick-save]' },
      { label: 'Word Card Deep Study', selector: '#mobile-word-sheet [data-quick-study]' }
    ]);
    await page.locator('#mobile-word-sheet [data-quick-dismiss]').click();
    await page.waitForTimeout(100);

    // Top bar, Dock, Transport Row & Bottom Tab Bar
    await checkTapTargets([
      { label: 'Top Bar Lesson Switcher', selector: '#btn-open-library-mobile' },
      { label: 'Top Bar Library', selector: '#btn-focus-library-mobile' },
      { label: 'Top Bar Read', selector: '#btn-open-reading-studio-mobile' },
      { label: 'Top Bar Options', selector: '#btn-open-sheet' },
      { label: 'Dock Karaoke Focus', selector: '#btn-dock-karaoke' },
      { label: 'Transport Prev', selector: '#btn-prev-line' },
      { label: 'Transport Play/Pause', selector: '#btn-transport-play' },
      { label: 'Transport Replay', selector: '#btn-replay-line' },
      { label: 'Transport Next', selector: '#btn-next-line' },
      { label: 'Transport View Lock', selector: '#btn-view-lock-cycle' },
      { label: 'Transport Options', selector: '#btn-quick-options' },
      { label: 'Tab Lines', selector: '#mobile-tab-bar .mobile-tab-btn[data-tab="transcript"]' },
      { label: 'Tab Study', selector: '#mobile-tab-bar .mobile-tab-btn[data-tab="word"]' },
      { label: 'Tab Lab', selector: '#mobile-tab-bar .mobile-tab-btn[data-tab="lab"]' },
      { label: 'Tab Review', selector: '#mobile-tab-bar .mobile-tab-btn[data-tab="saved"]' },
      { label: 'Tab Progress', selector: '#mobile-tab-bar .mobile-tab-btn[data-tab="progress"]' }
    ]);

    // Mini-player buttons on Lab tab
    await page.locator('#mobile-tab-bar .mobile-tab-btn[data-tab="lab"]').click();
    await page.waitForTimeout(100);
    await checkTapTargets([
      { label: 'Mini-Player Play', selector: '#btn-mini-play' },
      { label: 'Mini-Player Replay', selector: '#btn-mini-replay' },
      { label: 'Mini-Player Video Expand', selector: '#btn-expand-video' }
    ]);

    // Options sheet & Library close buttons
    await page.locator('#btn-open-sheet').click();
    await page.waitForTimeout(100);
    await checkTapTargets([{ label: 'Options Close', selector: '#btn-close-sheet' }]);
    await page.locator('#btn-close-sheet').click();
    await page.waitForTimeout(100);

    await page.locator('#btn-focus-library-mobile').click();
    await page.waitForTimeout(100);
    await checkTapTargets([{ label: 'Library Close', selector: '#btn-close-library' }]);
    await page.locator('#btn-close-library').click();
  });
});
