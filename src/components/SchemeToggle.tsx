import * as React from "react"
import { applyScheme, ColorScheme, readScheme, schemeKey } from "../theme/scheme"
import { useLanguage } from "./Language"

export default function SchemeToggle() {
  const { t } = useLanguage()
  const [scheme, setScheme] = React.useState<ColorScheme>("light")
  React.useEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)")
    const sync = () => {
      const override = document.documentElement.dataset.scheme
      setScheme(override === "dark" || override === "light" ? override : media?.matches ? "dark" : "light")
    }
    // Another tab or a restored page may have a newer selection.
    const restore = () => {
      const saved = readScheme()
      if (saved) applyScheme(saved)
      sync()
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === schemeKey) restore()
    }
    restore()
    window.addEventListener("storage", onStorage)
    window.addEventListener("pageshow", restore)
    media?.addEventListener("change", sync)
    return () => {
      window.removeEventListener("storage", onStorage)
      window.removeEventListener("pageshow", restore)
      media?.removeEventListener("change", sync)
    }
  }, [])

  const next = scheme === "dark" ? "light" : "dark"
  const label = next === "light" ? t("Switch to light mode", "Cambiar a modo claro") : t("Switch to dark mode", "Cambiar a modo oscuro")
  const toggle = () => {
    applyScheme(next)
    setScheme(next)
    try {
      localStorage.setItem(schemeKey, next)
    } catch {
      // The selection still applies to this page.
    }
  }

  return (
    <button className="masthead__action" type="button" aria-label={label} title={label} onClick={toggle}>
      <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {next === "light" ? (
          <>
            <circle cx="12" cy="12" r="4.5" />
            <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5" />
          </>
        ) : <path d="M20.8 14.1A9 9 0 0 1 9.9 3.2a9 9 0 1 0 10.9 10.9Z" />}
      </svg>
    </button>
  )
}
