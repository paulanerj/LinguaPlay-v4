/**
 * PURPOSE: DOM-based subtitle rendering.
 * WHY THIS EXISTS: Transforms segmented tokens into accessible, color-coded UI elements
 *                  with Simplified/Traditional display support.
 * CONTRACT:
 *   - Input: Subtitle object, savedWords set, optional row class, optional scriptMode.
 *   - Preserves frozen segmentation pipeline: tokenTrie.segment -> segmentationPostProcessor.process -> dictionaryEngine.getEntry.
 */

import { tokenTrie } from './tokenTrie.ts';
import { Subtitle } from './state.ts';
import { segmentationPostProcessor } from './segmentationPostProcessor.ts';
import { getHeatClass, classifyToken } from './frequencyHeatmap.ts';
import { dictionaryEngine, DictEntry } from './dictionaryEngine.ts';
import { formatScriptText, ScriptMode } from './engine/linguisticAnalyzer.ts';
import { mediaCardStore } from './engine/mediaCardStore.ts';

let activeScriptMode: ScriptMode = 'simplified';
let smartPinyinFadeEnabled = false;

export function setRendererScriptMode(mode: ScriptMode) {
  activeScriptMode = mode;
}

export function getRendererScriptMode(): ScriptMode {
  return activeScriptMode;
}

export function setSmartPinyinFade(enabled: boolean) {
  smartPinyinFadeEnabled = enabled;
}

export function getSmartPinyinFade(): boolean {
  return smartPinyinFadeEnabled;
}

function isTokenMastered(token: string): boolean {
  const card = mediaCardStore.getCard(token);
  return Boolean(card && card.fsrs.state === 'review' && card.fsrs.stability >= 3);
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function resolveHskTokenClass(
  token: string,
  entry: DictEntry | null,
  truthStatus: string,
  savedWords: Set<string>
): string {
  if (truthStatus === 'NON_LEXICAL') return '';
  if (savedWords.has(token)) return 'token-hsk2';
  if (entry?.hsk) {
    if (entry.hsk === 1) return 'token-hsk1';
    if (entry.hsk === 2) return 'token-hsk2';
    if (entry.hsk === 3) return 'token-hsk3';
    return 'token-hsk4';
  }
  const level = classifyToken(token, savedWords);
  switch (level) {
    case 'common':
      return 'token-hsk1';
    case 'known':
      return 'token-hsk2';
    case 'mid':
      return 'token-hsk3';
    case 'rare':
      return 'token-hsk4';
    default:
      return 'token-unknown';
  }
}

export function getSubtitleTokens(subtitle: Subtitle): string[] {
  if (subtitle.tokens && subtitle.tokens.length > 0) {
    return subtitle.tokens;
  }
  const rawTokens = tokenTrie.segment(subtitle.text);
  const processed = segmentationPostProcessor.process(rawTokens);
  subtitle.tokens = processed;
  return processed;
}

export function renderSubtitleRow(
  subtitle: Subtitle,
  savedWords: Set<string>,
  extraClass: string = '',
  scriptMode: ScriptMode = activeScriptMode
): string {
  const tokens = getSubtitleTokens(subtitle);
  const isOverlay = extraClass.includes('overlay-active');
  const isTranscript = extraClass.includes('transcript-row');

  const tokenHtml = tokens
    .map((token) => {
      const result = dictionaryEngine.getEntry(token);
      const isNonLexical = result.truthStatus === 'NON_LEXICAL';
      const displayToken = escapeHtml(formatScriptText(token, scriptMode));
      const canonicalToken = escapeHtml(token);

      if (isNonLexical) {
        return `<span class="text-inherit opacity-75">${displayToken}</span>`;
      }

      const isSaved = savedWords.has(token) ? 'saved' : '';
      const heatClass = getHeatClass(token, savedWords);
      const hskClass = resolveHskTokenClass(token, result.entry, result.truthStatus, savedWords);
      const truthClass = `truth-${result.truthStatus.toLowerCase().replace('_', '-')}`;
      const pinyin = result.entry?.pinyin ? escapeHtml(result.entry.pinyin) : '';
      const isPhrase = token.length > 1 ? 'phrase' : '';
      const fadePinyin = smartPinyinFadeEnabled && isTokenMastered(token) ? 'pinyin-faded' : '';

      return `
        <span class="token-container ${fadePinyin}">
          ${isOverlay && pinyin ? `<span class="pinyin" aria-hidden="true">${pinyin}</span>` : ''}
          <span
            class="sub-token token ${hskClass} ${heatClass} ${isSaved} ${truthClass} ${isPhrase}"
            role="button"
            tabindex="0"
            data-token="${canonicalToken}"
            data-start="${subtitle.start}"
          >${displayToken}</span>
        </span>
      `;
    })
    .join('');

  const fullPinyin = tokens
    .map((t) => dictionaryEngine.getEntry(t).entry?.pinyin || '')
    .filter(Boolean)
    .join(' ');

  if (isTranscript) {
    return `
      <div class="subtitle-row ${extraClass}" data-id="${subtitle.id}" data-start="${subtitle.start}" data-end="${subtitle.end}">
        <div class="transcript-meta-col">
          <span class="transcript-timestamp">${formatTimestamp(subtitle.start)}</span>
          <button
            type="button"
            class="replay-btn"
            data-replay-start="${subtitle.start}"
            data-replay-end="${subtitle.end}"
            aria-label="Replay line at ${formatTimestamp(subtitle.start)}"
            title="Replay line"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <polygon points="6 4 20 12 6 20 6 4" />
            </svg>
          </button>
        </div>
        <div class="flex-1 min-w-0">
          <div class="chinese-line">${tokenHtml}</div>
          ${fullPinyin ? `<div class="pinyin-line">${escapeHtml(fullPinyin)}</div>` : ''}
        </div>
      </div>
    `;
  }

  return `
    <div class="subtitle-row ${extraClass}" data-id="${subtitle.id}" data-start="${subtitle.start}" data-end="${subtitle.end}">
      <div class="chinese-line">${tokenHtml}</div>
      ${!isOverlay && fullPinyin ? `<div class="pinyin-line">${escapeHtml(fullPinyin)}</div>` : ''}
    </div>
  `;
}
