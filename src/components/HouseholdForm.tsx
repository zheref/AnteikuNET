import * as React from "react"
import type { Board, Item, Kind } from "../../ops/intranet/household.mts"
import { useLanguage } from "./Language"

export interface Draft { kind: Kind; item?: Item }
export type Submit = (body: Record<string, unknown>) => Promise<boolean>

export function HouseholdForm({ board, draft, submit, close }: {
  board: Board; draft: Draft; submit: Submit; close: () => void
}) {
  const { t } = useLanguage()
  const { kind, item } = draft
  const event = kind === "event"
  const task = kind === "task"
  const [start, setStart] = React.useState(item?.start ?? (task ? board.today : ""))
  const [audience, setAudience] = React.useState<string>(item?.audience ?? (event ? "private" : "family"))
  const heading = event ? t("Event", "Evento") : task ? t("Task", "Tarea") : t("Notice", "Aviso")
  return (
    <form className="k-form" onSubmit={e => {
      e.preventDefault()
      submit({ ...Object.fromEntries(new FormData(e.currentTarget)), kind, id: item?.id,
        version: item?.version, action: item ? "edit" : "create" })
    }}>
      <h3>{heading}</h3>
      <label>{t("Title", "Título")}
        <input autoFocus name="title" required maxLength={240} defaultValue={item?.title} />
      </label>
      {event && <div className="k-row">
        <label>{t("Starts", "Inicio")}<input type="datetime-local" name="start" required
          value={start} onChange={e => setStart(e.target.value)} /></label>
        <label>{t("Ends", "Fin")}<input type="datetime-local" name="end" required min={start}
          defaultValue={item?.end} /></label>
      </div>}
      {kind === "notice" && <label>{t("Expires (optional)", "Vence (opcional)")}
        <input type="datetime-local" name="end" defaultValue={item?.end} />
      </label>}
      {task ? <div className="k-row">
        <label>{t("Due", "Fecha límite")}<input type="date" required name="start" defaultValue={start} /></label>
        <label>{t("Assigned to", "Responsable")}<select name="assignee" defaultValue={item?.assignee}>
          <option value="">{t("Anyone", "Cualquiera")}</option>
          {board.members.map(name => <option key={name}>{name}</option>)}
        </select></label>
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
