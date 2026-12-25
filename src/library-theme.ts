import type { ThemeTokens } from './client/theme.js'

/**
 * The look of an app that keeps its colours in the component library's variables (`appTheme` in
 * @supersuit/components/theme). Every token is the variable the library's own parts read, so Co-witness changes with
 * the app between day and night, with nothing drawn again. Pass it as `<CowitnessProvider theme={LIBRARY_THEME}>`.
 */
export const LIBRARY_THEME: ThemeTokens = {
  serif: 'var(--font-display, Georgia, serif)', bg: 'var(--background)', ink: 'var(--foreground)', muted: 'var(--muted-foreground)',
  hairline: 'var(--border)', onInk: 'var(--background)', accent: 'var(--accent-fill)', accentTint: 'var(--secondary)',
  danger: 'var(--destructive)', accentSoft: 'var(--destructive)', placeholder: 'var(--placeholder)',
  pluma: 'var(--accent-text)', onPluma: 'var(--background)', field: 'var(--field)',
}
