import * as React from "react"
import type { ControlStatus } from "../lib/control"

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
    ? status.reason
    : status.signedIn
      ? "Signed in. Start, stop or restart a service from its card."
      : "Sign in to start, stop or restart services."
  const errorId = "control-error"

  return (
    <section className="control" aria-labelledby="control-title">
      <h2 className="visually-hidden" id="control-title">
        Service controls
      </h2>
      <p className={ready ? "control__note visually-hidden" : "control__note"} role="status">
        {note}
      </p>
      {status.signedIn ? (
        <button ref={signOutButton} type="button" className="control__button" onClick={() => void signOut()}>
          Sign out
        </button>
      ) : ready && !open ? (
        <button ref={signInButton} type="button" className="control__button" title={note ?? undefined} onClick={openForm}>
          Sign in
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
            <strong id="sign-in-title">Sign in to manage services</strong>
            <p className="control__hint" id="control-hint">
              Use your AnteikuNET credentials. Almighty has a separate sign-in.
            </p>
            <label className="control__field">
              <span>User name</span>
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
              <span>Password</span>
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
                {signInError}
              </p>
            ) : null}
            <div className="control__actions">
              <button type="submit" className="control__button control__button--primary" aria-disabled={signingIn || undefined}>
                {signingIn ? "Signing in…" : "Sign in"}
              </button>
              <button type="button" className="control__button" onClick={cancel}>
                Cancel
              </button>
            </div>
          </form>
        </dialog>
      ) : null}
    </section>
  )
}

export default ControlPanel
