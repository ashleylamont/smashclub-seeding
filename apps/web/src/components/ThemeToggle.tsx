import { Button } from './ui/Button';
import { useSyncExternalStore } from 'react';
import {
  THEME_LABELS,
  getThemeMode,
  nextThemeMode,
  setThemeMode,
  subscribeTheme,
} from '../lib/theme';

/**
 * Colour-scheme control: one button that names its *current* state and cycles
 * Auto → Light → Dark.
 *
 * A cycling button has to say where it is, not where it will go, or nobody can
 * tell "Light" from "switch to light" — so the visible label is the current
 * mode and the accessible name spells out both halves. The word is dropped on
 * narrow screens where the nav has no room for it; the glyph and the accessible
 * name stay.
 */
export function ThemeToggle() {
  const mode = useSyncExternalStore(subscribeTheme, getThemeMode, () => 'system' as const);
  const next = nextThemeMode(mode);

  return (
    <Button
      variant="plain"
      type="button"
      className="nav-action theme-toggle"
      aria-label={`Theme: ${THEME_LABELS[mode].toLowerCase()}. Switch to ${THEME_LABELS[next].toLowerCase()}.`}
      title={`Theme: ${THEME_LABELS[mode]} — click for ${THEME_LABELS[next]}`}
      onClick={() => setThemeMode(next)}
    >
      <svg
        key={mode}
        aria-hidden="true"
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {mode === 'system' ? (
          <>
            <circle cx="12" cy="12" r="8" />
            <path d="M12 4a8 8 0 0 0 0 16Z" fill="currentColor" />
          </>
        ) : mode === 'light' ? (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
          </>
        ) : (
          <path d="M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z" />
        )}
      </svg>
      <span className="theme-toggle-label" aria-hidden="true">
        {THEME_LABELS[mode]}
      </span>
    </Button>
  );
}
