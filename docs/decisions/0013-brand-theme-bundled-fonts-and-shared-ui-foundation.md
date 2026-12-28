# ADR 0013: Brand Theme, Bundled Fonts, and Shared UI Foundation

- Status: Accepted
- Date: 2026-12-28

## Context

New Studio screens need one visual foundation with brand colours, light/dark
themes, local fonts, a single English text catalogue, and small shared UI
primitives. Existing screens must keep their flows while adopting the shared
tokens.

## Decision

- `apps/desktop/web/src/styles/tokens.css` is the single source of truth for
  colour tokens. `:root` holds the dark table and `:root[data-theme="light"]`
  holds the light table (including the darker readable light `mine` `#356A07`
  and `info` `#2A5CB2`). `--acid` is the primary action background in both
  themes with `--acid-ink` dark text; existing feature CSS consumes the same
  tokens instead of hard-coded palette values.
- Theme preference is `system` (default), `dark`, or `light`, persisted in
  `localStorage` under `parametron-studio:theme`; `system` resolves via
  `prefers-color-scheme` and follows live changes. `data-theme` and
  `color-scheme` are set on the root element before first paint by the normal
  non-module `public/theme-init.js` loaded from `index.html` `<head>` before CSS
  and module scripts (avoiding a dark first-frame flash), with React
  `useTheme` keeping it updated.
- Space Grotesk (variable 300–700 latin/latin-ext) and Space Mono (latin and
  latin-ext, covering Turkish ğ/ş/İ/Ğ/Ş) woff2 files are bundled with their OFL licence texts under
  `src/assets/fonts/`; no remote font URL is used. Only the two used brand mark
  SVG files (`parametron-mark-on-dark.svg`, `parametron-mark-on-light.svg`) are
  copied into `src/assets/brand/`, and the sidebar shows the mark with the
  lowercase `parametron` wordmark in Space Grotesk.
- `src/ui/catalogue.ts` is one typed const English catalogue file (no i18n
  library) for new UI surface text. `src/ui/` provides shared `Button`, `Input`,
  `Dialog`, `EmptyState`, `ErrorMessage`, and `ThemeSwitcher` components with
  token-based CSS. `Dialog` traps Tab/Shift+Tab focus, closes on Escape/close
  button/backdrop, and returns focus to its opener.
- `scripts/check_accessibility.py` parses the real variables from `tokens.css`
  (no duplicated colour table) and checks both themes' text tokens against all
  surface tokens plus acid button text at WCAG AA 4.5:1. It also verifies
  bundled font/licence/brand files, local font URLs, and accessibility markers.
- Out of scope: new screens, language switching, animations.

## Consequences

- All new screens share tokens, fonts, catalogue, and components; existing
  screens remain functional while gaining theme-aware tokens.
- Editing a theme token to a low-contrast value makes the accessibility gate
  fail deterministically.
