import * as React from "react"
import type { Account } from "../../ops/intranet/household.mts"
import { useLanguage } from "./Language"

type Admin = { csrf: string; accounts: Account[]; expires: number }
type Action = "create" | "restore" | "reset"

export default function FamilyAdmin({ changed }: { changed: () => void }) {
  const { t } = useLanguage()
  const dialog = React.useRef<HTMLDialogElement>(null)
  const [open, setOpen] = React.useState(false)
  const [admin, setAdmin] = React.useState<Admin>()
  const [pending, setPending] = React.useState(false)
  const [edit, setEdit] = React.useState<{ action: Action; name: string }>()
  const [message, setMessage] = React.useState("")
  const [error, setError] = React.useState("")
  const close = () => {
    // The owner token is only usable together with the in-memory CSRF value.
    if (admin) void fetch("/api/kazoku/admin", {
      method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": admin.csrf },
      body: JSON.stringify({ action: "logout" }), keepalive: true,
    }).catch(() => {})
    setAdmin(undefined)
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
    const timer = window.setTimeout(lock, Math.max(0, admin.expires - Date.now()))
    window.addEventListener("pagehide", lock)
    return () => { window.clearTimeout(timer); window.removeEventListener("pagehide", lock) }
  }, [admin])
  const send = async (body: Record<string, unknown>) => {
    setPending(true)
    setError("")
    setMessage("")
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 15000)
    try {
      const res = await fetch("/api/kazoku/admin", {
        method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": admin?.csrf ?? "" },
        body: JSON.stringify(body), cache: "no-store", signal: controller.signal,
      })
      if (!res.ok) throw res.status
      setAdmin(await res.json())
      setEdit(undefined)
      if (body.action !== "login") {
        setMessage(t("Account updated.", "Cuenta actualizada."))
        changed()
      }
    } catch (code) {
      if (code === 401 || code === 403) {
        setAdmin(undefined)
        setEdit(undefined)
      }
      setError(code === 401 || code === 403 ? t("Sign in with the AnteikuNET owner account.", "Usa la cuenta del propietario de AnteikuNET.")
        : code === 409 ? t("That name is taken or its status changed.", "El nombre ya existe o su estado cambió.")
        : code === 422 ? t("Check the name and use a stronger password.", "Revisa el nombre y usa una contraseña más segura.")
        : code === 429 ? t("Too many attempts. Try again later.", "Demasiados intentos. Inténtalo más tarde.")
        : t("Administration unavailable. Try again.", "Administración no disponible. Inténtalo de nuevo."))
    } finally {
      window.clearTimeout(timeout)
      setPending(false)
    }
  }
  const begin = (action: Action, name = "") => {
    setEdit({ action, name })
    setError("")
    setMessage("")
  }
  const create = t("Add member", "Añadir miembro")
  const reset = t("Reset password", "Cambiar contraseña")
  const restore = t("Restore", "Reactivar")
  const disable = t("Disable", "Desactivar")
  return <>
    <button type="button" onClick={() => setOpen(true)}><span aria-hidden="true">⚙︎ </span>{t("Admin", "Administrar")}</button>
    {open && <dialog className="k-admin" ref={dialog} aria-labelledby="family-title"
      onCancel={e => { e.preventDefault(); if (!pending) close() }}>
      <div className="k-row">
        <h2 id="family-title">{t("Family accounts", "Cuentas familiares")}</h2>
        <button disabled={pending} onClick={close}>{admin ? t("Lock & close", "Bloquear y cerrar") : t("Close", "Cerrar")}</button>
      </div>
      <fieldset disabled={pending}>
        {!admin ? <form className="k-form" onSubmit={e => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          e.currentTarget.reset()
          void send({ action: "login", user: data.get("user"), password: data.get("password") })
        }}>
          <p>{t("Use the AnteikuNET owner login. This panel locks after 10 minutes.",
            "Usa la cuenta del propietario de AnteikuNET. Este panel se bloquea en 10 minutos.")}</p>
          <label>{t("Owner", "Propietario")}<input required name="user" autoCapitalize="none" autoComplete="username" /></label>
          <label>{t("Owner password", "Contraseña del propietario")}<input required name="password" type="password" autoComplete="current-password" /></label>
          <button className="k-primary">{t("Unlock", "Desbloquear")}</button>
        </form> : edit ? <form className="k-form" onSubmit={e => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          if (data.get("password") !== data.get("confirm")) {
            setError(t("Passwords do not match.", "Las contraseñas no coinciden."))
            return
          }
          void send({ ...edit, name: edit.name || data.get("name"), password: data.get("password") })
        }}>
          <h3>{edit.action === "create" ? create : (edit.action === "reset" ? reset : restore) + " · " + edit.name}</h3>
          {edit.action === "create" ? <label>{t("Member name", "Nombre del miembro")}
            <input required name="name" maxLength={64} pattern="[a-zA-Z0-9._@\-]+" autoCapitalize="none" autoComplete="off" />
            <small>{t("Letters A–Z, numbers, dot, dash, @ or underscore.", "Letras A–Z, números, punto, guion, @ o guion bajo.")}</small>
          </label> : <p>{t("Only for the original member. This gives access to their saved entries and signs out old sessions.",
            "Solo para el miembro original. Da acceso a sus datos guardados y cierra las sesiones anteriores.")}</p>}
          <label>{t("New password", "Nueva contraseña")}
            <input required type="password" name="password" minLength={12} maxLength={1024} autoComplete="new-password" />
            <small>{t("At least 12 characters, without the member name.", "Al menos 12 caracteres, sin el nombre del miembro.")}</small>
          </label>
          <label>{t("Confirm password", "Confirmar contraseña")}<input required type="password" name="confirm" autoComplete="new-password" /></label>
          <div className="k-row">
            <button className="k-primary">{t("Save account", "Guardar cuenta")}</button>
            <button type="button" onClick={() => { setEdit(undefined); setError("") }}>{t("Cancel", "Cancelar")}</button>
          </div>
        </form> : <>
          <ul>{admin.accounts.map(({ name, active }) => <li key={name}>
            <strong>{name}</strong> · {active ? t("Active", "Activo") : t("Disabled", "Inactivo")}
            <div className="k-row">
              <button onClick={() => begin(active ? "reset" : "restore", name)}>{active ? reset : restore}</button>
              {active && <button onClick={() => {
                if (window.confirm(t(`Disable ${name}? Their data will be kept.`, `¿Desactivar a ${name}? Se conservarán sus datos.`))) {
                  void send({ action: "disable", name })
                }
              }}>{disable}</button>}
            </div>
          </li>)}</ul>
          <button className="k-primary" onClick={() => begin("create")}>+ {create}</button>
        </>}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <p role="status">{pending ? t("Working…", "Procesando…") : message}</p>
    </dialog>}
  </>
}
