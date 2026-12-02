# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

- `npm run dev` — Start Vite dev server with HMR
- `npm run build` — Production build to `dist/`
- `npm run lint` — Run ESLint
- `npm run preview` — Preview production build locally

## Architecture

Miriam is a menstrual cycle tracking and guidance app. It's a single-page React app (React 19) built with Vite and styled with Tailwind CSS v4 (via `@tailwindcss/vite` plugin). The font is Lexend (loaded via Google Fonts in `index.html`).

**The entire app lives in one file: `src/MiriamApp.jsx` (~2100 lines).** This single component (`CycleApp`) contains all state, logic, data, and UI views. There is no routing library, backend, or external API — navigation is handled via `currentView` state (`'today'`, `'cycle'`, `'learn'`, `'me'`, `'about'`).

### Data & State

- All user data is persisted in `localStorage` under the key `cycleAppData`
- State shape: `{ profile, periodHistory }`. `periodHistory` is a chronological list of `{ start, end, cycleLength }`; averages in `profile` are recalculated from it when periods are logged (`recalculateProfile`). Older saved data may still contain unused `dailyLogs` / `personalPatterns`
- Miriam is a cycle *reference*, not a daily tracker: the Today tab's "How are you today?" check-in adjusts guidance but is never saved
- No authentication or server — privacy-first, everything stays on-device

### Key Concepts

- **Cycle phases**: Menstrual, Follicular, Ovulatory, Early Luteal, Late Luteal — calculated from last period start date and average cycle length
- **Phase calculation** (`calculatePhase`): Computes current cycle day and maps it to a phase with associated color gradient
- **Guidance system** (`getGuidance`): Returns phase-specific advice (training, nutrition, energy, fasting) that adjusts based on the unsaved check-in (low sleep, stress, low energy, low mood)
- **Phase guides** (`phaseGuides`): Detailed educational content for each phase shown in the Learn tab. Section `summary`/`details` must reflect current research and clinical guidance (say when evidence is limited or mixed); TCM/Ayurveda content goes only in a section's `traditional` field, which renders under a "Traditional perspectives" label. Red-flag symptoms go in `seeADoctor`; general ones in `GENERAL_DOCTOR_SIGNS`; references in `SOURCES` (shown on the About page)
- **Cycle status** (`getCycleStatus`): `on-track`, `late` (up to `MAX_DAYS_LATE` past the predicted cycle; stays Late Luteal) or `estimated` (no period logged for longer; rolls forward and is labelled as an estimate)

### Views (all inline components in MiriamApp.jsx)

- **Onboarding**: Multi-step flow (Welcome → Period Start → Period End → Cycle Length → Hormonal Contraception) — shown when no `userData` exists
- **TodayView**: Current phase and cycle day, period started/ended buttons (`PeriodTracker`), check-in, and guidance
- **CycleView**: Visual cycle overview
- **LearnView / PhaseGuideView**: Educational content about each cycle phase
- **MeView**: Period history, profile editing (incl. hormonal contraception), data export/import, reset
- **AboutView**: Project information

### Entry Point

`main.jsx` → `App.jsx` → `MiriamApp.jsx` (the `CycleApp` component)

## Planned Features

See `ROADMAP.md` for features deferred to later iterations (e.g. irregular cycle support).

## Style Conventions

- Tailwind utility classes used extensively inline (no separate component CSS needed)
- Color palette: indigo/purple gradients for primary UI, orange for CTAs and ovulatory phase
- All views use `fontFamily: 'Lexend, sans-serif'` inline style
- Mobile-first design with fixed bottom navigation bar (`BottomNav`)
- ESLint configured to ignore unused vars matching `^[A-Z_]` pattern
