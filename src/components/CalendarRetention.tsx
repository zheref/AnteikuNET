import * as React from "react"
import { useLanguage } from "./Language"

const choices = [0, 1, 6, 12, 24, 48]

// This setting belongs to the Studio web service. It stays available even
// when the signed-in Mac session and its Calendar picker are unavailable.
export default function CalendarRetention({ csrf, changed }: { csrf: string; changed: () => void }) {
  const { t } = useLanguage()
  const panel = React.useId()
  const active = React.useRef<AbortController>()
  const [open, setOpen] = React.useState(false)
  const [saved, setSaved] = React.useState<number>()
  const [hours, setHours] = React.useState<number>()
  const [status, setStatus] = React.useState<"loading" | "saving" | "saved" | "error" | "session">()
  const pending = status === "loading" || status === "saving"
  React.useEffect(() => () => {
    active.current?.abort()
    active.current = undefined
  }, [])

  const request = async (value?: number) => {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    const timer = window.setTimeout(() => controller.abort(), 10000)
    setStatus(value === undefined ? "loading" : "saving")
    try {
      const response = await fetch("/api/kazoku/calendars", {
        method: "POST", credentials: "same-origin", cache: "no-store", signal: controller.signal,
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        body: JSON.stringify({ action: "retention", hours: value }),
      })
      if (!response.ok) throw response.status
      const next = await response.json()
      if (!choices.includes(next.hours) || (value !== undefined && value !== next.hours)) throw new Error()
      if (active.current !== controller) return
      setSaved(next.hours)
      setHours(next.hours)
      setStatus(value === undefined ? undefined : "saved")
      if (value !== undefined) changed()
    } catch (code) {
      if (active.current !== controller) return
      setHours(undefined)
      setStatus(code === 401 || code === 403 ? "session" : "error")
    } finally {
      window.clearTimeout(timer)
      if (active.current === controller) active.current = undefined
    }
  }

  return <div className="k-retention">
    <button type="button" aria-controls={panel} aria-expanded={open} disabled={pending} onClick={() => {
      setOpen(!open)
      if (!open) {
        setHours(undefined)
        void request()
      }
    }}>
      <span aria-hidden="true">🗓️ </span>{t("Offline calendar", "Calendario sin conexión")}
      <span aria-hidden="true">{open ? " ▴" : " ▾"}</span>
    </button>
    <div id={panel} hidden={!open}>
      <p>{t("If Apple Calendar stops syncing, Kazoku can keep showing the last copy on this Mac to signed-in family. Visitors see only a count.",
        "Si se interrumpe la sincronización con Apple, la familia con sesión iniciada puede seguir viendo la última copia de este Mac. Las visitas solo ven la cantidad.")}</p>
      {hours !== undefined && <>
        <label>{t("Show events after last sync for", "Mostrar eventos desde la última sincronización durante")}
          <select disabled={pending} value={hours} onChange={event => { setHours(Number(event.target.value)); setStatus(undefined) }}>
            {choices.map(n => <option key={n} value={n}>
              {!n ? t("5 minutes only", "Solo 5 minutos") : n === 1 ? t("1 hour", "1 hora") : n + t(" hours", " horas")}
            </option>)}
          </select>
        </label>
        <small>{t("Expired events stay hidden until the next sync. Stop sharing removes the copy.",
          "Al caducar, los eventos se ocultan hasta la próxima sincronización. Dejar de compartir elimina la copia.")}</small>
        <button type="button" className="k-primary" disabled={pending || hours === saved} onClick={() => request(hours)}>
          {t("Save time limit", "Guardar límite")}
        </button>
      </>}
      {status === "error" && <>
        <p role="alert">{t("Couldn’t confirm the time limit. Reload to check.", "No se pudo confirmar el límite. Recarga para comprobarlo.")}</p>
        <button type="button" onClick={() => request()}>{t("Reload time limit", "Recargar límite")}</button>
      </>}
      {status === "session" && <p role="alert">{t("Refresh Kazoku and sign in as the owner.", "Actualiza Kazoku e inicia sesión como propietario.")}</p>}
      <p role="status">{pending ? t("Working…", "Procesando…") : status === "saved" && t("Time limit saved.", "Límite guardado.")}</p>
    </div>
  </div>
}
