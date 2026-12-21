/**
 * The intranet server's small JSON API for service control (ANT#9).
 *
 * Self-contained (Node built-ins and this directory only), because the install
 * step copies it into the service's runtime directory.
 *
 *   GET    /api/control                 public: whether control works here, and each
 *                                       controllable service's launchd state
 *   GET    /api/reachability/<id>       HTTPS dashboard only, 204 if a local HTTP app answers
 *   GET    /api/paths                   public: each listed service's live served directory
 *   POST   /api/session                 sign in: {"user", "password"} -> session cookie
 *   DELETE /api/session                 sign out
 *   POST   /api/control/<id>/<action>   start | stop | restart one listed service
 *
 * The dashboard stays public (OQ-2); only the actions need a session. A
 * session is an HttpOnly, SameSite=Strict cookie, and every state-changing
 * request must also carry the session's CSRF token in X-CSRF-Token and, when
 * the browser sends one, a same-origin Origin. Unknown ids and actions are
 * refused before anything else, and nothing in a request reaches a command
 * line (AC-5).
 */
import type { IncomingMessage, ServerResponse } from "node:http"
import { isIP } from "node:net"
import { hostname as osHostname } from "node:os"
import { TLSSocket } from "node:tls"
import { Credentials, LoginLimiter, Sessions, sameSecret } from "./auth.mts"
import type { Session } from "./auth.mts"
import type { Controller, Snapshot } from "./control.mts"
import { isAction } from "./control.mts"
import { servedPaths } from "./paths.mts"

export const COOKIE_NAME = "anteikunet_session"
const cookieName = (secure: boolean) => secure ? "__Secure-" + COOKIE_NAME : COOKIE_NAME
export const CSRF_HEADER = "x-csrf-token"
export const MAX_BODY_BYTES = 4096
// Only these local HTTP services can be checked from an HTTPS dashboard. Never
// accept a URL, forward credentials, follow a redirect or relay a response body.
export const HTTP_PORTS = new Map([
  ["gymkai", 3048], ["gymkai-expo-go", 8082], ["filo", 3070],
  ["kro-web", 3080], ["ztyle", 3110], ["ztyle-expo-go", 8083], ["swiftcheats", 3120],
])

export async function localReachable(id: string): Promise<boolean> {
  const port = HTTP_PORTS.get(id)
  if (!port) return false
  try {
    await fetch(`http://127.0.0.1:${port}/`, {
      method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(6000),
    })
    return true
  } catch {
    return false
  }
}
/** A request body that has not arrived by then is dropped (408), so a stalled upload holds nothing. */
export const BODY_TIMEOUT_MS = 10_000
/** Sign-ins verified at once, across every client: each one is a scrypt run on the shared thread pool. */
export const MAX_CONCURRENT_SIGN_INS = 2

export interface ApiOptions {
  credentials: Credentials
  controller: Controller
  sessions?: Sessions
  limiter?: LoginLimiter
  /** Clear any previous household identity when taking over a shared browser. */
  resetCookies?: string[]
  log?: (line: string) => void
  /** How long a status snapshot is reused, so a busy page cannot flood launchctl. */
  snapshotTtlMs?: number
  /** Which Host headers the API answers; defaults to allowedHost (IP literals, localhost, .local, this machine). */
  hostAllowed?: (host: string) => boolean
  /** How long a request body may take to arrive (BODY_TIMEOUT_MS by default). */
  bodyTimeoutMs?: number
  /** Card id -> live served directory; defaults to reading the listed launchd plists. */
  servedPaths?: () => Record<string, string>
  now?: () => number
}

export type ApiHandler = (req: IncomingMessage, res: ServerResponse, pathname: string) => Promise<void>

export class HttpError extends Error {
  readonly status: number
  readonly headers: Record<string, string>

  constructor(status: number, message: string, headers: Record<string, string> = {}) {
    super(message)
    this.status = status
    this.headers = headers
  }
}

export function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string | string[]> = {}): void {
  const text = body === null ? "" : JSON.stringify(body)
  res.writeHead(status, {
    ...(body === null ? {} : { "Content-Type": "application/json; charset=utf-8" }),
    "Content-Length": String(Buffer.byteLength(text)),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  })
  res.end(text)
}

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null
  for (const part of header.split(";")) {
    const at = part.indexOf("=")
    if (at < 0) continue
    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim() || null
  }
  return null
}

export function sessionCookie(token: string, maxAgeSeconds: number, secure = false): string {
  return `${cookieName(secure)}=${token}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`
}

export function clearedCookie(secure = false): string {
  return sessionCookie("", 0, secure)
}

/**
 * The Host names the API answers: an IP literal, localhost, a .local (Bonjour)
 * name, or this machine's own name. A DNS-rebinding page reaches the server
 * under its own domain name, so refusing other names closes that route.
 */
export function allowedHost(header: string | undefined, machine: string = osHostname()): boolean {
  if (!header) return false
  let host = header.trim().toLowerCase()
  if (host.startsWith("[")) {
    const end = host.indexOf("]")
    return end > 0 && isIP(host.slice(1, end)) === 6
  }
  host = host.replace(/:\d+$/, "")
  if (isIP(host)) return true
  const self = machine.toLowerCase().replace(/\.local$/, "")
  return host === "localhost" || host.endsWith(".local") || host === self
}

/** True unless the browser says the request came from another site. */
export function sameOrigin(req: IncomingMessage): boolean {
  const site = req.headers["sec-fetch-site"]
  if (typeof site === "string" && site !== "same-origin" && site !== "none") return false
  const origin = req.headers.origin
  if (origin === undefined) return true
  try {
    const url = new URL(origin)
    return url.host === req.headers.host && url.protocol === (req.socket instanceof TLSSocket ? "https:" : "http:")
  } catch {
    return false
  }
}

export function readJson(req: IncomingMessage, timeoutMs: number = BODY_TIMEOUT_MS): Promise<Record<string, unknown>> {
  const type = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase()
  if (type !== "application/json") return Promise.reject(new HttpError(415, "Send JSON."))
  return new Promise((resolveBody, rejectBody) => {
    const timer = setTimeout(() => rejectBody(new HttpError(408, "The request took too long.")), timeoutMs)
    req.once("close", () => clearTimeout(timer))
    let size = 0
    let tooLarge = false
    const chunks: Buffer[] = []
    req.on("data", (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) tooLarge = true
      else chunks.push(chunk)
    })
    req.on("error", () => rejectBody(new HttpError(400, "Bad request.")))
    req.on("end", () => {
      clearTimeout(timer)
      if (tooLarge) {
        rejectBody(new HttpError(413, "Request too large."))
        return
      }
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString("utf8"))
        if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("not an object")
        resolveBody(value as Record<string, unknown>)
      } catch {
        rejectBody(new HttpError(400, "Bad request."))
      }
    })
  })
}

function clientKey(req: IncomingMessage): string {
  return req.socket.remoteAddress ?? "unknown"
}

// A delegated board can only revoke the specific active session it authenticated.
export interface OwnerSession {
  (req: IncomingMessage, version: string): Readonly<Session> | null
  signOut(req: IncomingMessage, expected: Readonly<Session>): void
}

export function createApi(options: ApiOptions): ApiHandler & { ownerSession: OwnerSession } {
  const { credentials, controller } = options
  const sessions = options.sessions ?? new Sessions()
  const limiter = options.limiter ?? new LoginLimiter()
  const log = options.log ?? (() => {})
  const now = options.now ?? Date.now
  const ttl = options.snapshotTtlMs ?? 2000
  const hostAllowed = options.hostAllowed ?? ((host: string) => allowedHost(host))
  const readPaths = options.servedPaths ?? (() => servedPaths())
  let cached: { at: number; value: Promise<Snapshot> } | null = null
  let credentialVersion: string | null | undefined
  let verifying = 0

  /** One launchctl read shared by every caller in the window, in flight included. */
  function snapshot(): Promise<Snapshot> {
    if (cached && now() - cached.at < ttl) return cached.value
    const entry = { at: now(), value: controller.snapshot() }
    cached = entry
    entry.value.catch(() => {
      if (cached === entry) cached = null
    })
    return entry.value
  }

  /** The credential state, dropping every session when the password changes or goes away. */
  async function credentialState() {
    const state = await credentials.current()
    const version = state.ok ? state.record.hash : null
    if (credentialVersion !== undefined && version !== credentialVersion) sessions.clear()
    credentialVersion = version
    return state
  }

  function session(req: IncomingMessage) {
    const token = readCookie(req.headers.cookie, cookieName(req.socket instanceof TLSSocket))
    return { token, session: sessions.get(token) }
  }

  async function status(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const state = await credentialState()
    const { session: current } = session(req)
    const signedIn = state.ok && current !== null
    const snap = await snapshot()
    send(res, 200, {
      credentials: state.ok ? { ready: true } : { ready: false, reason: state.reason },
      signedIn,
      csrf: signedIn ? current.csrf : null,
      control: snap.available ? { available: true } : { available: false, reason: snap.reason },
      services: controller.ids.map((id) => ({ id, state: snap.services[id] ?? null })),
    })
  }

  async function signIn(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!sameOrigin(req)) throw new HttpError(403, "Cross-site request refused.")
    const state = await credentialState()
    if (!state.ok) throw new HttpError(503, `Service control is off: ${state.reason}.`)
    const key = clientKey(req)
    // Check and count the attempt with no await in between, so parallel attempts cannot all pass a
    // check that none of them has counted yet. The attempt counts as a failure until it succeeds.
    const wait = limiter.retryAfter(key)
    if (wait > 0) throw new HttpError(429, "Too many failed sign-ins. Try again later.", { "Retry-After": String(wait) })
    limiter.fail(key)
    const body = await readJson(req, options.bodyTimeoutMs)
    // The scrypt slot is taken only once the body is here, so a stalled upload cannot hold it.
    if (verifying >= MAX_CONCURRENT_SIGN_INS) throw new HttpError(429, "Too many sign-ins at once. Try again shortly.", { "Retry-After": "1" })
    verifying++
    let verified: boolean
    try {
      verified = await credentials.verify(body.user, body.password)
    } finally {
      verifying--
    }
    if (!verified) {
      log(`control: sign-in refused for ${key}`)
      throw new HttpError(401, "Wrong user name or password.")
    }
    limiter.succeed(key)
    const secure = req.socket instanceof TLSSocket
    const previous = readCookie(req.headers.cookie, cookieName(secure))
    sessions.delete(previous)
    const { token, session: created } = sessions.create()
    log(`control: signed in from ${key}`)
    const cookie = sessionCookie(token, Math.floor(sessions.ttlMs / 1000), secure)
    send(res, 200, { signedIn: true, csrf: created.csrf }, {
      "Set-Cookie": secure && options.resetCookies ? [cookie, ...options.resetCookies] : cookie,
    })
  }

  async function signOut(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!sameOrigin(req)) throw new HttpError(403, "Cross-site request refused.")
    const { token } = session(req)
    sessions.delete(token)
    send(res, 204, null, { "Set-Cookie": clearedCookie(req.socket instanceof TLSSocket) })
  }

  async function act(req: IncomingMessage, res: ServerResponse, id: string, action: string): Promise<void> {
    // Refuse anything off the fixed list before looking at who is asking, and run nothing (AC-5).
    if (!controller.ids.includes(id) || !isAction(action)) throw new HttpError(404, "No such service or action.")
    if (!sameOrigin(req)) throw new HttpError(403, "Cross-site request refused.")
    const state = await credentialState()
    if (!state.ok) throw new HttpError(503, `Service control is off: ${state.reason}.`)
    const { session: current } = session(req)
    if (!current) throw new HttpError(401, "Sign in to control services.")
    const token = req.headers[CSRF_HEADER]
    if (typeof token !== "string" || !sameSecret(token, current.csrf)) throw new HttpError(403, "Missing or stale CSRF token. Reload the page.")
    const result = await controller.act(id, action)
    cached = null
    if (!result.ok) {
      log(`control: ${action} ${id} failed (${result.status}): ${result.error}`)
      throw new HttpError(result.status, result.error)
    }
    log(`control: ${action} ${id} from ${clientKey(req)} -> ${result.state}`)
    send(res, 200, { id: result.id, action: result.action, state: result.state })
  }

  const handleApi: ApiHandler = async (req, res, pathname) => {
    const method = req.method ?? "GET"
    try {
      if (!hostAllowed(String(req.headers.host ?? ""))) throw new HttpError(421, "Unknown host.")
      if (pathname.startsWith("/api/reachability/") && req.socket instanceof TLSSocket) {
        const id = pathname.slice("/api/reachability/".length)
        if (method !== "GET" || !HTTP_PORTS.has(id)) throw new HttpError(404, "Not found.")
        if (!sameOrigin(req)) throw new HttpError(403, "Cross-site request refused.")
        send(res, await localReachable(id) ? 204 : 503, null)
        return
      }
      if (pathname === "/api/paths") {
        if (method !== "GET") throw new HttpError(405, "Method not allowed.", { Allow: "GET" })
        send(res, 200, { paths: readPaths() })
        return
      }
      if (pathname === "/api/control") {
        if (method !== "GET") throw new HttpError(405, "Method not allowed.", { Allow: "GET" })
        await status(req, res)
        return
      }
      if (pathname === "/api/session") {
        if (method === "POST") await signIn(req, res)
        else if (method === "DELETE") await signOut(req, res)
        else throw new HttpError(405, "Method not allowed.", { Allow: "POST, DELETE" })
        return
      }
      const match = /^\/api\/control\/([^/]+)\/([^/]+)$/.exec(pathname)
      if (match) {
        if (method !== "POST") throw new HttpError(405, "Method not allowed.", { Allow: "POST" })
        await act(req, res, match[1], match[2])
        return
      }
      throw new HttpError(404, "Not found.")
    } catch (error) {
      if (res.headersSent) {
        res.destroy()
        return
      }
      if (error instanceof HttpError) {
        send(res, error.status, { error: error.message }, error.headers)
        return
      }
      log(`control: request failed ${pathname}: ${(error as Error).message}`)
      send(res, 500, { error: "Internal error." })
    }
  }

  const ownerSession: OwnerSession = Object.assign(
    (req: IncomingMessage, version: string) =>
      req.socket instanceof TLSSocket && version === credentialVersion ? session(req).session : null,
    { signOut(req: IncomingMessage, expected: Readonly<Session>) {
      const current = session(req)
      if (current.session === expected) sessions.delete(current.token)
    } },
  )
  return Object.assign(handleApi, { ownerSession })
}
