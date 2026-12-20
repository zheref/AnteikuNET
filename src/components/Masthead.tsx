import * as React from "react"
import { useLanguage } from "./Language"
import KazokuTitle from "./KazokuTitle"
import InstallApp from "./InstallApp"
import SchemeToggle from "./SchemeToggle"

interface MastheadProps {
  kazoku?: boolean
  summary?: string
  health?: "up" | "down"
  lastChecked?: Date | null
  children?: React.ReactNode
}

// Tick independently of the live region so screen readers only announce status changes.
function UpdatedAgo({ checked }: { checked: Date }) {
  const { locale, t } = useLanguage()
  const relative = React.useMemo(() => new Intl.RelativeTimeFormat(locale), [locale])
  const [now, setNow] = React.useState(Date.now)
  React.useEffect(() => {
    const tick = () => setNow(Date.now())
    const timer = window.setInterval(tick, 1000)
    document.addEventListener("visibilitychange", tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", tick)
    }
  }, [])
  const seconds = Math.floor((now - checked.getTime()) / 1000)
  const ago = seconds < 5 ? t("just now", "ahora mismo")
    : seconds < 60 ? relative.format(-seconds, "second")
    : seconds < 3600 ? relative.format(-Math.floor(seconds / 60), "minute")
    : seconds < 86400 ? relative.format(-Math.floor(seconds / 3600), "hour")
    : relative.format(-Math.floor(seconds / 86400), "day")
  return <time dateTime={checked.toISOString()}>{t("Updated", "Actualizado")} {ago}</time>
}

const Masthead: React.FC<MastheadProps> = ({ summary, health, lastChecked, children, kazoku }) => {
  const { language, select, t, locale } = useLanguage()
  const bar = React.useRef<HTMLDivElement>(null)
  const brand = React.useRef<HTMLHeadingElement>(null)
  const actions = React.useRef<HTMLElement>(null)
  const more = React.useRef<HTMLButtonElement>(null)
  const [compact, setCompact] = React.useState<boolean | null>(null)
  const [open, setOpen] = React.useState(false)
  const moreLabel = t("More options", "Más opciones")

  // Move the controls out of the tab sequence as soon as the closing slide starts.
  React.useEffect(() => {
    if (actions.current) actions.current.inert = Boolean(compact && !open)
  }, [compact, open])

  // Keep a single, measurable set of controls. Its width changes with translations,
  // the install prompt and the signed-in state, even without a window resize.
  React.useEffect(() => {
    const row = bar.current!
    const logo = brand.current!
    const items = actions.current!
    const measure = () => {
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0
      const needed = logo.getBoundingClientRect().width + gap + items.getBoundingClientRect().width
      const fold = needed > row.getBoundingClientRect().width
      if (!fold) setOpen(false)
      else if (items.contains(document.activeElement)) setOpen(true)
      setCompact(fold)
    }
    measure()
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure)
      return () => window.removeEventListener("resize", measure)
    }
    const observer = new ResizeObserver(measure)
    for (const element of [row, logo, items]) observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // Use the visitor's local date, including when a dashboard stays open overnight.
  const [date, setDate] = React.useState("")
  React.useEffect(() => {
    const format = new Intl.DateTimeFormat(locale, { weekday: "long", month: "long", day: "numeric" })
    const update = () => setDate(format.format(new Date()))
    update()
    const timer = setInterval(update, 60_000)
    return () => clearInterval(timer)
  }, [locale])

  return (
    <header className="masthead">
      <div className="masthead__bar" ref={bar} data-compact={compact ?? undefined}>
        <h1 className="brand" ref={brand}>
          <img src="/icons/coffee.svg" width="34" height="34" alt="" />
          AnteikuNET
        </h1>
        {compact && (
          <button type="button" ref={more} className="masthead__action masthead__more"
            aria-controls="header-actions" aria-expanded={open} aria-label={moreLabel}
            title={moreLabel} onClick={() => setOpen(value => !value)}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="5" cy="12" r="1.9" />
              <circle cx="12" cy="12" r="1.9" />
              <circle cx="19" cy="12" r="1.9" />
            </svg>
          </button>
        )}
        <div className="masthead__drawer" data-open={open}>
          <nav id="header-actions" className="masthead__actions" ref={actions}
            aria-label={t("Dashboard options", "Opciones del panel")}
            aria-hidden={compact && !open ? true : undefined}
            onKeyDown={event => {
              if (event.key === "Escape" && open && !(event.target as Element).closest("dialog")) {
                setOpen(false)
                more.current?.focus()
              }
            }}>
            <div className="languages" role="group" aria-label={t("Language", "Idioma")}>
              <button type="button" lang="en" aria-label="English" aria-pressed={language === "en"} onClick={() => select("en")}>EN</button>
              <button type="button" lang="es" aria-label="Español" aria-pressed={language === "es"} onClick={() => select("es")}>ES</button>
            </div>
            <SchemeToggle />
            <span className="host">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <rect x="2" y="6" width="20" height="12" rx="3" />
                <path d="M5 12h6" strokeLinecap="round" />
                <circle cx="18" cy="12" r="0.6" />
              </svg>
              Mac Studio
            </span>
            <InstallApp />
            {children}
          </nav>
        </div>
      </div>
      <div className="welcome">
        <p className="welcome__date">{date}</p>
        <p className="welcome__title">{kazoku ? <KazokuTitle /> : t("Welcome home.", "Estás en casa.")}</p>
        {kazoku && <a className="kazoku-back" href="/">{t("← Services", "← Servicios")}</a>}
        {summary && (
          <>
            <p className="summary" data-health={health} aria-live="polite">{summary}</p>
            <small className="welcome__updated">{lastChecked && <UpdatedAgo checked={lastChecked} />}</small>
          </>
        )}
      </div>
    </header>
  )
}

export default Masthead
