import * as React from "react"
import type { ControlStatus } from "../lib/control"

export interface ControlPanelProps {
  status: ControlStatus | null
  signingIn: boolean
  signInError: string | null
  onSignIn(user: string, password: string): Promise<boolean>
  onSignOut(): Promise<void>
}

/**
 * The sign-in for service control (ANT#9). The dashboard stays open to view
 * (OQ-2); signing in only adds Start, Stop and Restart to the cards that can
 * be controlled. When control cannot work here, the panel says why (AC-6, AC-7).
 */
const ControlPanel: React.FC<ControlPanelProps> = ({ status, signingIn, signInError, onSignIn, onSignOut }) => {
  const [open, setOpen] = React.useState(false)
  const [user, setUser] = React.useState("")
  const [password, setPassword] = React.useState("")
  const userField = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    if (open) userField.current?.focus()
  }, [open])

  if (!status) return null
  const ready = status.supported && status.credentialsReady && status.available

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    const ok = await onSignIn(user.trim(), password)
    setPassword("")
    if (ok) setOpen(false)
  }

  return (
    <section className="control" aria-labelledby="control-title">
      <h2 className="visually-hidden" id="control-title">
        Service controls
      </h2>
      {!ready ? (
        <p className="control__note" role="status">
          {status.reason}
        </p>
      ) : status.signedIn ? (
        <p className="control__note" role="status">
          Signed in. Start, stop or restart a service from its card.
        </p>
      ) : open ? null : (
        <p className="control__note">Sign in to start, stop or restart services.</p>
      )}
      {status.signedIn ? (
        <button type="button" className="control__button" onClick={() => void onSignOut()}>
          Sign out
        </button>
      ) : ready && !open ? (
        <button type="button" className="control__button" onClick={() => setOpen(true)}>
          Sign in
        </button>
      ) : null}
      {ready && !status.signedIn && open ? (
        <form className="control__form" onSubmit={event => void submit(event)} aria-describedby="control-hint">
          <p className="control__hint" id="control-hint">
            The dashboard&apos;s own user name and password, not Explore Almighty&apos;s.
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
              value={password}
              onChange={event => setPassword(event.target.value)}
            />
          </label>
          {signInError ? (
            <p className="control__error" role="alert">
              {signInError}
            </p>
          ) : null}
          <div className="control__actions">
            <button type="submit" className="control__button control__button--primary" disabled={signingIn}>
              {signingIn ? "Signing in…" : "Sign in"}
            </button>
            <button
              type="button"
              className="control__button"
              onClick={() => {
                setOpen(false)
                setPassword("")
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}
    </section>
  )
}

export default ControlPanel
