/**
 * PURPOSE: Phase 67 (v1.6.0) — Automated E2E Guardrails for Speak-Along Shadowing Coach,
 *          Lazy Chunk Discipline, Single Active Overlay, Auto-Pause/Resume, WCAG AA Contrast
 *          (>= 4.5:1 Dark & Daylight), Mobile >= 44px Touch Targets, and <= 1px Layout Stability.
 */

import { expect, Page, test } from '@playwright/test';

async function bootApp(page: Page, requestedAssets?: string[]) {
  await page.addInitScript(() => {
    window.localStorage.setItem('linguaplay_onboarding_done_v1', '1');
    window.localStorage.removeItem('linguaplay_subtitle_sync_v1');
    window.localStorage.removeItem('linguaplay_theme_v1');
  });

  if (requestedAssets) {
    page.on('request', (req) => {
      requestedAssets.push(req.url());
    });
  }

  await page.route('**/*.mp4*', (route) => route.abort());
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#transcript-panel .transcript-row', { timeout: 20_000 });
  await page.waitForTimeout(220);
}

async function installDeterministicVideoMock(page: Page) {
  await page.evaluate(() => {
    const video = document.querySelector<HTMLVideoElement>('video');
    if (!video) return;
    let fakePaused = true;
    Object.defineProperty(video, 'paused', {
      configurable: true,
      get: () => fakePaused
    });
    video.play = () => {
      fakePaused = false;
      video.dispatchEvent(new Event('play'));
      return Promise.resolve();
    };
    video.pause = () => {
      fakePaused = true;
      video.dispatchEvent(new Event('pause'));
    };
  });
}

async function isVideoPaused(page: Page): Promise<boolean> {
  return page.evaluate(() => document.querySelector<HTMLVideoElement>('video')?.paused ?? true);
}

async function getStableRects(page: Page) {
  return page.evaluate(() => {
    const v = document.getElementById('video-surface')?.getBoundingClientRect();
    const t = document.getElementById('immersion-bar')?.getBoundingClientRect();
    return {
      videoTop: v ? Math.round(v.top * 10) / 10 : 0,
      videoHeight: v ? Math.round(v.height * 10) / 10 : 0,
      transportTop: t ? Math.round(t.top * 10) / 10 : 0
    };
  });
}

async function measureContrast(
  page: Page,
  targets: Array<{ label: string; selector: string }>
): Promise<Array<{ label: string; ratio: number; fg: string; bg: string; missing?: boolean }>> {
  return page.evaluate((items) => {
    const parseRgba = (raw: string): [number, number, number, number] => {
      const m = raw.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
      if (!m) return [0, 0, 0, 0];
      return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
    };
    const composite = (
      fg: [number, number, number, number],
      bg: [number, number, number]
    ): [number, number, number] => {
      const a = fg[3];
      return [
        Math.round(fg[0] * a + bg[0] * (1 - a)),
        Math.round(fg[1] * a + bg[1] * (1 - a)),
        Math.round(fg[2] * a + bg[2] * (1 - a))
      ];
    };
    const luminance = ([r, g, b]: [number, number, number]): number => {
      const chan = [r, g, b].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
    };
    const ratioOf = (a: [number, number, number], b: [number, number, number]) => {
      const l1 = luminance(a);
      const l2 = luminance(b);
      return Number(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2));
    };
    const resolveBg = (el: HTMLElement): [number, number, number] => {
      const layers: Array<[number, number, number, number]> = [];
      let cur: HTMLElement | null = el;
      while (cur) {
        const bg = parseRgba(getComputedStyle(cur).backgroundColor);
        if (bg[3] > 0) {
          layers.unshift(bg);
          if (bg[3] >= 0.999) break;
        }
        cur = cur.parentElement;
      }
      let rgb: [number, number, number] = document.documentElement.classList.contains('dark')
        ? [11, 15, 23]
        : [248, 250, 252];
      for (const layer of layers) rgb = composite(layer, rgb);
      return rgb;
    };

    return items.map((item) => {
      const el = document.querySelector<HTMLElement>(item.selector);
      if (!el) return { label: item.label, ratio: 0, fg: 'missing', bg: 'missing', missing: true };
      const bg = resolveBg(el);
      const fgRgba = parseRgba(getComputedStyle(el).color);
      const fg = composite(fgRgba, bg);
      return {
        label: item.label,
        ratio: ratioOf(fg, bg),
        fg: `rgb(${fg.join(',')})`,
        bg: `rgb(${bg.join(',')})`
      };
    });
  }, targets);
}

test.describe('Phase 67 — Speak-Along Shadowing Coach & Spoken Pinyin Guardrails (v1.6.0)', () => {
  test('Lazy-loads Speak-Along chunk only on first tap, enforces Single Active Overlay, Auto-Pause/Resume, Mock Scoring & <= 1px Jump', async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const requestedUrls: string[] = [];
    await bootApp(page, requestedUrls);
    await installDeterministicVideoMock(page);

    // 1. Cold boot MUST NOT eagerly fetch speakAlongView / speak-along chunks
    expect(
      requestedUrls.some((u) => /speakAlongView|speak-along/i.test(u)),
      'speakAlongView chunk was eagerly loaded on cold boot!'
    ).toBe(false);

    // Activate Cue 2 so Active Subtitle Dock has live Mandarin tokens
    await page.locator('#transcript-panel .transcript-row .replay-btn').nth(1).click();
    await page.waitForSelector('#active-subtitle-dock-slot #subtitle-display .token', { timeout: 10_000 });
    await page.waitForTimeout(150);

    const beforeRects = await getStableRects(page);

    // Install deterministic mocked SpeechInputProvider for headless shadowing test
    await page.evaluate(() => {
      (window as unknown as Record<string, unknown>).__LINGUAPLAY_SPEAK_PROVIDER__ = {
        isRecordingSupported: () => true,
        isRecognitionSupported: () => true,
        start: async (opts?: { onInterimTranscript?: (t: string) => void }) => {
          opts?.onInterimTranscript?.('片名');
        },
        stop: async () => {
          const lineEl = document.querySelectorAll('#speak-along-sheet .speak-syllable-hanzi');
          const chars = Array.from(lineEl).map((n) => n.textContent || '').join('');
          // Return first half matched + omit rest to verify mixed match + retry feedback states
          const partial = chars.slice(0, Math.max(2, Math.ceil(chars.length * 0.6)));
          return {
            recognizedText: partial,
            audioBlob: null,
            audioUrl: 'blob:linguaplay-mock-recording-1',
            pitchScore: 86,
            pitchFeedback: 'Strong Mandarin tone shape match across your spoken pitch curve.',
            recognitionSupported: true,
            micDenied: false,
            fallbackReason: null
          };
        },
        cancel: () => {}
      };
    });

    // 2. Start playback, open Options sheet, then tap Speak-Along -> Single Active Overlay + Auto-Pause
    await page.evaluate(() => document.querySelector<HTMLVideoElement>('video')?.play());
    await page.waitForTimeout(80);
    expect(await isVideoPaused(page)).toBe(false);

    if (isMobile) {
      await page.locator('#btn-open-sheet').click();
      await page.waitForTimeout(100);
      await expect(page.locator('#mobile-sheet')).toHaveClass(/is-open/);
      await page.locator('#btn-close-sheet').click();
      await page.waitForTimeout(80);
    }

    const speakTrigger = page.locator('#btn-dock-speak');
    await expect(speakTrigger).toBeVisible();
    if (isMobile) {
      const triggerBox = await speakTrigger.boundingBox();
      expect(triggerBox!.width).toBeGreaterThanOrEqual(43.5);
      expect(triggerBox!.height).toBeGreaterThanOrEqual(43.5);
    }

    await speakTrigger.click();
    const sheet = page.locator('#speak-along-sheet');
    await expect(sheet).toHaveClass(/is-open/, { timeout: 10_000 });
    expect(await isVideoPaused(page), 'Opening Speak-Along Coach must auto-pause playback').toBe(true);

    // Toggle speed 1.0x -> 0.75x
    const speedBtn = sheet.locator('[data-speak-speed]');
    await expect(speedBtn).toContainText('1.0×');
    await speedBtn.click();
    await expect(speedBtn).toContainText('0.75×');

    // Run mocked Speak -> Stop & Score round
    const recordBtn = sheet.locator('[data-speak-record]');
    await recordBtn.click();
    await expect(recordBtn).toContainText('Stop & Score');
    await recordBtn.click();

    // Verify syllable feedback + clarity percentage + enabled Compare button
    await expect(sheet.locator('[data-speak-feedback="true"]')).toBeVisible();
    const clarityText = (await sheet.locator('[data-speak-clarity]').textContent()) || '';
    expect(clarityText).toMatch(/\d+% Clear/);
    expect(await sheet.locator('[data-syllable-status="match"]').count()).toBeGreaterThan(0);
    await expect(sheet.locator('[data-speak-compare]')).toBeEnabled();

    // 3. Programmatic WCAG AA Contrast (>= 4.5:1) in BOTH Dark Cinema & Daylight
    const contrastTargets = [
      { label: 'Speak Sheet Title', selector: '#speak-along-title' },
      { label: 'Speak Clarity Readout', selector: '#speak-along-sheet [data-speak-clarity]' },
      { label: 'Speak Feedback Summary', selector: '#speak-along-sheet .speak-along-summary' },
      { label: 'Speak Primary Button', selector: '#speak-along-sheet [data-speak-record]' },
      { label: 'Matched Syllable Pinyin', selector: '#speak-along-sheet .speak-syllable-chip.is-match .speak-syllable-pinyin' },
      { label: 'Matched Syllable Hanzi', selector: '#speak-along-sheet .speak-syllable-chip.is-match .speak-syllable-hanzi' }
    ];

    for (const theme of ['dark', 'light'] as const) {
      await page.evaluate((mode) => {
        document.documentElement.classList.toggle('dark', mode === 'dark');
        document.documentElement.setAttribute('data-theme', mode);
      }, theme);
      await page.waitForTimeout(320);

      const results = await measureContrast(page, contrastTargets);
      for (const r of results) {
        expect(r.missing, `[${theme}] Missing contrast target ${r.label}`).not.toBe(true);
        expect(
          r.ratio,
          `[${theme}] WCAG AA failure on ${r.label}: ${r.ratio}:1 (fg=${r.fg}, bg=${r.bg}) < 4.5:1`
        ).toBeGreaterThanOrEqual(4.5);
      }
    }

    // Restore Dark theme & verify >= 44px mobile touch targets on every Speak-Along button
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    if (isMobile) {
      const btnSelectors = [
        '[data-speak-close]',
        '[data-speak-play-native]',
        '[data-speak-speed]',
        '[data-speak-record]',
        '[data-speak-prev]',
        '[data-speak-compare]',
        '[data-speak-next]'
      ];
      for (const sel of btnSelectors) {
        const box = await sheet.locator(sel).boundingBox();
        expect(box, `Missing Speak-Along button ${sel}`).not.toBeNull();
        expect(box!.height, `${sel} height ${box!.height.toFixed(1)}px < 44px`).toBeGreaterThanOrEqual(43.5);
        expect(box!.width, `${sel} width ${box!.width.toFixed(1)}px < 44px`).toBeGreaterThanOrEqual(43.5);
      }
    }

    // 4. Step to Next Line inside sheet without closing
    const metaBefore = await sheet.locator('.speak-along-meta').textContent();
    await sheet.locator('[data-speak-next]').click();
    await page.waitForTimeout(100);
    const metaAfter = await sheet.locator('.speak-along-meta').textContent();
    expect(metaAfter).not.toBe(metaBefore);

    // 5. Close via Escape -> auto-resumes playback & <= 1px Video/Transport jump
    await page.keyboard.press('Escape');
    await page.waitForTimeout(140);
    await expect(sheet).not.toHaveClass(/is-open/);
    expect(await isVideoPaused(page), 'Closing Speak-Along Coach must auto-resume prior playback').toBe(false);

    const afterRects = await getStableRects(page);
    expect(Math.abs(afterRects.videoTop - beforeRects.videoTop)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterRects.videoHeight - beforeRects.videoHeight)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterRects.transportTop - beforeRects.transportTop)).toBeLessThanOrEqual(1);
  });
});
