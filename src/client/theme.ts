import { createContext, useContext } from 'react'

// The look Cowitness draws with, handed in by the app through <CowitnessProvider theme>. It travels
// by React context, never by module variables: a Next.js server is one process serving every
// request, so a look kept in a module stayed set for every later request once any page rendered the
// provider (found as a hydration mismatch on a page drawing Cowitness parts with no provider,
// and on a server holding several apps, one app's look in another). A part outside any provider
// draws DEFAULT_THEME.
export interface ThemeTokens {
  serif: string; bg: string
  /** Must be #rrggbb: a video with no poster is drawn in ink at 90% (an alpha suffix). */
  ink: string
  muted: string; hairline: string; onInk: string
  accent: string; accentTint: string; danger: string
  /** The softer accent a failed-save note is written in. */
  accentSoft: string
  /** The colour of the hint text inside an empty field. */
  placeholder: string
  /** The ring and badge of a Pluma post (Pluma posts), and the text on the badge. */
  pluma: string; onPluma: string
  /** The fill of a box a person writes in (the voice field). Absent, it lifts off a #rrggbb page: white on a light
   *  page, the page with a little ink in it on a dark one (fieldOn). An app whose page is a CSS variable names it. */
  field?: string
}

/** A #rgb or #rrggbb colour's lightness from 0 to 1, or null for anything else (a CSS variable, a color-mix). */
function lightness(colour: string): number | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(colour.trim())
  if (!m) return null
  const h = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1]
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** The fill of a writing box on this look's page: the app's own `field`, else white on a light page (the approved
 *  mockups: a white box on a cream page), else the page lifted 6% toward the ink, as the library's night theme does,
 *  so the box never reads by its hairline alone. A page given as a CSS variable (an app that follows the phone's dark
 *  mode) cannot be read here, so it keeps the page's colour: such an app names `field` itself. */
export function fieldOn(t: ThemeTokens): string {
  if (t.field) return t.field
  const l = lightness(t.bg)
  if (l === null) return t.bg
  return l > 0.5 ? '#ffffff' : `color-mix(in srgb, ${t.ink} 6%, ${t.bg})`
}

export const DEFAULT_THEME: ThemeTokens = {
  serif: 'Georgia, serif', bg: '#ffffff', ink: '#1a1a1a', muted: '#767676', hairline: '#ececec', onInk: '#ffffff',
  accent: '#d94c63', accentTint: '#fbe9ec', danger: '#a33a3a', accentSoft: '#f3a3a3', placeholder: '#b5aba2',
  pluma: '#22324A', onPluma: '#F3EDE3',
}

/** The full look a provider hands down: its tokens over the defaults, never over another request's. */
export const resolveTheme = (t?: Partial<ThemeTokens>): ThemeTokens => (t ? { ...DEFAULT_THEME, ...t } : DEFAULT_THEME)

export const CowitnessThemeContext = createContext<ThemeTokens | null>(null)

// Only setTheme writes this, and only in a browser, where one module instance is one person's page.
let browserFallback: ThemeTokens = DEFAULT_THEME
let warnedOnServer = false

/** The look in force where a part renders: the nearest provider's, else the defaults. */
export function useCowitnessTheme(): ThemeTokens {
  return useContext(CowitnessThemeContext) ?? browserFallback
}

/**
 * @deprecated Pass `theme` to `<CowitnessProvider>` instead, which carries it by React context.
 * Kept for existing callers: in a browser it sets the look parts draw OUTSIDE any provider. On a
 * server it does nothing (and warns once), because a server's module is shared by every request
 * and a look kept there would leak into the next one. A part outside a provider therefore renders
 * the defaults on the server; call it only for client-only parts, or use the provider.
 */
export function setTheme(t: Partial<ThemeTokens>): void {
  if (typeof window === 'undefined') {
    if (!warnedOnServer) {
      warnedOnServer = true
      console.warn('Cowitness: setTheme() is ignored on the server, where it would leak one request\'s look into the next. Pass theme to <CowitnessProvider> instead.')
    }
    return
  }
  browserFallback = { ...browserFallback, ...t }
}
