# LinguaPlay Companion Extension (Manifest V3)

Bring LinguaPlay's interactive Mandarin tokenization, tone-colored Pinyin, instant CC-CEDICT lookup, Auto-Pause on Hover, and 1-tap FSRS flashcard capture directly onto **20+ streaming sites**—while strictly respecting DRM and privacy.

## Install in Chrome or Edge (3 Steps)

1. **Build the extension bundle** from the LinguaPlay workspace root:
   ```bash
   npm run build:extension
   ```
   This creates the load-ready Manifest V3 folder at `dist-extension/`.
2. **Open Chrome or Edge Extensions:**
   - Chrome: navigate to `chrome://extensions`
   - Edge: navigate to `edge://extensions`
   - Enable **Developer mode** (top-right toggle).
3. **Click "Load unpacked"** and select the `dist-extension/` folder.

## Supported Streaming Platforms (20 Dedicated + Universal HTML5 Fallback)

- **Tier 1 Dedicated Adapters (20):** Netflix, Disney+, Rakuten Viki, iQIYI, Bilibili, Bilibili.tv, YouTube, WeTV (Tencent Video), Youku, Amazon Prime Video, Apple TV+, MangoTV, Crunchyroll, Viu, Plex, Jellyfin, TED, Coursera, Vimeo, DramaBox.
- **Tier 2 Universal HTML5 Fallback:** Automatically activates on any other page with an HTML5 `<video>` element exposing Chinese `textTracks` (`cuechange`).

## Study Shortcuts on Streaming Players

- **`A`** — Repeat the current subtitle cue
- **`S`** — Cycle Pinyin display (`Always` → `Hover` → `Off`)
- **`E`** — Capture the active word & sentence to your LinguaPlay FSRS sync queue
- **`Space`** — Play / Pause video when paused by hover

## Syncing Captured Cards to LinguaPlay PWA

1. Click the **LinguaPlay Companion** icon in your browser toolbar.
2. Confirm your **LinguaPlay App URL** (defaults to `http://localhost:3000` or your deployed Vercel URL).
3. Click **Sync to LinguaPlay App** to transfer your queued cards via a sanitized `#lp-import=` handoff directly into your FSRS deck (or use **Export JSON** for offline backup).

## Privacy & DRM Compliance

LinguaPlay Companion operates strictly as a **read-only DOM/WebVTT subtitle observer** mounted inside an isolated Shadow DOM on your own authenticated browser tab. It never decrypts, records, proxies, or downloads protected media streams, and requires only `storage` and `activeTab` permissions.
