import * as React from "react"
import type { HeadFC } from "gatsby"
import type { Board, Item, Kind } from "../../ops/intranet/household.mts"
import { localKazokuPreview, openStudioFromDev, studioKazoku } from "../lib/kazokuPreview"
import CalendarSharing from "../components/CalendarSharing"
import FamilyAdmin from "../components/FamilyAdmin"
import ShoppingList from "../components/ShoppingList"
import Layout from "../components/Layout"
import Masthead from "../components/Masthead"
import SiteHead from "../components/SiteHead"
import { useLanguage } from "../components/Language"
import { HouseholdForm } from "../components/HouseholdForm"
import type { Draft, Submit } from "../components/HouseholdForm"
import "../styles/kazoku.css"

function useBoard() {
  const [board, setBoard] = React.useState<Board & { preview?: boolean }>()
  const [error, setError] = React.useState(0)
  const [busy, setBusy] = React.useState(false)
  const active = React.useRef<AbortController>()
  const writing = React.useRef(false)
  const refresh = React.useCallback(async (body?: Record<string, unknown>, csrf = "", invalid?: (field: string) => void, replaceRead = false) => {
    if (active.current && ((!body && !replaceRead) || writing.current)) return false
    active.current?.abort()
    writing.current = !!body
    const controller = new AbortController()
    active.current = controller
    const timeout = window.setTimeout(() => controller.abort(), 12000)
    setBusy(!!body)
    try {
      const response = await fetch("/api/kazoku", {
        method: body ? "POST" : "GET", credentials: "same-origin", cache: "no-store",
        signal: controller.signal, headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        body: body && JSON.stringify(body),
      })
      if (response.status === 422 && invalid) {
        const { field } = await response.json()
        if (active.current === controller) {
          invalid(field)
          setError(0)
        }
        return false
      }
      if (!response.ok) throw response.status
      const next: Board = await response.json()
      if (active.current !== controller) return false
      setBoard(next)
      setError(0)
      return true
    } catch (reason) {
      if (active.current !== controller) return false
      const code = typeof reason === "number" ? reason : 503
      if (code !== 409 && code !== 429 && body?.action !== "login") setBoard(undefined)
      setError(code)
      return false
    } finally {
      window.clearTimeout(timeout)
      if (active.current === controller) {
        active.current = undefined
        setBusy(false)
      }
    }
  }, [])
  React.useEffect(() => {
    const read = () => { if (!document.hidden) void refresh() }
    const clear = () => {
      active.current?.abort()
      active.current = undefined
      setBoard(undefined)
    }
    read()
    const timer = window.setInterval(read, 30000)
    window.addEventListener("pagehide", clear)
    window.addEventListener("pageshow", read)
    document.addEventListener("visibilitychange", read)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener("pagehide", clear)
      window.removeEventListener("pageshow", read)
      document.removeEventListener("visibilitychange", read)
      clear()
    }
  }, [refresh])
  // A sign-in, profile link or calendar change can supersede an in-flight poll.
  const reloadBoard = () => void refresh(undefined, "", undefined, true)
  return { board, error, busy, refresh, reloadBoard }
}

function CalendarSync({ board }: { board: Board }) {
  const { locale, t } = useLanguage()
  if (!board.user || !board.synced) return null
  const synced = new Date(board.synced)
  if (!board.calendarExpired && !board.calendarStale) return <div className="k-sync">
    <span aria-hidden="true">↻ </span>Apple Calendar · {t("Synced", "Sincronizado")} {synced.toLocaleTimeString(locale, { timeStyle: "short", timeZone: board.zone })}
  </div>

  const minutes = Math.max(0, Math.floor((Date.now() - synced.getTime()) / 60000))
  const relative = new Intl.RelativeTimeFormat(locale)
  const age = minutes >= 2880 ? relative.format(-Math.floor(minutes / 1440), "day")
    : minutes >= 60 ? relative.format(-Math.floor(minutes / 60), "hour") : relative.format(-minutes, "minute")
  const exact = synced.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short", timeZone: board.zone })
  return <div className={"k-sync " + (board.calendarExpired ? "k-sync-expired" : "k-sync-stale")} role="status">
    <b><span aria-hidden="true">{board.calendarExpired ? "⏳" : "🟡"} </span>Apple Calendar</b>
    <time dateTime={board.synced} title={exact}>{t("Last synced", "Última sincronización")} {age}</time>
    <span>{board.calendarExpired
      ? t("The saved copy expired. Apple events are hidden until sync resumes.",
        "La copia guardada caducó. Los eventos de Apple se ocultarán hasta la próxima sincronización.")
      : t("Showing a saved copy. Recent changes may be missing.",
        "Ves una copia guardada. Pueden faltar cambios recientes.")}</span>
  </div>
}

function Section({ kind, board, submit, children }: { kind: Kind; board: Board; submit: Submit; children?: React.ReactNode }) {
  const { locale, t } = useLanguage()
  const [draft, setDraft] = React.useState<Draft>()
  const [history, setHistory] = React.useState(false)
  const [expanded, setExpanded] = React.useState(false)
  const event = kind === "event"
  const task = kind === "task"
  const { user, today } = board
  const title = event ? t("Calendar", "Calendario") : task ? t("Tasks", "Tareas") : t("Notices", "Avisos")
  const add = event ? t("Add event", "Añadir evento") : task ? t("Add task", "Añadir tarea") : t("Post notice", "Publicar aviso")
  const empty = event ? t("No upcoming events.", "No hay próximos eventos.") : task
    ? t("No tasks due.", "No hay tareas pendientes.") : t("No notices right now.", "No hay avisos por ahora.")
  const items = board.items.filter(i => i.kind === kind)
  const past = (i: Item) => event ? i.end <= (board.now ?? today) : !!i.done
  const filtered = items.filter(i => history || !past(i))
  const preview = event && !history && filtered.length > 5
  const visible = preview && !expanded ? filtered.slice(0, 5) : filtered
  const date = (value: string, timeOnly = false) => new Date(value + (value.length === 10 ? "T12:00" : "") + "Z")
    .toLocaleString(locale, { timeZone: "UTC", dateStyle: timeOnly ? undefined : "medium", timeStyle: value.length === 10 ? undefined : "short" })
  const eventTime = (i: Item) => {
    if (i.allDay) {
      const lastDay = new Date(Date.parse(i.end.slice(0, 10) + "T00:00Z") - 1).toISOString().slice(0, 10)
      return t("All day", "Todo el día") + (lastDay > i.start.slice(0, 10) ? " – " + date(lastDay) : "")
    }
    return date(i.start, true) + " – " + date(i.end, i.start.slice(0, 10) === i.end.slice(0, 10))
  }
  const labels = { family: t("Family", "Familia"), private: t("Only me", "Solo yo"),
    busy: t("Busy", "Ocupado"), lan: t("Home network", "Red de casa") }
  return (
    <section className={"k-panel k-" + kind} aria-label={title}>
      <div className="k-heading">
        <span aria-hidden="true">{event ? "🗓️" : task ? "✅" : "📌"}</span>
        <h2>{title}</h2>
        <span className="k-count">{items.filter(i => !past(i)).length}</span>
      </div>
      {event && <CalendarSync board={board} />}
      {children}
      {user && !draft && <button className="k-add" onClick={() => setDraft({ kind })}>+ {add}</button>}
      {draft && <HouseholdForm draft={draft} board={board} close={() => setDraft(undefined)}
        submit={async (body, invalid) => {
          const saved = await submit(body, invalid)
          if (saved) setDraft(undefined)
          return saved
        }} />}
      {!visible.length && !draft && !(event && board.calendarExpired) && <p>{empty}</p>}
      <ul>{visible.map(i => {
        const mine = !i.mirrored && i.owner === user && !!user
        const act = (action: string) => submit({ action, id: i.id, version: i.version })
        const when = event ? eventTime(i)
          : task ? date(i.start) : i.end ? t("Until ", "Hasta ") + date(i.end) : ""
        return <li key={i.id}>
          {event && <time className="k-day" dateTime={i.start}>
            <span>{new Date(i.start + "Z").toLocaleString(locale, { month: "short", timeZone: "UTC" })}</span>
            <b>{Number(i.start.slice(8, 10))}</b>
            <span>{i.start.slice(0, 4)}</span>
          </time>}
          <div className="k-detail">
          {when && <div className="k-date">{when}</div>}
          <strong className={i.done ? "k-done" : ""}>{i.mirrored && !i.title ? t("Untitled", "Sin título") : i.title || labels.busy}</strong>
          {task ? <div>{i.assignee || t("Anyone", "Cualquiera")}
            {i.repeat === "weekly" && t(" · Weekly", " · Cada semana")}
            {i.repeat === "daily" && t(" · Daily", " · Cada día")}
          </div> : i.mirrored ? <div>Apple Calendar</div> : user && <div>{i.owner} · {labels[i.audience]}</div>}
          </div>
          <div className="k-row">
            {task && !i.assignee && !i.done && <button onClick={() => act("claim")}>{t("Claim", "Me encargo")}</button>}
            {task && (mine || !i.assignee || i.assignee === user) && <button onClick={() => act("toggle")}>
              {i.done ? t("Reopen", "Reabrir") : i.repeat === "once" ? t("Done", "Hecha") : t("Done & repeat", "Hecha y repetir")}
            </button>}
            {mine && !draft && <button onClick={() => setDraft({ kind, item: i })}>{t("Edit", "Editar")}</button>}
          </div>
        </li>
      })}</ul>
      <div className="k-row">
        {preview && <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? t("Show fewer events", "Ver menos eventos") : t("Show all events", "Ver todos los eventos") + " · " + filtered.length}
        </button>}
        {items.some(past) && <button aria-pressed={history} onClick={() => setHistory(!history)}>
          {history ? t("Hide history", "Ocultar historial") : t("Show history", "Ver historial")}
        </button>}
      </div>
    </section>
  )
}

function Hub() {
  const { t } = useLanguage()
  const { board, busy, error, refresh, reloadBoard } = useBoard()
  const demo = localKazokuPreview() && board?.preview === true
  const submit: Submit = (body, invalid) => refresh(body, board?.csrf, invalid)
  return <div className="kazoku">
    {error !== 0 && <div className="k-row" role="alert">
      {error === 401 ? t("Sign in again with your household account.", "Inicia sesión de nuevo con tu cuenta familiar.")
        : error === 429 ? t("Too many attempts. Try again later.", "Demasiados intentos. Inténtalo más tarde.")
        : error === 409 ? t("This item changed or is unavailable. Refresh and reopen it.",
          "El elemento cambió o no está disponible. Actualiza y vuelve a abrirlo.")
        : t("Connect to home Wi-Fi and open AnteikuNET over HTTPS.", "Conéctate a la red de casa y abre AnteikuNET por HTTPS.")}
      <button onClick={() => void refresh()}>{t("Refresh", "Actualizar")}</button>
    </div>}
    {!board && !error && <p role="status">{t("Opening your home…", "Abriendo tu hogar…")}</p>}
    {busy && <p role="status">{t("Updating…", "Actualizando…")}</p>}
    {board && <fieldset disabled={busy}>
      {demo && <p className="k-demo">{t("Local demo · Example data only. Reset demo restores the sample board.",
        "Demo local · Solo datos de ejemplo. Reinicia la demo para restaurar el tablero.")}</p>}
      <div className="k-account">
        <div><strong>{board.user || t("Home network", "Red de casa")}</strong>
          {board.ownerSource && <span className="k-owner">{t("Owner", "Propietario")}</span>}
          <div>{t("Home time", "Hora de casa")} · {board.zone}</div></div>
        <FamilyAdmin preview={demo} ownerActive={!!board.ownerSource} boardCsrf={board.ownerSource ? board.csrf : undefined} changed={reloadBoard} />
        {board.user || demo ? <button className={demo ? undefined : "k-signout"} onClick={() => submit({ action: "logout" })}>
          {demo ? t("Reset demo", "Reiniciar demo")
            : board.ownerSource === "services" ? t("Sign out of Kazoku & Services", "Cerrar sesión en Kazoku y Servicios")
            : t("Sign out", "Cerrar sesión")}
        </button> :
          <form className="k-row" onSubmit={e => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            submit({ action: "login", user: String(data.get("user")).trim(), password: data.get("password") })
          }}>
            <label>{t("Member", "Miembro")}<input name="user" autoComplete="section-family username" autoCapitalize="none" spellCheck={false} required /></label>
            <label>{t("Password", "Contraseña")}<input type="password" name="password" autoComplete="section-family current-password" required /></label>
            <button className="k-primary">{t("Sign in", "Iniciar sesión")}</button>
          </form>}
      </div>
      {!board.user && <p className="k-hint">{t("Use your family login or your AnteikuNET owner login to open the board.",
        "Usa tu cuenta familiar o la cuenta del propietario de AnteikuNET para abrir el tablero.")}</p>}
      {/* A new session can reuse the same name. Drop its predecessor’s drafts but keep Admin open. */}
      <div className="k-grid" key={`${board.ownerSource ?? "member"}:${board.user}:${board.csrf}`}>
        <Section board={board} kind="event" submit={submit}>
          {board.ownerSource && <CalendarSharing csrf={board.csrf} changed={reloadBoard} />}
        </Section>
        {board.user && <div className="k-stack">
          <Section board={board} kind="task" submit={submit} />
          <ShoppingList board={board} submit={submit} />
        </div>}
        <Section board={board} kind="notice" submit={submit} />
      </div>
    </fieldset>}
  </div>
}

export default function Kazoku() {
  // Gatsby client navigation can skip the development server's HTTP redirect.
  const redirect = openStudioFromDev()
  React.useEffect(() => {
    if (redirect) window.location.replace(studioKazoku)
  }, [redirect])
  if (redirect) return <a href={studioKazoku}>Kazoku · AnteikuNET</a>
  return <Layout><Masthead kazoku /><Hub /></Layout>
}

export const Head: HeadFC = () => <SiteHead title="Kazoku · AnteikuNET" />
