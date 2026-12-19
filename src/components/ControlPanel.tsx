import * as React from "react"
import { useLanguage } from "./Language"
import { spanishControlMessage, type ControlStatus } from "../lib/control"

export interface ControlPanelProps {
  status: ControlStatus | null
  signingIn: boolean
  signInError: string | null
  onSignIn(user: string, password: string): Promise<boolean>
  onSignOut(): Promise<void>
  /** Forget the last sign-in error, when the form is opened or dismissed. */
  onDismissError?(): void
}

/**
 * The sign-in for service control (ANT#9). The dashboard stays open to view
 * (OQ-2); signing in only adds Start, Stop and Restart to the cards that can
 * be controlled. When control cannot work here, the panel says why (AC-6, AC-7).
 *
 * One status line stays mounted and only its words change, so each change is
 * announced. Focus never falls to the page: after signing in it moves to Sign
 * out, and after Cancel or signing out it moves to Sign in.
 */
const ControlPanel: React.FC<ControlPanelProps> = ({ status, signingIn, signInError, onSignIn, onSignOut, onDismissError }) => {
  const { t } = useLanguage()
  const [open, setOpen] = React.useState(false)
  const [user, setUser] = React.useState("")
  const [password, setPassword] = React.useState("")
  const ready = Boolean(status?.supported && status.credentialsReady && status.available)
  const showForm = ready && !status?.signedIn && open
  const dialog = React.useRef<HTMLDialogElement>(null)
  const userField = React.useRef<HTMLInputElement>(null)
  const signInButton = React.useRef<HTMLButtonElement>(null)
  const signOutButton = React.useRef<HTMLButtonElement>(null)
  const focusNext = React.useRef<"signIn" | "signOut" | null>(null)

  React.useEffect(() => {
    if (!showForm || !dialog.current) return
    if (dialog.current.showModal) dialog.current.showModal()
    else dialog.current.open = true
    userField.current?.focus()
  }, [showForm])
  React.useEffect(() => {
    const target = focusNext.current === "signOut" ? signOutButton.current : focusNext.current === "signIn" ? signInButton.current : null
    if (target) {
      target.focus()
      focusNext.current = null
    }
  })

  if (!status) return null

  const openForm = () => {
    onDismissError?.()
    setOpen(true)
  }
  const cancel = () => {
    onDismissError?.()
    setOpen(false)
    setPassword("")
    focusNext.current = "signIn"
  }
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (signingIn) return
    const ok = await onSignIn(user.trim(), password)
    setPassword("")
    if (ok) {
      focusNext.current = "signOut"
      setOpen(false)
    }
  }
  const signOut = async () => {
    focusNext.current = "signIn"
    await onSignOut()
  }

  const note = !ready
    ? t(status.reason ?? "", !status.supported ? "Este servidor no permite administrar los servicios."
      : !status.credentialsReady ? "No hay credenciales configuradas para este panel."
      : "No se pueden administrar los servicios en este momento.")
    : status.signedIn
      ? t("Signed in. Start, stop or restart a service from its card.", "Sesión iniciada. Puedes administrar los servicios desde sus tarjetas.")
      : t("Sign in to start, stop or restart services.", "Inicia sesión para iniciar, detener o reiniciar los servicios.")
  const errorId = "control-error"

  return (
    <section className="control" aria-labelledby="control-title">
      <h2 className="visually-hidden" id="control-title">
        {t("Service controls", "Administración de servicios")}
      </h2>
      <p className={ready ? "control__note visually-hidden" : "control__note"} role="status">
        {note}
      </p>
      {status.signedIn ? (
        <button aria-label={t("Sign out", "Cerrar sesión")} ref={signOutButton} type="button" className="control__button" onClick={() => void signOut()}>
          <span>{t("Sign out", "Cerrar sesión")}</span>
          <svg className="control__icon" width="20" height="20" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M10 12h11m-5-5 5 5-5 5M11 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h6" />
          </svg>
        </button>
      ) : ready && !open ? (
        <button aria-label={t("Sign in", "Iniciar sesión")} ref={signInButton} type="button" className="control__button" title={note ?? undefined} onClick={openForm}>
          <span>{t("Sign in", "Iniciar sesión")}</span>
          <svg className="control__icon" width="20" height="20" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 12h12m-5-5 5 5-5 5M14 3h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5" />
          </svg>
        </button>
      ) : null}
      {showForm ? (
        <dialog
          className="control__dialog"
          ref={dialog}
          aria-labelledby="sign-in-title"
          onCancel={event => {
            event.preventDefault()
            cancel()
          }}
        >
          <form className="control__form" onSubmit={event => void submit(event)} aria-describedby="control-hint">
            <strong id="sign-in-title">{t("Sign in to manage services", "Inicia sesión para administrar los servicios")}</strong>
            <p className="control__hint" id="control-hint">
              {t("Use your AnteikuNET credentials. Almighty has a separate sign-in.", "Usa tus credenciales de AnteikuNET. Almighty tiene su propio inicio de sesión.")}
            </p>
            <label className="control__field">
              <span>{t("User name", "Usuario")}</span>
              <input
                ref={userField}
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                required
                aria-invalid={signInError ? true : undefined}
                aria-describedby={signInError ? errorId : undefined}
                value={user}
                onChange={event => setUser(event.target.value)}
              />
            </label>
            <label className="control__field">
              <span>{t("Password", "Contraseña")}</span>
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                required
                aria-invalid={signInError ? true : undefined}
                aria-describedby={signInError ? errorId : undefined}
                value={password}
                onChange={event => setPassword(event.target.value)}
              />
            </label>
            {signInError ? (
              <p className="control__error" role="alert" id={errorId}>
                {t(signInError, spanishControlMessage(signInError))}
              </p>
            ) : null}
            <div className="control__actions">
              <button type="submit" className="control__button control__button--primary" aria-disabled={signingIn || undefined}>
                {signingIn ? t("Signing in…", "Iniciando sesión…") : t("Sign in", "Iniciar sesión")}
              </button>
              <button type="button" className="control__button" onClick={cancel}>
                {t("Cancel", "Cancelar")}
              </button>
            </div>
          </form>
        </dialog>
      ) : null}
    </section>
  )
}

export default ControlPanel
