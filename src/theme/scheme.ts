import { hex } from "./color"
import { dark, light } from "./tokens"

export const schemeKey = "anteiku.scheme"
export type ColorScheme = "dark" | "light"

export function readScheme(): ColorScheme | undefined {
  try {
    const value = localStorage.getItem(schemeKey)
    if (value === "dark" || value === "light") return value
  } catch {
    // A storage restriction should not prevent a change for the current visit.
  }
  return undefined
}

// Gatsby reconciles its head after hydration, so both the initial render and the
// interactive switch must resolve the browser chrome colour the same way.
export function themeColor(fallback: ColorScheme): string {
  const choice = typeof document === "undefined" ? undefined : document.documentElement.dataset.scheme
  return hex((choice ?? fallback) === "dark" ? dark.base : light.base)
}

export function applyScheme(scheme: ColorScheme) {
  document.documentElement.dataset.scheme = scheme
  // The mobile status bar always matches the dark café photo.
  for (const tag of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"][media*="prefers-color-scheme"]')) {
    tag.content = themeColor(scheme)
  }
}
