# LinguaPlay UI Contract — Version 2 (Responsive Commercial Studio)

**Status:** Active Architectural Contract  
**Scope:** Responsive Web Application (Desktop, Tablet, Phone)  
**Core Invariant:** Preserves RC-1 Runtime Laws (`CONSTITUTION.md`) without mutating core engines.

---

## 1. Layout Freeze Boundary

LinguaPlay is partitioned into two strictly isolated zones:

### Zone 1 — Learning Core (Immutable Immersion Surface)
Always visible and never altered by workspace tab switches:
1. **Top Bar (`#controls-bar`)** — Single-row studio bar (`56px` desktop, `52px` tablet, `48px` phone).
2. **Video Surface (`#video-surface`)** — Primary `<video>` player with measured-scrim **Subtitle Overlay (`#subtitle-display`)** rendering clickable, color-coded HSK/heatmap tokens.
3. **Word Meaning Strip (`#quick-word-panel`)** — Concise readout of the active tapped word (Chinese word, pinyin, primary English gloss, inline metadata, Pronounce & Save actions).
4. **Sentence Meaning Strip (`#sentence-panel`)** — Active subtitle translation with Natural/Literal switch, Sentence TTS, and Replay Line controls.

### Zone 2 — Study Workspace (`#study-workspace`)
Controlled exclusively by `#tab-bar` (desktop/tablet) and `#mobile-tab-bar` (phone thumb zone). Switching tabs ONLY updates `#tab-content`:
- **Transcript** — Interactive synchronized subtitle feed with timestamps, clickable color-coded tokens, replay triggers, and smart auto-scroll.
- **Word Study** — Deep word analysis, inline metadata, contextual examples from media, Phrase Explorer, Pronunciation Practice (Record & Compare), and Guided Review prompts.
- **Sentence Lab** — Tactile drag-and-drop token reordering sandbox, SVO structure highlighting, shuffle/reset, TTS, and movie line replay.
- **Saved** — Saved vocabulary deck and active review queue overview.
- **Dev** *(conditional)* — Shown only when Developer Mode is enabled; keeps all internal diagnostics out of the learner interface.

---

## 2. Responsive Breakpoint Architecture

| Viewport | Breakpoint | Layout Geometry |
|---|---|---|
| **Desktop & Landscape Tablet** | `>= 900px` | Two-column Studio Split: Learning Core on left (`flex-1`), Study Workspace on right (`380px–440px` rail) with independent internal scrolling. |
| **Portrait Tablet** | `768px – 899px` | Vertical Two-Zone Studio: `aspect-video` Video + compact Meaning Strips above; full-width tabbed Study Workspace below. |
| **Phone** | `< 768px` | Native Touch Ergonomics: Compact `48px` top bar, slide-up Media & Options Bottom Sheet, `16:9` Video Surface, compact combined Meaning Strip, flexible middle Workspace, and fixed `56px` Bottom Thumb Tab Bar (`<= 15%` combined sticky viewport height, `>= 44px` touch hitboxes). |

### View Modes
- **Cinema (`mode-cinema`)**: Hides Study Workspace so Video Surface + Subtitle Overlay expand cleanly across the full viewport.
- **Study (`mode-study`)**: Balanced video immersion + Study Workspace focused on Transcript and quick lookups.
- **Intensive (`mode-intensive`)**: Full Learning Core + active Study Workspace with automatic Word Study focus when inspecting vocabulary.

---

## 3. Design System Tokens

- **Typography**: `Plus Jakarta Sans` (display/brand/headings), `DM Sans` + `Noto Sans SC` (UI & Mandarin Hanzi), `JetBrains Mono` (`tabular-nums` for timestamps and glosses).
- **Dual Theme**: Semantic CSS variables (`:root` Daylight Study Theme & `.dark` Studio Cinema Theme) wired via `@custom-variant dark` with zero `!important` inversion overrides.
- **Token Color Coding**: Unified `.sub-token` + `.token-hsk1..4` / `.token-unknown` classes across both Subtitle Overlay and Transcript, calibrated for WCAG AA contrast in both themes.
- **Accessibility**: Visible `:focus-visible` focus rings, ARIA tablist keyboard navigation (`ArrowLeft`/`ArrowRight`/`Home`/`End`), `prefers-reduced-motion` compliance, and `>= 44px` mobile touch targets.
