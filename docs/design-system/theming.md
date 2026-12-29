# Theming

The entire design system is re-themeable by overriding `:root` variables. No component code changes are needed.

### How it works

1. Theme files live in `src/web/style/themes/` (e.g. `paper.css`, `noir.css`, `eink.css`).
2. Each theme scopes overrides to a data attribute selector: `:root[data-theme="theme-name"]`.
3. To activate a theme, set `data-theme` on the root `<html>` element and import the theme CSS file after the token imports.
4. Themes can override any combination of `--C-*`, `--MOTION-*`, `--OVERLAY-*`, `--MEDIA-*`, `--RADIUS-*`, `--SHADOW-*`, `--DURATION-*`, and font variables.
5. Each theme declares `color-scheme: light` or `color-scheme: dark` so native browser UI (scrollbars, form controls, selection highlights) matches the theme's palette.

### FOUC prevention

The saved theme is restored before the first paint via a blocking inline `<script>` in the `<head>` of `src/web/index.html`. This script reads `localStorage('theme')` and sets `data-theme` on `<html>` synchronously — before any CSS or module scripts load. This prevents a Flash of Unstyled Content (FOUC) when a non-default theme is active.

> **Keep in sync:** The inline script hardcodes the list of valid theme names. When adding or removing a theme, update the array in the inline script to match the `THEMES` constant in `src/shared/types/theme.ts`. `use-theme.test.tsx` fails if the two differ.

### Self-hosted fonts

All theme fonts are self-hosted as woff2 files in `src/web/fonts/`, with `@font-face` declarations in `src/web/style/fonts.css`. This eliminates external requests to Google Fonts and improves first-paint performance. To regenerate fonts after adding a new theme, run `bun run scripts/download-fonts.ts`.

### Token categories by "feel"

| Category       | Variables                                          | What it controls       |
| -------------- | -------------------------------------------------- | ---------------------- |
| **Look**       | `--C-*` (colors), `--SHADOW-*`, `--RADIUS-*`       | Brand identity         |
| **Feel**       | `--MOTION-*` (durations, easing, distances, scale) | Personality and weight |
| **Atmosphere** | `--OVERLAY-*` (scrims, blurs, gradients)           | Mood and depth         |

### Creating a new theme

1. Create a new CSS file in `src/web/style/themes/` (e.g. `my-theme.css`).
2. Define all overrides under `:root[data-theme="my-theme"]`, starting with `color-scheme`:

```css
:root[data-theme="my-theme"] {
  /* Color scheme — tells the browser whether this is a light or dark theme.
     Controls native UI: scrollbars, form controls, selection highlights. */
  color-scheme: light; /* or "dark" for dark-themed themes */

  /* Fonts */
  --DEFAULT-FONT: "Your Body Font", sans-serif;
  --HEADING-FONT: "Your Heading Font", serif;
  --HEADING-LETTER-SPACING: -0.01em;
  --HEADING-TEXT-TRANSFORM: none;

  /* Brand colors (use OKLCH for perceptually uniform color manipulation) */
  --C-PRIMARY: oklch(L C H);
  --C-PRIMARY-HOVER: oklch(L C H);
  --C-PRIMARY-ACTIVE: oklch(L C H);
  --C-SECONDARY: oklch(L C H);
  --C-SECONDARY-HOVER: oklch(L C H);
  --C-ACCENT: oklch(L C H);
  --C-ACCENT-HOVER: oklch(L C H);

  /* Surface colors */
  --C-SURFACE-0: oklch(L C H);
  --C-SURFACE-1: oklch(L C H);
  --C-SURFACE-2: oklch(L C H);
  --C-SURFACE-3: oklch(L C H);

  /* Text colors */
  --C-TEXT-PRIMARY: oklch(L C H);
  --C-TEXT-SECONDARY: oklch(L C H);
  --C-TEXT-MUTED: oklch(L C H);
  --C-TEXT-INVERSE: oklch(L C H);
  --C-TEXT-ON-PRIMARY: oklch(L C H);
  --C-TEXT-ON-ACCENT: oklch(L C H);

  /* Border colors */
  --C-BORDER-DEFAULT: oklch(L C H);
  --C-BORDER-STRONG: oklch(L C H);
  --C-BORDER-FOCUS: oklch(L C H);

  /* Radius */
  --RADIUS-SM: ...;
  --RADIUS-MD: ...;
  --RADIUS-LG: ...;
  --RADIUS-XL: ...;

  /* Shadows */
  --SHADOW-SM: ...;
  --SHADOW-MD: ...;
  --SHADOW-LG: ...;

  /* Motion */
  --MOTION-DURATION-ENTER: ...;
  --MOTION-EASE-ENTER: ...;
  /* ... */

  /* Overlay */
  --OVERLAY-SCRIM-COLOR: ...;
  --OVERLAY-GRADIENT-START: ...;
  --OVERLAY-GRADIENT-END: ...;
}
```

3. Import the theme file in `src/web/style/themes/index.css`.
4. Add the theme name to the `THEMES` array in `src/shared/types/theme.ts` **and** to the inline script in `src/web/index.html`.
5. Add its label, swatch and palette to `src/web/lib/theme-constants.ts` (the records are typed, so `bun run typecheck` names any you miss).
6. Set `data-theme="my-theme"` on the `<html>` element.

### Still themes (no motion)

A theme listed in `STILL_THEMES` (`src/web/lib/theme-constants.ts`) turns off JS-driven motion: `usePrefersReducedMotion()` returns `true` under it, exactly as it does for the OS reduced-motion setting, so count-ups, tab indicators, stagger, parallax and presence animations all take their reduced-motion path. The theme's CSS must also end CSS motion itself; `eink.css` does this with a block that caps every animation and transition at `0.01ms` with one iteration (not `none`, so `animationend`/`transitionend` handlers still fire) and zeroes view-transition durations.

Don't make a theme still by zeroing `--MOTION-DURATION-*` alone: `StatCard` reads `--MOTION-DURATION-SHIFT` with `parseFloat(...) || 400`, so `0ms` falls back to 400ms.

---

## Built-in Themes

The full list is `THEMES` in `src/shared/types/theme.ts`; menu labels are in `src/web/lib/theme-constants.ts`, and each theme file opens with a comment describing its look.

### Default (no theme attribute)

The base light theme (`color-scheme: light`). Clean, neutral slate/gray palette. Standard border radii and shadows. Moderate animation timing. Suitable for general-purpose applications.

### E-ink (`data-theme="eink"`)

**File:** `src/web/style/themes/eink.css`

For e-paper readers (mono and colour), where every screen change is a panel refresh, faint greys and hairlines vanish, and colour shows muted (`color-scheme: light`). A still theme (see above).

| Aspect        | Details                                                                                                                                                                                                                 |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Fonts**     | Bitter (headings), Atkinson Hyperlegible (body), Fira Code (mono)                                                                                                                                                       |
| **Colors**    | White paper, near-black ink primary, one deep blue accent; status colours deep enough to read as text on white. Every text colour is at least 4.5:1 on surfaces 0–2 (muted text 7.4:1 on white)                         |
| **Borders**   | Dark solid lines (`--C-BORDER-DEFAULT` 10.9:1 on white)                                                                                                                                                                 |
| **Shadows**   | None, except `--SHADOW-LG`, a 1px ink ring, so floating layers (dropdowns, popovers, toasts, the mobile drawer) get a doubled frame. Dialogs get an extra 1px border                                                    |
| **Overlay**   | No scrim, no blur: a grey veil is a full-panel refresh                                                                                                                                                                  |
| **Motion**    | None, CSS or JS. No hover lift or scale                                                                                                                                                                                 |
| **Overrides** | Flat white app shell and sidebar (a gradient bands on e-paper); label chips show ink text with the label colour as a solid edge instead of pale tinted text; `.hover-reveal` controls are fully opaque on touch screens |
