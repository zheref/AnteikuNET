import * as React from "react"

export type Language = "en" | "es"
const storageKey = "anteiku.language"
const LanguageContext = React.createContext<{ language: Language; select: (value: Language) => void }>({
  language: "en",
  select: () => {},
})

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguage] = React.useState<Language>("en")
  React.useEffect(() => {
    try {
      if (localStorage.getItem(storageKey) === "es") setLanguage("es")
    } catch {
      // Private browsing may block storage. The switch still works for this visit.
    }
  }, [])
  React.useEffect(() => {
    document.documentElement.lang = language
  }, [language])
  function select(value: Language) {
    setLanguage(value)
    try {
      localStorage.setItem(storageKey, value)
    } catch {
      // Keep the in-memory selection.
    }
  }
  return <LanguageContext.Provider value={{ language, select }}>{children}</LanguageContext.Provider>
}

export function useLanguage() {
  const { language, select } = React.useContext(LanguageContext)
  const t = (en: string, es: string) => language === "es" ? es : en
  return { language, select, t, locale: t("en-US", "es-CO") }
}
