import * as React from "react"
import type { Account } from "../../ops/intranet/household.mts"
import { fetchControlStatus } from "../lib/control"
import { useLanguage } from "./Language"

type Admin = { csrf: string; accounts: Account[]; expires: number }
type Field = "name" | "password" | "confirm"
type Action = "create" | "restore" | "reset"

export default function FamilyAdmin({ changed, preview = false }: { changed: () => void; preview?: boolean }) {
  const { t } = useLanguage()
  const dialog = React.useRef<HTMLDialogElement>(null)
  const [open, setOpen] = React.useState(false)
  const [admin, setAdmin] = React.useState<Admin>()
  const [viaControl, setViaControl] = React.useState(false)
  const [checking, setChecking] = React.useState(false)
  const [pending, setPending] = React.useState(false)
  const [edit, setEdit] = React.useState<{ action: Action; name: string }>()
  const [message, setMessage] = React.useState("")
  const [error, setError] = React.useState("")
  const [issue, setIssue] = React.useState<{ field: Field; text: string }>()
  const errorId = React.useId()
  const mark = (field: Field) => issue?.field === field ? { "aria-invalid": true, "aria-describedby": errorId } : {}
  const hint = (field: Field) => issue?.field === field && <p role="alert" id={errorId}>{issue.text}</p>
  const close = () => {
    // The owner token is only usable together with the in-memory CSRF value.
    if (admin) void fetch("/api/kazoku/admin", {
      method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": admin.csrf },
      body: JSON.stringify({ action: "logout" }), keepalive: true,
    }).catch(() => {})
    setAdmin(undefined)
    setViaControl(false)
    setOpen(false)
    setMessage("")
    setError("")
    setEdit(undefined)
  }
  React.useEffect(() => {
    if (open) dialog.current?.showModal()
  }, [open])
  React.useEffect(() => {
    if (!admin) return
    const lock = () => { setAdmin(undefined); setEdit(undefined); setMessage("") }
    const timer = preview ? undefined : window.setTimeout(lock, Math.max(0, admin.expires - Date.now()))
    window.addEventListener("pagehide", lock)
    return () => { window.clearTimeout(timer); window.removeEventListener("pagehide", lock) }
  }, [admin, preview])
  const send = async (body: Record<string, unknown>) => {
    setPending(true)
    setError("")
    setIssue(undefined)
    setMessage("")
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 15000)
    const opening = body.action === "unlock" || body.action === "preview"
    setChecking(opening)
    try {
      let csrf = admin?.csrf ?? ""
      if (body.action === "unlock") {
        // A family session never authenticates the owner. Only exchange a current
        // service session, and only after an explicit click on Admin.
        const control = await fetchControlStatus((url, init) => fetch(url, { ...init, signal: controller.signal }))
        if (!control.signedIn || !control.csrf) return
        csrf = control.csrf
      }
      const res = await fetch("/api/kazoku/admin", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        body: JSON.stringify(body), cache: "no-store", signal: controller.signal,
      })
      if (res.status === 409 && edit?.action === "create") {
        setIssue({ field: "name", text: t("That name is taken. Choose another.", "Ese nombre ya existe. Elige otro.") })
        return
      }
      if (res.status === 422 && edit) {
        const { field } = await res.json()
        if (field === "name" && edit.action === "create") {
          setIssue({ field, text: t("Choose a different member name.", "Elige otro nombre de miembro.") })
          return
        }
        if (field === "password") {
          setIssue({ field, text: t("Choose a stronger password without the member name.",
            "Elige una contraseña más segura sin el nombre del miembro.") })
          return
        }
      }
      if (!res.ok) throw res.status
      setAdmin(await res.json())
      setEdit(undefined)
      if (opening || body.action === "login") {
        setViaControl(body.action === "unlock")
      } else {
        setMessage(t("Account updated.", "Cuenta actualizada."))
        changed()
      }
    } catch (code) {
      if (code === 401 || code === 403) {
        setAdmin(undefined)
        setEdit(undefined)
      }
      setError(body.action === "unlock" && (code === 401 || code === 403)
        ? t("Your service session expired. Sign in below.", "Tu sesión de servicios caducó. Inicia sesión aquí.")
        : code === 401 && body.action === "login"
          ? t("Check the username and password you use to control services. Family accounts cannot unlock Admin.",
            "Verifica el usuario y la contraseña que usas para controlar los servicios. Las cuentas familiares no permiten administrar.")
        : code === 401 ? t("Your admin session expired. Sign in again.", "Tu sesión de administración caducó. Vuelve a iniciar sesión.")
        : code === 403 ? t("Access denied. Refresh Kazoku over home HTTPS.", "Acceso denegado. Recarga Kazoku por HTTPS en casa.")
        : code === 409 ? t("That name is taken or its status changed.", "El nombre ya existe o su estado cambió.")
        : code === 422 ? t("Check the name and use a stronger password.", "Revisa el nombre y usa una contraseña más segura.")
        : code === 429 ? t("Too many attempts. Try again later.", "Demasiados intentos. Inténtalo más tarde.")
        : t("Administration unavailable. Try again.", "Administración no disponible. Inténtalo de nuevo."))
    } finally {
      window.clearTimeout(timeout)
      setChecking(false)
      setPending(false)
    }
  }
  const begin = (action: Action, name = "") => {
    setEdit({ action, name })
    setError("")
    setIssue(undefined)
    setMessage("")
  }
  const create = t("Add member", "Añadir miembro")
  const reset = t("Reset password", "Cambiar contraseña")
  const restore = t("Restore", "Reactivar")
  const disable = t("Disable", "Desactivar")
  return <>
    <button type="button" onClick={() => {
      setOpen(true)
      void send({ action: preview ? "preview" : "unlock" })
    }}><span aria-hidden="true">⚙︎ </span>{t("Admin", "Administrar")}</button>
    {open && <dialog className="k-admin" ref={dialog} aria-labelledby="family-title"
      onCancel={e => { e.preventDefault(); if (!pending) close() }}>
      <div className="k-row">
        <h2 id="family-title">{t("Family accounts", "Cuentas familiares")}</h2>
        <button disabled={pending} onClick={close}>{admin && !preview && !viaControl ? t("Lock & close", "Bloquear y cerrar") : t("Close", "Cerrar")}</button>
      </div>
      {preview && <p className="k-demo">{t("Local demo · Read-only sample accounts.", "Demo local · Cuentas de ejemplo de solo lectura.")}</p>}
      {admin && viaControl && <p>{t("Unlocked with your service login. Closing this panel keeps you signed in. On shared devices, sign out in ",
        "Usaste tu sesión de servicios. Cerrar este panel mantiene tu sesión abierta. En equipos compartidos, cierra sesión en ")}
        <a href="/">{t("Services", "Servicios")}</a>.</p>}
      <fieldset disabled={pending}>
        {!admin ? checking || preview ? null : <form className="k-form" onSubmit={e => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          e.currentTarget.querySelector<HTMLInputElement>("input[type=password]")!.value = ""
          void send({ action: "login", user: String(data.get("user")).trim(), password: data.get("password") })
        }}>
          <p>{t("Use the same AnteikuNET login you use to start and stop services. Family members sign in on the board. Admin locks after 10 minutes.",
            "Usa las mismas credenciales de AnteikuNET que usas para iniciar y detener servicios. Tu familia inicia sesión en el tablero. Este panel se bloquea en 10 minutos.")}</p>
          <label>{t("Owner", "Propietario")}<input required name="user" autoCapitalize="none" spellCheck={false} autoComplete="section-owner username" /></label>
          <label>{t("Owner password", "Contraseña del propietario")}<input required name="password" type="password" autoComplete="section-owner current-password" /></label>
          {error && <p role="alert">{error}</p>}
          <button className="k-primary">{t("Unlock", "Desbloquear")}</button>
        </form> : edit ? <form className="k-form" onChange={e => {
          const name = (e.target as HTMLInputElement).name
          if (issue?.field === name || (issue?.field === "confirm" && name === "password")) setIssue(undefined)
        }} onSubmit={e => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          if (data.get("password") !== data.get("confirm")) {
            setError("")
            setIssue({ field: "confirm", text: t("Passwords do not match.", "Las contraseñas no coinciden.") })
            return
          }
          void send({ ...edit, name: edit.name || data.get("name"), password: data.get("password") })
        }}>
          <h3>{edit.action === "create" ? create : (edit.action === "reset" ? reset : restore) + " · " + edit.name}</h3>
          {edit.action === "create" ? <div>
            <label>{t("Member name", "Nombre del miembro")}
              <input {...mark("name")} required name="name" maxLength={64} pattern="[a-zA-Z0-9._@\-]+" autoCapitalize="none" autoComplete="off" />
              <small>{t("Letters A–Z, numbers, dot, dash, @ or underscore.", "Letras A–Z, números, punto, guion, @ o guion bajo.")}</small>
            </label>
            {hint("name")}
          </div> : <p>{t("Only for the original member. This gives access to their saved entries and signs out old sessions.",
            "Solo para el miembro original. Da acceso a sus datos guardados y cierra las sesiones anteriores.")}</p>}
          <div>
            <label>{t("New password", "Nueva contraseña")}
              <input {...mark("password")} required type="password" name="password" minLength={12} maxLength={1024} autoComplete="new-password" />
              <small>{t("At least 12 characters, without the member name.", "Al menos 12 caracteres, sin el nombre del miembro.")}</small>
            </label>
            {hint("password")}
          </div>
          <div>
            <label>{t("Confirm password", "Confirmar contraseña")}
              <input {...mark("confirm")} required type="password" name="confirm" autoComplete="new-password" />
            </label>
            {hint("confirm")}
          </div>
          <div className="k-row">
            <button className="k-primary">{t("Save account", "Guardar cuenta")}</button>
            <button type="button" onClick={() => { setEdit(undefined); setError("") }}>{t("Cancel", "Cancelar")}</button>
          </div>
        </form> : <>
          <ul>{admin.accounts.map(({ name, active }) => <li key={name}>
            <strong>{name}</strong> · {active ? t("Active", "Activo") : t("Disabled", "Inactivo")}
            {!preview && <div className="k-row">
              <button onClick={() => begin(active ? "reset" : "restore", name)}>{active ? reset : restore}</button>
              {active && <button onClick={() => {
                if (window.confirm(t(`Disable ${name}? Their data will be kept.`, `¿Desactivar a ${name}? Se conservarán sus datos.`))) {
                  void send({ action: "disable", name })
                }
              }}>{disable}</button>}
            </div>}
          </li>)}</ul>
          {!preview && <button className="k-primary" onClick={() => begin("create")}>+ {create}</button>}
        </>}
      </fieldset>
      {error && (admin || preview) && <p role="alert">{error}</p>}
      <p role="status">{pending ? t("Working…", "Procesando…") : message}</p>
    </dialog>}
  </>
}
