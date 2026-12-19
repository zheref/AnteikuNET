import * as React from "react"
import type { Board, Item, Kind } from "../../ops/intranet/household.mts"
import { useLanguage } from "./Language"

export interface Draft { kind: Kind; item?: Item }
export type Submit = (body: Record<string, unknown>, invalid?: (field: string) => void) => Promise<boolean>

export function HouseholdForm({ board, draft, submit, close }: {
  board: Board; draft: Draft; submit: Submit; close: () => void
}) {
  const { t } = useLanguage()
  const { kind, item } = draft
  const event = kind === "event"
  const task = kind === "task"
  const [start, setStart] = React.useState(item?.start ?? (task ? board.today : ""))
  const [audience, setAudience] = React.useState<string>(item?.audience ?? (event ? "private" : "family"))
  const [error, setError] = React.useState("")
  const errorId = React.useId()
  const mark = (field: string) => error === field ? { "aria-invalid": true, "aria-describedby": errorId } : {}
  const message = (field: string, en: string, es: string) => error === field &&
    <span role="alert" id={errorId}>{t(en, es)}</span>
  const inactive = item?.assignee && !board.members.includes(item.assignee)
  const heading = event ? t("Event", "Evento") : task ? t("Task", "Tarea") : t("Notice", "Aviso")
  return (
    <form className="k-form" onSubmit={e => {
      e.preventDefault()
      setError("")
      submit({ ...Object.fromEntries(new FormData(e.currentTarget)), kind, id: item?.id,
        version: item?.version, action: item ? "edit" : "create" }, setError)
    }}>
      <h3>{heading}</h3>
      <label>{t("Title", "Título")}
        <input {...mark("title")} autoFocus name="title" required maxLength={240} defaultValue={item?.title} />
        {message("title", "Enter a title.", "Escribe un título.")}
      </label>
      {event && <div className="k-row">
        <label>{t("Starts", "Inicio")}<input type="datetime-local" name="start" {...mark("start")} required
          value={start} onChange={e => setStart(e.target.value)} />
          {message("start", "Choose a valid start time.", "Elige una hora de inicio válida.")}</label>
        <label>{t("Ends", "Fin")}<input type="datetime-local" name="end" {...mark("end")} required min={start}
          defaultValue={item?.end} />
          {message("end", "Choose an end after the start.", "Elige un final posterior al inicio.")}</label>
      </div>}
      {kind === "notice" && <label>{t("Expires (optional)", "Vence (opcional)")}
        <input type="datetime-local" name="end" {...mark("end")} defaultValue={item?.end} />
        {message("end", "Choose a future time.", "Elige una hora futura.")}
      </label>}
      {task ? <div className="k-row">
        <label>{t("Due", "Fecha límite")}<input type="date" required name="start" {...mark("start")} defaultValue={start} />
          {message("start", "Choose a valid date.", "Elige una fecha válida.")}</label>
        <label>{t("Assigned to", "Responsable")}<select name="assignee" {...mark("assignee")} defaultValue={item?.assignee}>
          {inactive && <option value={item?.assignee}>{item?.assignee} · {t("Inactive", "Inactivo")}</option>}
          <option value="">{t("Anyone", "Cualquiera")}</option>
          {board.members.map(name => <option key={name}>{name}</option>)}
        </select>
          {message("assignee", "Choose an active member or Anyone.", "Elige un miembro activo o Cualquiera.")}</label>
        <label>{t("Repeat", "Repetir")}<select name="repeat" defaultValue={item?.repeat}>
          <option value="once">{t("Once", "Una vez")}</option>
          <option value="daily">{t("Daily", "Cada día")}</option>
          <option value="weekly">{t("Weekly", "Cada semana")}</option>
        </select></label>
      </div> : <label>{t("Visible to", "Visible para")}
        <select name="audience" value={audience} onChange={e => setAudience(e.target.value)}>
          {event && <option value="private">{t("Only me", "Solo yo")}</option>}
          {event && <option value="busy">{t("Family · busy time only", "Familia · solo horario ocupado")}</option>}
          <option value="family">{t("Family", "Familia")}</option>
          <option value="lan">{t("Everyone on home Wi-Fi", "Todos en la red de casa")}</option>
        </select>
      </label>}
      {audience === "lan" && <p>{t("Anyone on the home network can read this without signing in.",
        "Todos en la red de casa podrán leer esto sin iniciar sesión.")}</p>}
      <div className="k-row">
        <button className="k-primary">{t("Save", "Guardar")}</button>
        <button type="button" onClick={close}>{t("Cancel", "Cancelar")}</button>
        {item && <button type="button" onClick={() => {
          if (window.confirm(t("Delete this item?", "¿Eliminar este elemento?"))) {
            submit({ action: "delete", id: item.id, version: item.version })
          }
        }}>{t("Delete", "Eliminar")}</button>}
      </div>
    </form>
  )
}
