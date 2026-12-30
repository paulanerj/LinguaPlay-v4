#!/usr/bin/env node
/**
 * PURPOSE: Phase 64 — Manifest V3 Companion Extension Bundler (`npm run build:extension`).
 * WHY THIS EXISTS: Compiles `extensions/linguaplay-companion/src/content.ts` and `popup.ts` into
 *                  isolated IIFE bundles in `dist-extension/`, generates a compact packaged Mandarin
 *                  CC-CEDICT + HSK 1–6 lexicon (`dist-extension/data/lexicon-compact.json`), creates
 *                  crisp valid PNG extension icons (16/48/128), and validates Manifest V3 output.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { build as viteBuild } from 'vite';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const EXT_SRC = path.join(ROOT, 'extensions', 'linguaplay-companion');
const OUT_DIR = path.join(ROOT, 'dist-extension');

const TONE_MARKS = {
  a: ['ā', 'á', 'ǎ', 'à', 'a'],
  e: ['ē', 'é', 'ě', 'è', 'e'],
  i: ['ī', 'í', 'ǐ', 'ì', 'i'],
  o: ['ō', 'ó', 'ǒ', 'ò', 'o'],
  u: ['ū', 'ú', 'ǔ', 'ù', 'u'],
  v: ['ǖ', 'ǘ', 'ǚ', 'ǜ', 'ü'],
  ü: ['ǖ', 'ǘ', 'ǚ', 'ǜ', 'ü']
};

function convertPinyin(raw) {
  if (!raw) return '';
  return String(raw)
    .split(' ')
    .map((syl) => {
      const m = syl.match(/^([a-zA-Züv]+)(\d)$/);
      if (!m) return syl.replace(/v/g, 'ü');
      let [, letters, toneStr] = m;
      const tone = Number(toneStr);
      letters = letters.replace(/v/g, 'ü');
      if (tone < 1 || tone > 5) return letters;
      let target = '';
      if (letters.includes('a')) target = 'a';
      else if (letters.includes('e')) target = 'e';
      else if (letters.includes('ou')) target = 'o';
      else {
        const vowels = letters.match(/[aeiouü]/g);
        if (vowels) target = vowels[vowels.length - 1];
      }
      return target ? letters.replace(target, TONE_MARKS[target][tone - 1]) : letters;
    })
    .join(' ');
}

function loadHskLevelMap() {
  const hskMap = new Map();
  const hskFile = path.join(ROOT, 'js', 'engine', 'hskBands.ts');
  if (!fs.existsSync(hskFile)) return hskMap;
  const src = fs.readFileSync(hskFile, 'utf8');
  const levelRegex = /(\d)\s*:\s*\[([^\]]+)\]/g;
  let match;
  while ((match = levelRegex.exec(src)) !== null) {
    const lvl = Number(match[1]);
    if (lvl < 1 || lvl > 6) continue;
    const words = match[2].match(/['"]([\u3400-\u9fff]+)['"]/g) || [];
    for (const raw of words) {
      const clean = raw.slice(1, -1);
      if (!hskMap.has(clean)) hskMap.set(clean, lvl);
    }
  }
  return hskMap;
}

function buildCompactLexicon(outPath) {
  const cedict = require('cedict-json');
  const hskMap = loadHskLevelMap();
  const hanziOnlyRe = /^[\u3400-\u9fff]{1,4}$/;
  const lexicon = {};

  // Pass 1: all HSK 1–6 words + 1–2 character core Mandarin vocabulary
  for (const entry of cedict) {
    const simp = entry.simplified;
    if (!simp || !hanziOnlyRe.test(simp)) continue;
    const hsk = hskMap.get(simp);
    if (!hsk && simp.length > 2) continue;

    const py = convertPinyin(entry.pinyin);
    const meaning = (entry.english || [])
      .filter((m) => !/^variant of|^old variant|^surname\s/i.test(m))
      .slice(0, 3)
      .join('; ')
      .slice(0, 120);
    if (!meaning) continue;

    if (!lexicon[simp]) {
      lexicon[simp] = hsk ? [py, meaning, hsk] : [py, meaning];
    }
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(lexicon));
  return Object.keys(lexicon).length;
}

// Pure-Node CRC32 + PNG generator for crisp branded icons (16, 48, 128)
const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function generateBrandPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const radius = size * 0.22;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      // Rounded-square alpha check
      const dx = Math.max(radius - x, 0, x - (size - 1 - radius));
      const dy = Math.max(radius - y, 0, y - (size - 1 - radius));
      const inBox = dx * dx + dy * dy <= radius * radius;
      if (!inBox) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      // Deep studio indigo-to-blue gradient background
      const t = (x + y) / (2 * size);
      let r = Math.round(15 + t * 24);
      let g = Math.round(23 + t * 76);
      let b = Math.round(42 + t * 193);

      // Clean white "play + subtitle bar" glyph in center
      const nx = x / size;
      const ny = y / size;
      const inPlayTriangle =
        nx >= 0.34 &&
        nx <= 0.72 &&
        ny >= 0.24 + (nx - 0.34) * 0.62 &&
        ny <= 0.71 - (nx - 0.34) * 0.62;
      const inSubtitleBar = nx >= 0.24 && nx <= 0.76 && ny >= 0.77 && ny <= 0.84;

      if (inPlayTriangle || inSubtitleBar) {
        r = 248;
        g = 250;
        b = 252;
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

async function bundleEntry(entryFile, outFileName, globalName) {
  await viteBuild({
    configFile: false,
    publicDir: false,
    logLevel: 'silent',
    build: {
      outDir: OUT_DIR,
      emptyOutDir: false,
      sourcemap: false,
      minify: 'esbuild',
      target: 'es2022',
      lib: {
        entry: path.join(EXT_SRC, 'src', entryFile),
        name: globalName,
        formats: ['iife'],
        fileName: () => outFileName
      }
    }
  });
}

async function main() {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT_DIR, 'icons'), { recursive: true });
  fs.mkdirSync(path.join(OUT_DIR, 'data'), { recursive: true });

  // 1. Compile content script and popup script into standalone IIFE bundles
  await bundleEntry('content.ts', 'content.js', 'LinguaPlayCompanionContent');
  await bundleEntry('popup.ts', 'popup.js', 'LinguaPlayCompanionPopup');

  // 2. Copy manifest & popup UI assets
  const manifestSrc = path.join(EXT_SRC, 'manifest.json');
  const manifestRaw = fs.readFileSync(manifestSrc, 'utf8');
  const manifestJson = JSON.parse(manifestRaw);
  if (manifestJson.manifest_version !== 3) {
    throw new Error('Extension manifest.json must use manifest_version: 3.');
  }
  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifestJson, null, 2));
  fs.copyFileSync(path.join(EXT_SRC, 'popup.html'), path.join(OUT_DIR, 'popup.html'));
  fs.copyFileSync(path.join(EXT_SRC, 'popup.css'), path.join(OUT_DIR, 'popup.css'));

  // 3. Generate valid PNG extension icons (16, 48, 128)
  for (const size of [16, 48, 128]) {
    fs.writeFileSync(path.join(OUT_DIR, 'icons', `icon-${size}.png`), generateBrandPng(size));
  }

  // 4. Build compact packaged Mandarin lexicon from LinguaPlay's CC-CEDICT + HSK pipeline
  const lexiconPath = path.join(OUT_DIR, 'data', 'lexicon-compact.json');
  const entryCount = buildCompactLexicon(lexiconPath);

  // 5. Report exact output files and sizes
  const listFiles = (dir, prefix = '') => {
    const out = [];
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name);
      const rel = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.isDirectory()) out.push(...listFiles(full, rel));
      else out.push({ rel, bytes: fs.statSync(full).size });
    }
    return out;
  };

  const outputs = listFiles(OUT_DIR).sort((a, b) => a.rel.localeCompare(b.rel));
  console.log(`\nLinguaPlay Companion Extension built to dist-extension/ (Manifest V3, ${entryCount.toLocaleString()} compact lexicon entries):`);
  for (const f of outputs) {
    console.log(`  dist-extension/${f.rel.padEnd(32)} ${(f.bytes / 1024).toFixed(2)} kB`);
  }
}

main().catch((err) => {
  console.error('Extension build failed:', err);
  process.exit(1);
});
