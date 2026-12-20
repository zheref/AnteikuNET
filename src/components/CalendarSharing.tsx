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
  const [error, setError] = React.useState<{ action: Action; code: unknown }>()
  const [result, setResult] = React.useState<"stopped" | "synced" | "pending">()
  const title = t("Choose calendars", "Elegir calendarios")
  const writing = pending === "share" || pending === "stop"
  const [ids, setIds] = React.useState<number[]>([])
  const saved = selection && (selection.sharing || selection.missing > 0 || selection.calendars.some(c => c.selected))
  const permission = t("On the Mac Studio, allow Kazoku full access in System Settings → Privacy & Security → Calendars.",
    "En el Mac Studio, permite el acceso completo de Kazoku en Configuración del Sistema → Privacidad y seguridad → Calendarios.")

  const cleanupWarning = t("Previously shared events may still be visible. Check the saved copy on the Mac Studio.",
    "Los eventos compartidos podrían seguir visibles. Revisa la copia guardada en el Mac Studio.")
  const sessionError = error?.code === 401 || error?.code === 403
  const message = (code: unknown) => {
    if (sessionError) return t("Refresh Kazoku and sign in as the owner.", "Actualiza Kazoku e inicia sesión como propietario.")
    if (code === 409 || code === 422) return t("The list changed. Reload and check your selection.", "La lista cambió. Recarga y revisa la selección.")
    if (code === "permission") return permission
    if (code === "offline") return t("Sign in on the Mac Studio and check the Kazoku menu bar app, then reload. In Admin, you can still change the Offline calendar setting.",
      "Inicia sesión en el Mac Studio, revisa Kazoku en la barra de menús y recarga. En Administrar aún puedes ajustar el Calendario sin conexión.")
    if (code === "busy") return t("Kazoku is busy on the Mac Studio. Try again shortly.", "Kazoku está ocupado en el Mac Studio. Vuelve a intentarlo en un momento.")
    if (error?.action === "stop") return t("Couldn’t confirm that sharing stopped.", "No se pudo confirmar si se dejó de compartir.")
    return t("Couldn’t confirm sharing. Check home Wi-Fi and reload.", "No se pudo confirmar el estado. Revisa la red de casa y recarga.")
  }

  const clear = React.useCallback(() => {
    active.current?.abort()
    active.current = undefined
    setPending(undefined)
    setIds([])
    setSelection(undefined)
    setConfirmStop(false)
    setError(undefined)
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
    setError(undefined)
    setResult(undefined)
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
      if (action === "list" || next.cleanupPending) {
        setConfirmStop(false)
        setIds(next.calendars.filter(c => c.selected).map(c => c.id))
        setSelection(next)
      } else {
        dialog.current?.close()
        clear()
        setResult(action === "stop" ? "stopped" : next.sharing && next.synced ? "synced" : "pending")
      }
      if (action !== "list") changed()
    } catch (code) {
      if (active.current !== controller) return
      setSelection(undefined)
      setConfirmStop(false)
      setError({ action, code })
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
    {result && <span role="status">{result === "stopped" ? t("Calendar sharing stopped.", "Dejaste de compartir calendarios.")
      : result === "synced" ? t("Calendars shared and synced.", "Calendarios compartidos y sincronizados.")
      : t("Selection saved. Sync pending on the Mac Studio.", "Selección guardada. Sincronización pendiente en el Mac Studio.")}</span>}
    <dialog className="k-calendars" ref={dialog} aria-labelledby="cal-title"
      onClose={() => { if (!dialog.current?.open) clear() }} onCancel={e => { if (writing) e.preventDefault() }}>
      <div className="k-row">
        <h2 id="cal-title">{title}</h2>
        <button disabled={writing} onClick={() => { dialog.current?.close(); clear() }}>{t("Cancel", "Cancelar")}</button>
      </div>
      {pending && <span role="status">{pending === "list" ? t("Loading Apple calendars…", "Cargando calendarios de Apple…")
        : t("Updating sharing…", "Actualizando…")}</span>}
      {error && <div role="alert">
        {message(error.code)}
        {error.action === "stop" && <> {t("Reload to verify that sharing stopped.", "Recarga para comprobar si se dejó de compartir.")} {cleanupWarning}</>}
      </div>}
      {sessionError && <button onClick={() => { dialog.current?.close(); clear(); changed() }}>{t("Refresh Kazoku", "Actualizar Kazoku")}</button>}
      {selection && !confirmStop && <>
        {saved && <span className="k-cal-state">{!selection.sharing ? t("Sharing paused", "En pausa")
          : selection.synced ? t("Sharing · Synced", "Compartiendo · Sincronizado")
          : t("Sharing · Sync pending", "Compartiendo · Sincronización pendiente")}</span>}
        {selection.cleanupPending && <div role="alert">{cleanupWarning} {t(
          "Choose Stop sharing again to retry removal.", "Vuelve a elegir Dejar de compartir para intentar eliminarlos.")}</div>}
        {!selection.authorized ? <div role="alert">{permission}</div> : <>
          {selection.missing > 0 && <div role="alert">{t(
            "Some saved calendars are unavailable. Sharing keeps only those checked below.",
            "Faltan calendarios guardados. Al compartir, solo se guardarán los que marques.")}</div>}
          {!selection.calendars.length ? <span>{t("No calendars found. Check Calendar on the Mac Studio.",
            "No hay calendarios. Revisa Calendario en el Mac Studio.")}</span> : <>
            <span id="cal-privacy">{t("Signed-in family will see titles and times for the next 90 days, including private events. Visitors see only a count.",
              "La familia que inicie sesión verá los títulos y horarios de los próximos 90 días, incluidos los eventos privados. Las visitas solo verán la cantidad.")} {t(
              "After you sign out of the Mac, the last copy may stay visible for up to 48 hours. Adjust the limit in Admin.",
              "Al cerrar sesión en el Mac, la última copia puede seguir visible hasta 48 horas. Ajusta el límite en Administrar.")}</span>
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
        {(saved || selection.cleanupPending) && <button className="k-danger" disabled={writing}
          onClick={() => setConfirmStop(true)}>{t("Stop sharing", "Dejar de compartir")}</button>}
      </>}
      {confirmStop && <>
        <span role="alert">{t("Remove all Apple events from Kazoku? Your Apple calendars won’t change.",
          "¿Quitar todos los eventos de Apple de Kazoku? Tus calendarios de Apple no cambiarán.")}</span>
        <button className="k-danger" disabled={writing} onClick={() => request("stop")}>{t("Confirm stop", "Confirmar y dejar de compartir")}</button>
        <button disabled={writing} onClick={() => setConfirmStop(false)}>{t("Back", "Volver")}</button>
      </>}
      {(selection || error) && !pending && !confirmStop && !sessionError && <>
        {(error || !selection?.authorized || !selection.calendars.length || selection.missing > 0 || selection.cleanupPending) &&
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
