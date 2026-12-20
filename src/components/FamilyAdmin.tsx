import * as React from "react"
import type { Account } from "../../ops/intranet/household.mts"
import { fetchControlStatus } from "../lib/control"
import { useLanguage } from "./Language"
import CalendarRetention from "./CalendarRetention"

type Admin = { csrf: string; accounts: Account[]; expires: number; ownerLinked: boolean }
type Field = "name" | "password" | "confirm" | "newName" | "confirmName"
type Action = "create" | "restore" | "reset" | "linkOwner" | "delete" | "rename"

export default function FamilyAdmin({ changed, preview = false, ownerActive = false, boardCsrf }: {
  changed: () => void; preview?: boolean; ownerActive?: boolean; boardCsrf?: string
}) {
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
  const helperId = React.useId()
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
  // The linked profile can change names without losing its owner privileges.
  // A sign-out in another tab should also clear any open admin roster.
  const wasOwner = React.useRef(ownerActive)
  React.useEffect(() => {
    if (wasOwner.current && !ownerActive) {
      setAdmin(undefined)
      setEdit(undefined)
      setOpen(false)
      setMessage("")
      setError("")
    }
    wasOwner.current = ownerActive
  }, [ownerActive])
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
      if (res.status === 409 && (edit?.action === "create" || edit?.action === "rename")) {
        setIssue({ field: edit.action === "rename" ? "newName" : "name", text: t("That name is taken. Choose another.", "Ese nombre ya existe. Elige otro.") })
        return
      }
      if (res.status === 422 && edit) {
        if (edit.action === "linkOwner") {
          setIssue({ field: "password", text: t("Check the selected profile and its family password.",
            "Verifica el perfil elegido y su contraseña familiar.") })
          return
        }
        const { field } = await res.json()
        if (field === "confirmName" || field === "newName") {
          setIssue({ field, text: field === "newName" ? t("Choose another member name.", "Elige otro nombre de miembro.")
            : t("Type the exact member name.", "Escribe el nombre exacto del miembro.") })
          return
        }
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
        setMessage(body.action === "linkOwner"
          ? t("Profile linked. Use your owner login from now on.", "Perfil vinculado. En adelante, usa tu cuenta de propietario.")
          : body.action === "delete" ? t("Account deleted.", "Cuenta eliminada.")
          : t("Account updated.", "Cuenta actualizada."))
      }
      if (!preview && (body.action !== "unlock" || !ownerActive)) changed()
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
  const profiles = admin?.accounts.filter(a => a.active && !a.owner) ?? []
  const link = t("Link existing profile", "Vincular perfil existente")
  const cancel = <button type="button" onClick={() => { setEdit(undefined); setError(""); setIssue(undefined) }}>
    {t("Cancel", "Cancelar")}
  </button>
  const create = t("Add member", "Añadir miembro")
  const rename = t("Rename", "Cambiar nombre")
  const remove = t("Delete account", "Eliminar cuenta")
  const reset = t("Reset password", "Cambiar contraseña")
  const restore = t("Restore", "Reactivar")
  const disable = t("Disable", "Desactivar")
  return <>
    <div className="k-row">
      <span id={helperId}>{t("Manage accounts", "Gestionar cuentas")}</span>
      <button type="button" aria-describedby={helperId} onClick={() => {
        setOpen(true)
        void send({ action: preview ? "preview" : "unlock" })
      }}><span aria-hidden="true">⚙︎ </span>{t("Admin", "Administrar")}</button>
    </div>
    {open && <dialog className="k-admin" ref={dialog} aria-labelledby="family-title"
      onCancel={e => { e.preventDefault(); if (!pending) close() }}>
      <div className="k-row">
        <h2 id="family-title">{t("Family accounts", "Cuentas familiares")}</h2>
        <button disabled={pending} onClick={close}>{admin && !preview && !viaControl ? t("Lock & close", "Bloquear y cerrar") : t("Close", "Cerrar")}</button>
      </div>
      {preview && <p className="k-demo">{t("Local demo · Read-only sample accounts.", "Demo local · Cuentas de ejemplo de solo lectura.")}</p>}
      {admin && viaControl && <p>{t("Unlocked with your service login. Closing this panel keeps you signed in. On shared devices, choose Sign out of Kazoku & Services on the board.",
        "Usaste tu sesión de servicios. Cerrar este panel mantiene tu sesión abierta. En equipos compartidos, elige Cerrar sesión en Kazoku y Servicios en el tablero.")}</p>}
      {admin && !preview && !viaControl && <p>{t("Lock & close leaves you signed in to Kazoku. On a shared device, also choose Sign out on the board.",
        "Bloquear y cerrar mantiene tu sesión de Kazoku abierta. En equipos compartidos, elige también Cerrar sesión en el tablero.")}</p>}
      <fieldset disabled={pending}>
        {!admin ? checking || preview ? null : <form className="k-form" onSubmit={e => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          e.currentTarget.querySelector<HTMLInputElement>("input[type=password]")!.value = ""
          void send({ action: "login", user: String(data.get("user")).trim(), password: data.get("password") })
        }}>
          <p>{t("Use the same AnteikuNET login you use to start and stop services. This also signs you in to Kazoku. Admin locks after 10 minutes.",
            "Usa las mismas credenciales de AnteikuNET que usas para iniciar y detener servicios. También iniciarás sesión en Kazoku. Este panel se bloquea en 10 minutos.")}</p>
          <label>{t("Owner", "Propietario")}<input required name="user" autoCapitalize="none" spellCheck={false} autoComplete="section-owner username" /></label>
          <label>{t("Owner password", "Contraseña del propietario")}<input required name="password" type="password" autoComplete="section-owner current-password" /></label>
          {error && <p role="alert">{error}</p>}
          <button className="k-primary">{t("Unlock", "Desbloquear")}</button>
        </form> : edit?.action === "delete" ? <form className="k-form" onChange={() => setIssue(undefined)} onSubmit={e => {
          e.preventDefault()
          const confirmName = new FormData(e.currentTarget).get("confirmName")
          if (confirmName !== edit.name) {
            setIssue({ field: "confirmName", text: t("Type the exact member name.", "Escribe el nombre exacto del miembro.") })
            return
          }
          void send({ ...edit, confirmName })
        }}>
          <h3>{remove} · {edit.name}</h3>
          <p>{t("This permanently deletes this account and every entry they created. Their other assigned tasks become unassigned. To keep their data, cancel and use Disable instead.",
            "Se eliminarán para siempre la cuenta y todas las entradas que creó. Las demás tareas a su cargo quedarán sin asignar. Para conservar sus datos, cancela y usa Desactivar.")}</p>
          <div>
            <label>{t("Confirm member name", "Confirma el nombre del miembro")}
              <input {...mark("confirmName")} required name="confirmName" autoComplete="off" spellCheck={false} autoCapitalize="none" />
            </label>
            {hint("confirmName")}
          </div>
          <div className="k-row">
            {cancel}
            <button className="k-danger">{t("Delete permanently", "Eliminar para siempre")}</button>
          </div>
        </form> : edit?.action === "rename" ? <form className="k-form" onChange={() => setIssue(undefined)} onSubmit={e => {
          e.preventDefault()
          void send({ ...edit, newName: new FormData(e.currentTarget).get("newName") })
        }}>
          <h3>{rename} · {edit.name}</h3>
          <p>{admin.accounts.find(account => account.name === edit.name)?.active
            ? t("The member keeps their password and entries. They’ll sign in again with the new name.",
              "El miembro conserva su contraseña y sus entradas. Deberá iniciar sesión con el nuevo nombre.")
            : t("The member keeps their entries. The account stays disabled until you choose Restore and set a new password.",
              "El miembro conserva sus entradas. La cuenta seguirá inactiva hasta que elijas Reactivar y establezcas una contraseña nueva.")}</p>
          <div>
            <label>{t("New member name", "Nuevo nombre del miembro")}
              <input {...mark("newName")} required name="newName" defaultValue={edit.name} maxLength={64}
                autoCapitalize="none" spellCheck={false} autoComplete="off" />
            </label>
            {hint("newName")}
          </div>
          <div className="k-row">
            <button className="k-primary">{t("Save name", "Guardar nombre")}</button>
            {cancel}
          </div>
        </form> : edit?.action === "linkOwner" ? <form className="k-form" onChange={() => setIssue(undefined)} onSubmit={e => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          e.currentTarget.querySelector<HTMLInputElement>("input[type=password]")!.value = ""
          void send({ action: "linkOwner", name: data.get("name"), password: data.get("password") })
        }}>
          <h3>{link}</h3>
          <p>{t("Choose only your own profile. You’ll keep its name, history and assignments together with your owner entries. This permanent link ends its old sessions and retires its family password.",
            "Elige solo tu perfil. Conservarás su nombre, historial y tareas junto con tus entradas de propietario. Este vínculo permanente cierra sus sesiones anteriores y desactiva la contraseña familiar.")}</p>
          <label>{t("Family profile", "Perfil familiar")}
            <select required name="name" defaultValue="" autoComplete="off">
              <option value="" disabled>{t("Choose your profile", "Elige tu perfil")}</option>
              {profiles.map(({ name }) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <div>
            <label>{t("Family password", "Contraseña familiar")}
              <input {...mark("password")} required type="password" name="password" autoComplete="off" maxLength={1024} />
            </label>
            {hint("password")}
          </div>
          <div className="k-row">
            <button className="k-primary">{t("Link profile permanently", "Vincular perfil permanentemente")}</button>
            {cancel}
          </div>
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
            {cancel}
          </div>
        </form> : <>
          {ownerActive && boardCsrf && !preview && <CalendarRetention key={boardCsrf} csrf={boardCsrf} changed={changed} />}
          {!preview && <button className="k-primary" onClick={() => begin("create")}>+ {create}</button>}
          <ul>{admin.accounts.map(({ name, active, owner }) => <li key={name}>
            <strong>{name}</strong>{owner ? <span className="k-owner">{t("Owner", "Propietario")}</span>
              : " · " + (active ? t("Active", "Activo") : t("Disabled", "Inactivo"))}
            {owner && !preview && !admin.ownerLinked && profiles.length > 0 &&
              <div className="k-row"><button onClick={() => begin("linkOwner")}>{link}</button></div>}
            {!owner && !preview && <div className="k-row">
              <button onClick={() => begin("rename", name)}>{rename}</button>
              <button onClick={() => begin(active ? "reset" : "restore", name)}>{active ? reset : restore}</button>
              {active && <button onClick={() => {
                if (window.confirm(t(`Disable ${name}? Their data will be kept.`, `¿Desactivar a ${name}? Se conservarán sus datos.`))) {
                  void send({ action: "disable", name })
                }
              }}>{disable}</button>}
              <button className="k-danger" onClick={() => begin("delete", name)}>{remove}</button>
            </div>}
          </li>)}</ul>
        </>}
      </fieldset>
      {error && (admin || preview) && <p role="alert">{error}</p>}
      <p role="status">{pending ? t("Working…", "Procesando…") : message}</p>
    </dialog>}
  </>
}
