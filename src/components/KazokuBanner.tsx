import * as React from "react"
import type { Counts } from "../../ops/intranet/household.mts"
import { localKazokuPreview, openStudioFromDev, studioKazoku } from "../lib/kazokuPreview"
import { useLanguage } from "./Language"
import KazokuTitle from "./KazokuTitle"

export default function KazokuBanner() {
  const { t } = useLanguage()
  const [counts, setCounts] = React.useState<(Counts & { preview?: boolean }) | null>()
  React.useEffect(() => {
    if (openStudioFromDev() || (location.protocol !== "https:" && !localKazokuPreview())) {
      setCounts(null)
      return
    }
    let active: AbortController | undefined
    async function load() {
      if (document.hidden) return
      active?.abort()
      const request = active = new AbortController()
      try {
        const res = await fetch("/api/kazoku/counts", { cache: "no-store", credentials: "omit", signal: request.signal })
        const next = res.ok ? await res.json() : null
        if (!request.signal.aborted) setCounts(next)
      } catch {
        if (!request.signal.aborted) setCounts(null)
      }
    }
    void load()
    const timer = window.setInterval(load, 30000)
    document.addEventListener("visibilitychange", load)
    return () => {
      active?.abort()
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", load)
    }
  }, [])
  return <a className="kazoku-link" href={openStudioFromDev() ? studioKazoku : "/kazoku/"}>
    <strong><KazokuTitle demo={localKazokuPreview() && counts?.preview} /></strong>
    <span>{t("Family calendar, tasks & notices", "Calendario familiar, tareas y avisos")}</span>
    {counts === undefined && <span className="kazoku-badges" aria-hidden="true"><span /><span /><span /></span>}
    {counts && <span className="kazoku-badges">
      <span><i aria-hidden="true">📌</i> {counts.notices} <em>{counts.notices === 1 ? t("notice", "aviso") : t("notices", "avisos")}</em></span>
      <span><i aria-hidden="true">✓</i> {counts.tasks} <em>{counts.tasks === 1 ? t("task", "tarea") : t("tasks", "tareas")}</em></span>
      <span><i aria-hidden="true">🗓️</i> {counts.events} <em>{counts.events === 1 ? t("event", "evento") : t("events", "eventos")}</em></span>
    </span>}
    <span className="kazoku-arrow" aria-hidden="true">→</span>
  </a>
}
