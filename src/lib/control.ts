/**
 * The browser side of service control (ANT#9): a thin client for the intranet
 * server's /api/ endpoints (ops/intranet/api.mts). Every call is same-origin,
 * so the session cookie rides along and no credential is ever held in script;
 * the CSRF token the server hands back is the only secret the page keeps, in
 * memory, for the life of the page.
 */
export type ControlAction = "start" | "stop" | "restart"
export const CONTROL_ACTIONS: readonly ControlAction[] = ["start", "stop", "restart"]
export type AgentState = "running" | "stopped"

export interface ControlStatus {
  /** False when this server has no control API (an older server, gatsby develop). */
  supported: boolean
  credentialsReady: boolean
  signedIn: boolean
  csrf: string | null
  available: boolean
  /** Why control is off or unavailable, in words for the page; null when it works. */
  reason: string | null
  /** launchd state per controllable card id; a card absent from this map has no controls. */
  services: Record<string, AgentState | null>
}

export type ApiFetch = (input: string, init?: RequestInit) => Promise<Response>

export const UNSUPPORTED: ControlStatus = {
  supported: false,
  credentialsReady: false,
  signedIn: false,
  csrf: null,
  available: false,
  reason: "This server does not offer service controls.",
  services: {},
}

function defaultFetch(): ApiFetch | null {
  return typeof fetch === "function" ? fetch.bind(globalThis) : null
}

async function json(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await response.json()
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function errorOf(body: Record<string, unknown> | null, fallback: string): string {
  return body && typeof body.error === "string" ? body.error : fallback
}

function sentence(text: string): string {
  const trimmed = text.trim()
  const capital = trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
  return /[.!?]$/.test(capital) ? capital : `${capital}.`
}

/** Read whether control works here, whether this browser is signed in, and each service's state. */
export async function fetchControlStatus(fetchImpl: ApiFetch | null = defaultFetch()): Promise<ControlStatus> {
  if (!fetchImpl) return UNSUPPORTED
  let response: Response
  try {
    response = await fetchImpl("/api/control", { credentials: "same-origin", cache: "no-store" })
  } catch {
    return UNSUPPORTED
  }
  const body = response.ok ? await json(response) : null
  if (!body || !Array.isArray(body.services)) return UNSUPPORTED
  const credentials = (body.credentials ?? {}) as { ready?: unknown; reason?: unknown }
  const control = (body.control ?? {}) as { available?: unknown; reason?: unknown }
  const credentialsReady = credentials.ready === true
  const available = control.available === true
  const services: Record<string, AgentState | null> = {}
  for (const entry of body.services as unknown[]) {
    if (typeof entry !== "object" || entry === null) continue
    const { id, state } = entry as { id?: unknown; state?: unknown }
    if (typeof id === "string") services[id] = state === "running" || state === "stopped" ? state : null
  }
  let reason: string | null = null
  if (!credentialsReady) {
    reason = `Service controls are off: ${typeof credentials.reason === "string" ? sentence(credentials.reason) : "no sign-in is set up."}`
  } else if (!available) {
    reason = typeof control.reason === "string" ? sentence(control.reason) : "Service controls are unavailable right now."
  }
  const signedIn = body.signedIn === true && typeof body.csrf === "string"
  return {
    supported: true,
    credentialsReady,
    signedIn,
    csrf: signedIn ? (body.csrf as string) : null,
    available,
    reason,
    services,
  }
}

export type SignInResult = { ok: true; csrf: string } | { ok: false; error: string }

export async function signIn(user: string, password: string, fetchImpl: ApiFetch | null = defaultFetch()): Promise<SignInResult> {
  if (!fetchImpl) return { ok: false, error: "This browser cannot reach the server." }
  try {
    const response = await fetchImpl("/api/session", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user, password }),
    })
    const body = await json(response)
    if (response.ok && body && typeof body.csrf === "string") return { ok: true, csrf: body.csrf }
    return { ok: false, error: errorOf(body, `Sign-in failed (HTTP ${response.status}).`) }
  } catch {
    return { ok: false, error: "The server did not answer. Try again." }
  }
}

export async function signOut(fetchImpl: ApiFetch | null = defaultFetch()): Promise<void> {
  if (!fetchImpl) return
  try {
    await fetchImpl("/api/session", { method: "DELETE", credentials: "same-origin" })
  } catch {
    // Signing out locally is enough: the page forgets its token either way.
  }
}

export type ActionResult = { ok: true; state: AgentState } | { ok: false; status: number; error: string }

export async function runAction(
  id: string,
  action: ControlAction,
  csrf: string,
  fetchImpl: ApiFetch | null = defaultFetch(),
): Promise<ActionResult> {
  if (!fetchImpl) return { ok: false, status: 0, error: "This browser cannot reach the server." }
  try {
    const response = await fetchImpl(`/api/control/${encodeURIComponent(id)}/${action}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "X-CSRF-Token": csrf },
    })
    const body = await json(response)
    if (response.ok && body && (body.state === "running" || body.state === "stopped")) return { ok: true, state: body.state }
    return { ok: false, status: response.status, error: errorOf(body, `The server refused (HTTP ${response.status}).`) }
  } catch {
    return { ok: false, status: 0, error: "The server did not answer. Try again." }
  }
}

export const ACTION_LABEL: Record<ControlAction, string> = { start: "Start", stop: "Stop", restart: "Restart" }

const DONE: Record<ControlAction, Record<AgentState, string>> = {
  start: { running: "Started.", stopped: "Asked to start; not running yet." },
  stop: { stopped: "Stopped.", running: "Asked to stop; still running." },
  restart: { running: "Restarted.", stopped: "Asked to restart; not running yet." },
}

/** The words a card shows after an action settles. */
export function resultMessage(action: ControlAction, state: AgentState): string {
  return DONE[action][state]
}

const spanishMessages: Record<string, string> = {
  "Wrong user name or password.": "El usuario o la contraseña son incorrectos.",
  "Too many failed sign-ins. Try again later.": "Demasiados intentos fallidos. Inténtalo más tarde.",
  "Too many sign-ins at once. Try again shortly.": "Hay demasiados intentos simultáneos. Vuelve a intentarlo en un momento.",
  "This browser cannot reach the server.": "El navegador no puede conectarse al servidor.",
  "The server did not answer. Try again.": "El servidor no respondió. Vuelve a intentarlo.",
  "Sign in to control services.": "Inicia sesión para administrar los servicios.",
  "Missing or stale CSRF token. Reload the page.": "La sesión venció. Vuelve a cargar la página.",
  "Cross-site request refused.": "Se rechazó la solicitud desde otro sitio.",
  "Started.": "Servicio iniciado.",
  "Stopped.": "Servicio detenido.",
  "Restarted.": "Servicio reiniciado.",
  "Asked to start; not running yet.": "Inicio solicitado. El servicio aún no está activo.",
  "Asked to stop; still running.": "Detención solicitada. El servicio sigue activo.",
  "Asked to restart; not running yet.": "Reinicio solicitado. El servicio aún no está activo.",
}

export function spanishControlMessage(message: string): string {
  if (!message) return ""
  return spanishMessages[message] ?? "No se pudo completar la solicitud. Vuelve a intentarlo."
}
