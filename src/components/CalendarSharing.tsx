import * as React from "react"
import type { CalendarPickerState } from "../../ops/intranet/mirror.mts"
import { useLanguage } from "./Language"

type Action = "list" | "share" | "stop"

export default function CalendarSharing({ csrf, changed }: { csrf: string; changed: () => void }) {
  const { t } = useLanguage()
  const dialog = React.useRef<HTMLDialogElement>(null)
  const active = React.useRef<AbortController>()
  const [pending, setPending] = React.useState<Action>()
  const [selection, setSelection] = React.useState<CalendarPickerState>()
  const [confirmStop, setConfirmStop] = React.useState(false)
  const [error, setError] = React.useState("")
  const [result, setResult] = React.useState("")
  const title = t("Choose calendars", "Elegir calendarios")
  const writing = pending === "share" || pending === "stop"
  const [ids, setIds] = React.useState<number[]>([])
  const saved = selection && (selection.sharing || selection.missing > 0 || selection.calendars.some(c => c.selected))
  const permission = t("On the Mac Studio, allow Kazoku full access in System Settings → Privacy & Security → Calendars.",
    "En el Mac Studio, permite el acceso completo de Kazoku en Configuración del Sistema → Privacidad y seguridad → Calendarios.")

  const clear = React.useCallback(() => {
    active.current?.abort()
    active.current = undefined
    setPending(undefined)
    setIds([])
    setSelection(undefined)
    setConfirmStop(false)
    setError("")
  }, [])
  React.useEffect(() => {
    const hide = () => {
      if (document.hidden && dialog.current?.open) {
        dialog.current.close()
        clear()
      }
    }
    document.addEventListener("visibilitychange", hide)
    return () => {
      document.removeEventListener("visibilitychange", hide)
      active.current?.abort()
      active.current = undefined
    }
  }, [clear])

  const request = async (action: Action) => {
    if (active.current || (action !== "list" && !selection) || (action === "share" && !ids.length)) return
    const controller = new AbortController()
    active.current = controller
    const timer = window.setTimeout(() => controller.abort(), 10000)
    setPending(action)
    setError("")
    setResult("")
    try {
      const body = action === "list" ? { action } : { action, revision: selection?.revision, ids: action === "share" ? ids : undefined }
      const response = await fetch("/api/kazoku/calendars", {
        method: "POST", credentials: "same-origin", cache: "no-store", signal: controller.signal,
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, body: JSON.stringify(body),
      })
      if (!response.ok) {
        if (response.status === 503) throw (await response.json()).error
        throw response.status
      }
      const next: CalendarPickerState = await response.json()
      if (active.current !== controller) return
      if (action === "list") {
        setIds(next.calendars.filter(c => c.selected).map(c => c.id))
        setSelection(next)
      } else {
        dialog.current?.close()
        clear()
        setResult(action === "stop" ? t("Calendar sharing stopped.", "Dejaste de compartir calendarios.")
          : next.sharing && next.synced ? t("Calendars shared and synced.", "Calendarios compartidos y sincronizados.")
          : t("Selection saved. Sync pending on the Mac Studio.", "Selección guardada. Sincronización pendiente en el Mac Studio."))
        changed()
      }
    } catch (code) {
      if (active.current !== controller) return
      setSelection(undefined)
      setConfirmStop(false)
      setError(code === 401 || code === 403 ? "session"
        : code === 409 || code === 422 ? t("The list changed. Reload and check your selection.", "La lista cambió. Recarga y revisa la selección.")
        : code === "permission" ? permission
        : code === "offline" ? t("Open the Kazoku menu bar app on the Mac Studio, then reload.", "Abre Kazoku en la barra de menús del Mac Studio y recarga.")
        : code === "busy" ? t("Kazoku is busy on the Mac Studio. Try again shortly.", "Kazoku está ocupado en el Mac Studio. Vuelve a intentarlo en un momento.")
        : t("Couldn’t confirm sharing. Check home Wi-Fi and reload.", "No se pudo confirmar el estado. Revisa la red de casa y recarga."))
    } finally {
      window.clearTimeout(timer)
      if (active.current === controller) {
        active.current = undefined
        setPending(undefined)
      }
    }
  }

  return <div className="k-calendar-picker">
    <button aria-haspopup="dialog" onClick={() => { dialog.current?.showModal(); void request("list") }}>{title}</button>
    {result && <span role="status">{result}</span>}
    <dialog className="k-calendars" ref={dialog} aria-labelledby="cal-title"
      onClose={() => { if (!dialog.current?.open) clear() }} onCancel={e => { if (writing) e.preventDefault() }}>
      <div className="k-row">
        <h2 id="cal-title">{title}</h2>
        <button disabled={writing} onClick={() => { dialog.current?.close(); clear() }}>{t("Cancel", "Cancelar")}</button>
      </div>
      {pending && <span role="status">{pending === "list" ? t("Loading Apple calendars…", "Cargando calendarios de Apple…")
        : t("Updating sharing…", "Actualizando…")}</span>}
      {error === "session" ? <>
        <div role="alert">{t("Refresh Kazoku and sign in as the owner.", "Actualiza Kazoku e inicia sesión como propietario.")}</div>
        <button onClick={() => { dialog.current?.close(); clear(); changed() }}>{t("Refresh Kazoku", "Actualizar Kazoku")}</button>
      </> : error && <div role="alert">{error}</div>}
      {selection && !confirmStop && <>
        {saved && <span className="k-cal-state">{!selection.sharing ? t("Sharing paused", "En pausa")
          : selection.synced ? t("Sharing · Synced", "Compartiendo · Sincronizado")
          : t("Sharing · Sync pending", "Compartiendo · Sincronización pendiente")}</span>}
        {!selection.authorized ? <div role="alert">{permission}</div> : <>
          {selection.missing > 0 && <div role="alert">{t(
            "Some saved calendars are unavailable. Sharing keeps only those checked below.",
            "Faltan calendarios guardados. Al compartir, solo se guardarán los que marques.")}</div>}
          {!selection.calendars.length ? <span>{t("No calendars found. Check Calendar on the Mac Studio.",
            "No hay calendarios. Revisa Calendario en el Mac Studio.")}</span> : <>
            <span id="cal-privacy">{t("Signed-in family will see titles and times for the next 90 days, including private events. Visitors see only a count.",
              "La familia que inicie sesión verá los títulos y horarios de los próximos 90 días, incluidos los eventos privados. Las visitas solo verán la cantidad.")}</span>
            <div className="k-cal-list" role="group" aria-label="Apple Calendar">
              {selection.calendars.map(c => <label key={c.id}>
                <input type="checkbox" disabled={writing} checked={ids.includes(c.id)} onChange={event =>
                  setIds(event.target.checked ? [...ids, c.id] : ids.filter(id => id !== c.id))} />
                <bdi>{c.label}</bdi>
              </label>)}
            </div>
            <button className="k-primary" disabled={writing || !ids.length} aria-describedby="cal-privacy"
              onClick={() => request("share")}>{t("Share selected", "Compartir selección")} · {ids.length}</button>
          </>}
        </>}
        {saved && <button className="k-danger" disabled={writing}
          onClick={() => setConfirmStop(true)}>{t("Stop sharing", "Dejar de compartir")}</button>}
      </>}
      {confirmStop && <>
        <span role="alert">{t("Remove all Apple events from Kazoku? Your Apple calendars won’t change.",
          "¿Quitar todos los eventos de Apple de Kazoku? Tus calendarios de Apple no cambiarán.")}</span>
        <button className="k-danger" disabled={writing} onClick={() => request("stop")}>{t("Confirm stop", "Confirmar y dejar de compartir")}</button>
        <button disabled={writing} onClick={() => setConfirmStop(false)}>{t("Back", "Volver")}</button>
      </>}
      {(selection || error) && !pending && !confirmStop && error !== "session" && <>
        {(error || !selection?.authorized || !selection.calendars.length || selection.missing > 0) &&
          <button onClick={() => { setSelection(undefined); void request("list") }}>{t("Reload calendars", "Recargar calendarios")}</button>}
        <details>
          <summary>{t("Mac Studio setup", "Configurar el Mac Studio")}</summary>
          <a href="anteikunet-kazoku://choose-calendars">
            {t("Open app on this Mac Studio only", "Abrir app solo en este Mac Studio")} <span aria-hidden="true">↗</span>
          </a>
        </details>
      </>}
    </dialog>
  </div>
}
