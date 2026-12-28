# Deploying LinguaPlay to Vercel + Firebase Auth & iOS Safari PWA

This 4-step launch checklist takes LinguaPlay from repository to standalone production HTTPS on **Vercel** with working **Google Cloud Sync** and native **iPhone Safari Home Screen PWA** support.

---

## Step 1 — Push Repository to GitHub
1. Ensure all local checks pass:
   ```bash
   npm run lint && npx eslint firestore.rules && npm run build && npm test && npm run test:e2e
   ```
2. Commit and push to your GitHub repository (`main` branch).
   - Verify `vercel.json`, `public/data/catalog.json`, `public/data/subtitles/*.srt`, `public/posters/*`, and `firebase-applet-config.json` are included.
   - Verify `.env` and `.cache/` are **not** committed (no server secrets are required for the static production SPA).

---

## Step 2 — Import & Deploy on Vercel
1. Open [vercel.com/new](https://vercel.com/new) and import your GitHub repository.
2. Vercel auto-detects `vercel.json` and automatically deploys `api/youtube-inspect.ts` as a zero-secret stateless serverless function (`/api/youtube-inspect?v=<id>`) alongside the static Vite PWA:
   - **Framework Preset:** `Vite`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
3. Click **Deploy** and note your production domain (e.g. `https://linguaplay.vercel.app` or your custom domain).
   - Once deployed on Vercel, **Library → + Create → YouTube** automatically fetches available Mandarin captions (preferring manual tracks over auto-ASR, plus optional English pairing) with zero extra env vars or API keys required.
4. Quick header & API sanity check after deploy:
   - `curl -I https://<your-domain>/data/subtitles/street_angel.srt` → `HTTP/2 200`, `content-type: text/plain; charset=utf-8` (never `text/html`).
   - `curl -I https://<your-domain>/sw.js` → `cache-control: public, max-age=0, must-revalidate`.
   - `curl -I https://<your-domain>/manifest.webmanifest` → `content-type: application/manifest+json; charset=utf-8`.
   - `curl -s "https://<your-domain>/api/youtube-inspect?v=PcergOJuC1M" | head -c 200` → `HTTP/2 200`, `content-type: application/json; charset=utf-8` (`"ok":true`), and `?v=invalid` returns `400`.

---

## Step 3 — Authorize Your Vercel Domain in Firebase Console
Google Sign-In (`signInWithPopup`) requires your production domain to be allowlisted in Firebase Authentication:

1. Open [Firebase Console](https://console.firebase.google.com/) and select project **`language-transform-application`**.
2. Go to **Authentication → Settings → Authorized domains**.
3. Click **Add domain** and add your production Vercel domain (e.g. `<your-app>.vercel.app`, plus your custom domain if configured).
   - *Note:* Firebase does not allow wildcard `*.vercel.app` entries; add the exact production domain (and any fixed preview domain you test on).
4. Confirm Firestore rules are deployed (`firestore.rules` targeting database `ai-studio-linguaplay-3945068f-f54d-4d29-9ad5-0b7967531c85`).

---

## Step 4 — iPhone Safari "Add to Home Screen" & 2-Device Sync Smoke Test
1. **Install on iPhone:**
   - Open `https://<your-domain>` in **iPhone Safari** (not Chrome).
   - Tap the **Share** button → **Add to Home Screen** → **Add**.
   - Launch **LinguaPlay** from your Home Screen icon.
2. **Standalone Ergonomics Check:**
   - Verify full-screen standalone launch (no Safari URL bar), clean top status bar clearance under the Dynamic Island / notch, and zero home-indicator overlap on the bottom 5-tab bar.
   - Tap the active film title on the video player HUD → confirm the **Classic Chinese Cinema** poster shelf opens immediately above the fold and switching films triggers zero video jump.
3. **2-Device Cloud Sync Smoke Test:**
   - On **Desktop**, open `Progress → Cloud Sync`, click **Sign in with Google**, mark 2 words as Known and change the Daily Review Goal to `30`.
   - On **iPhone PWA**, open `Progress → Cloud Sync`, sign in with the same Google account, and confirm the Daily Review Goal (`30`) and Known word count sync automatically within a few seconds.
   - Toggle Airplane Mode on iPhone and confirm previously opened subtitles and any `Save Offline` lessons continue studying offline cleanly.
