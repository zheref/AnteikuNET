import * as React from "react"
import {
  ApiFetch,
  ControlAction,
  ControlStatus,
  fetchControlStatus,
  resultMessage,
  runAction,
  signIn as apiSignIn,
  signOut as apiSignOut,
} from "../lib/control"

export interface ServiceControl {
  /** Null until the first status read settles. */
  status: ControlStatus | null
  /** The action in flight per card id. */
  pending: Record<string, ControlAction>
  /** The last outcome per card id, in words. */
  messages: Record<string, string>
  signingIn: boolean
  signInError: string | null
  signIn(user: string, password: string): Promise<boolean>
  signOut(): Promise<void>
  clearSignInError(): void
  act(id: string, action: ControlAction): Promise<void>
}

/**
 * Service control for the page (ANT#9): reads whether control works here,
 * signs in and out, and runs one action at a time per card. While signed in
 * it re-reads launchd's state on the status interval, so the buttons follow a
 * service that stops or starts on its own. `onSettled` runs after each action,
 * for the caller to re-check reachability straight away (SC-1).
 */
export function useServiceControl(
  options: { fetchImpl?: ApiFetch; intervalMs: number; onSettled?: (id: string) => void },
): ServiceControl {
  const { fetchImpl, intervalMs, onSettled } = options
  const [status, setStatus] = React.useState<ControlStatus | null>(null)
  const [pending, setPending] = React.useState<Record<string, ControlAction>>({})
  const [messages, setMessages] = React.useState<Record<string, string>>({})
  const [signingIn, setSigningIn] = React.useState(false)
  const [signInError, setSignInError] = React.useState<string | null>(null)
  const alive = React.useRef(true)
  const settled = React.useRef(onSettled)
  settled.current = onSettled

  const refresh = React.useCallback(async () => {
    const next = await fetchControlStatus(fetchImpl)
    if (alive.current) setStatus(next)
    return next
  }, [fetchImpl])

  React.useEffect(() => {
    alive.current = true
    void refresh()
    return () => {
      alive.current = false
    }
  }, [refresh])

  const signedIn = status?.signedIn === true
  React.useEffect(() => {
    if (!signedIn) return undefined
    const timer = setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState !== "hidden") void refresh()
    }, intervalMs)
    return () => clearInterval(timer)
  }, [signedIn, intervalMs, refresh])

  const signIn = React.useCallback(
    async (user: string, password: string) => {
      setSigningIn(true)
      setSignInError(null)
      const result = await apiSignIn(user, password, fetchImpl)
      if (!alive.current) return result.ok
      setSigningIn(false)
      if (!result.ok) {
        setSignInError(result.error)
        return false
      }
      await refresh()
      return true
    },
    [fetchImpl, refresh],
  )

  const signOut = React.useCallback(async () => {
    await apiSignOut(fetchImpl)
    if (!alive.current) return
    setMessages({})
    await refresh()
  }, [fetchImpl, refresh])

  const act = React.useCallback(
    async (id: string, action: ControlAction) => {
      const csrf = status?.csrf
      if (!csrf) return
      setPending(previous => ({ ...previous, [id]: action }))
      setMessages(previous => ({ ...previous, [id]: "" }))
      const result = await runAction(id, action, csrf, fetchImpl)
      if (!alive.current) return
      setPending(previous => {
        const next = { ...previous }
        delete next[id]
        return next
      })
      setMessages(previous => ({ ...previous, [id]: result.ok ? resultMessage(action, result.state) : result.error }))
      if (result.ok) {
        setStatus(previous => (previous ? { ...previous, services: { ...previous.services, [id]: result.state } } : previous))
      }
      // A 401 or 403 means the session lapsed or the server restarted: re-read so the page shows sign-in again.
      if (!result.ok && (result.status === 401 || result.status === 403 || result.status === 503)) await refresh()
      settled.current?.(id)
    },
    [status?.csrf, fetchImpl, refresh],
  )

  const clearSignInError = React.useCallback(() => setSignInError(null), [])

  return { status, pending, messages, signingIn, signInError, signIn, signOut, clearSignInError, act }
}
