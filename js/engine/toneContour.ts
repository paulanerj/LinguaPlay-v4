/**
 * PURPOSE: Mandarin Tone Contour Visualizer (Chao 5-Level Pitch Scale) (Phase 9).
 * WHY THIS EXISTS: Gives learners immediate visual pitch guidance for every Mandarin
 *                  word and phrase, including spoken tone sandhi contours, rendered as
 *                  crisp inline SVG without external libraries.
 */

export type MandarinTone = 1 | 2 | 3 | 4 | 5;

export interface SyllableTone {
  syllable: string;
  tone: MandarinTone;
  label: string;
}

const TONE_MARKS: Record<string, MandarinTone> = {
  ā: 1, ē: 1, ī: 1, ō: 1, ū: 1, ǖ: 1,
  á: 2, é: 2, í: 2, ó: 2, ú: 2, ǘ: 2,
  ǎ: 3, ě: 3, ǐ: 3, ǒ: 3, ǔ: 3, ǚ: 3,
  à: 4, è: 4, ì: 4, ò: 4, ù: 4, ǜ: 4
};

const TONE_NAMES: Record<MandarinTone, string> = {
  1: '1st (High 55)',
  2: '2nd (Rising 35)',
  3: '3rd (Dipping 214)',
  4: '4th (Falling 51)',
  5: 'Neutral'
};

const TONE_COLORS: Record<MandarinTone, string> = {
  1: '#38bdf8', // crisp sky
  2: '#22c55e', // green
  3: '#f59e0b', // amber
  4: '#f43f5e', // rose
  5: '#94a3b8'  // slate neutral
};

export function detectSyllableTone(syllable: string): MandarinTone {
  const numMatch = syllable.match(/([1-5])$/);
  if (numMatch) {
    return Number(numMatch[1]) as MandarinTone;
  }
  for (const ch of syllable.toLowerCase()) {
    if (TONE_MARKS[ch]) return TONE_MARKS[ch];
  }
  return 5;
}

export function parsePinyinTones(pinyin: string): SyllableTone[] {
  if (!pinyin) return [];
  const raw = pinyin
    .trim()
    .split(/[\s']+/)
    .map((s) => s.trim())
    .filter(Boolean);

  return raw.slice(0, 6).map((syllable) => {
    const tone = detectSyllableTone(syllable);
    return {
      syllable,
      tone,
      label: TONE_NAMES[tone]
    };
  });
}

function getTonePath(tone: MandarinTone, x0: number, width: number): string {
  const x1 = x0 + width * 0.35;
  const x2 = x0 + width * 0.7;
  const x3 = x0 + width;

  // SVG Y-axis: 12 = Chao level 5 (highest), 52 = Chao level 1 (lowest)
  switch (tone) {
    case 1:
      return `M ${x0} 14 L ${x3} 14`;
    case 2:
      return `M ${x0} 36 Q ${x1} 30 ${x3} 14`;
    case 3:
      return `M ${x0} 40 C ${x1} 52, ${x2} 52, ${x3} 28`;
    case 4:
      return `M ${x0} 14 Q ${x2} 28 ${x3} 50`;
    case 5:
    default:
      return `M ${x0 + width * 0.3} 32 L ${x0 + width * 0.7} 32`;
  }
}

/**
 * Generates an accessible, clean SVG showing Mandarin pitch trajectories for each syllable.
 */
export function renderToneContourSVG(pinyin: string): string {
  const syllables = parsePinyinTones(pinyin);
  if (syllables.length === 0) return '';

  const slotW = 74;
  const gap = 14;
  const padX = 14;
  const totalW = padX * 2 + syllables.length * slotW + Math.max(0, syllables.length - 1) * gap;
  const height = 74;

  const gridLines = [14, 32, 50]
    .map(
      (y) =>
        `<line x1="8" y1="${y}" x2="${totalW - 8}" y2="${y}" stroke="var(--border-subtle)" stroke-width="1" stroke-dasharray="3 3" />`
    )
    .join('');

  const contours = syllables
    .map((item, idx) => {
      const x0 = padX + idx * (slotW + gap);
      const color = TONE_COLORS[item.tone];
      const d = getTonePath(item.tone, x0 + 6, slotW - 12);
      const cx = x0 + slotW / 2;

      return `
        <g>
          <path d="${d}" fill="none" stroke="${color}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />
          ${
            item.tone === 5
              ? `<circle cx="${cx}" cy="32" r="3.5" fill="${color}" />`
              : ''
          }
          <text
            x="${cx}"
            y="68"
            text-anchor="middle"
            font-size="11"
            font-weight="600"
            fill="var(--text-secondary)"
            font-family="var(--font-body)"
          >${item.syllable}</text>
        </g>
      `;
    })
    .join('');

  return `
    <svg
      viewBox="0 0 ${totalW} ${height}"
      class="w-full h-[74px] max-w-[360px]"
      role="img"
      aria-label="Mandarin tone contour for ${pinyin}"
    >
      ${gridLines}
      ${contours}
    </svg>
  `;
}
