import * as React from "react"
import InstallApp from "./InstallApp"

interface MastheadProps {
  summary?: string
  health?: "up" | "down"
  children?: React.ReactNode
}

const Masthead: React.FC<MastheadProps> = ({ summary, health, children }) => {
  // Use the visitor's local date, including when a dashboard stays open overnight.
  const [date, setDate] = React.useState("")
  React.useEffect(() => {
    const format = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric" })
    const update = () => setDate(format.format(new Date()))
    update()
    const timer = setInterval(update, 60_000)
    return () => clearInterval(timer)
  }, [])

  return (
    <header className="masthead">
      <div className="masthead__bar">
        <h1 className="brand">
          <img src="/icons/coffee.svg" width="34" height="34" alt="" />
          AnteikuNET
        </h1>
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
      </div>
      <div className="welcome">
        <p className="welcome__date">{date}</p>
        <p className="welcome__title">Welcome home.</p>
        {summary ? <p className="summary" data-health={health} aria-live="polite">{summary}</p> : null}
      </div>
    </header>
  )
}

export default Masthead
