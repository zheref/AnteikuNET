/**
 * The intranet server's small JSON API for service control (ANT#9).
 *
 * Self-contained (Node built-ins and this directory only), because the install
 * step copies it into the service's runtime directory.
 *
 *   GET    /api/control                 public: whether control works here, and each
 *                                       controllable service's launchd state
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
import { Credentials, LoginLimiter, Sessions, sameSecret } from "./auth.mts"
import type { Controller, Snapshot } from "./control.mts"
import { isAction } from "./control.mts"

export const COOKIE_NAME = "anteikunet_session"
export const CSRF_HEADER = "x-csrf-token"
export const MAX_BODY_BYTES = 4096

export interface ApiOptions {
  credentials: Credentials
  controller: Controller
  sessions?: Sessions
  limiter?: LoginLimiter
  log?: (line: string) => void
  /** How long a status snapshot is reused, so a busy page cannot flood launchctl. */
  snapshotTtlMs?: number
  now?: () => number
}

export type ApiHandler = (req: IncomingMessage, res: ServerResponse, pathname: string) => Promise<void>

class HttpError extends Error {
  readonly status: number
  readonly headers: Record<string, string>

  constructor(status: number, message: string, headers: Record<string, string> = {}) {
    super(message)
    this.status = status
    this.headers = headers
  }
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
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

export function sessionCookie(token: string, maxAgeSeconds: number): string {
  // No Secure flag: the intranet is plain HTTP on the home network (OQ-1).
  return `${COOKIE_NAME}=${token}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}`
}

export function clearedCookie(): string {
  return `${COOKIE_NAME}=; Path=/api; HttpOnly; SameSite=Strict; Max-Age=0`
}

/** True unless the browser says the request came from another site. */
export function sameOrigin(req: IncomingMessage): boolean {
  const site = req.headers["sec-fetch-site"]
  if (typeof site === "string" && site !== "same-origin" && site !== "none") return false
  const origin = req.headers.origin
  if (origin === undefined) return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const type = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase()
  if (type !== "application/json") return Promise.reject(new HttpError(415, "Send JSON."))
  return new Promise((resolveBody, rejectBody) => {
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

export function createApi(options: ApiOptions): ApiHandler {
  const { credentials, controller } = options
  const sessions = options.sessions ?? new Sessions()
  const limiter = options.limiter ?? new LoginLimiter()
  const log = options.log ?? (() => {})
  const now = options.now ?? Date.now
  const ttl = options.snapshotTtlMs ?? 2000
  let cached: { at: number; value: Snapshot } | null = null
  let credentialVersion: string | null | undefined

  async function snapshot(fresh = false): Promise<Snapshot> {
    if (!fresh && cached && now() - cached.at < ttl) return cached.value
    const value = await controller.snapshot()
    cached = { at: now(), value }
    return value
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
    const token = readCookie(req.headers.cookie, COOKIE_NAME)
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
    const wait = limiter.retryAfter(key)
    if (wait > 0) throw new HttpError(429, "Too many failed sign-ins. Try again later.", { "Retry-After": String(wait) })
    const body = await readJson(req)
    if (!(await credentials.verify(body.user, body.password))) {
      limiter.fail(key)
      log(`control: sign-in refused for ${key}`)
      throw new HttpError(401, "Wrong user name or password.")
    }
    limiter.succeed(key)
    const previous = readCookie(req.headers.cookie, COOKIE_NAME)
    sessions.delete(previous)
    const { token, session: created } = sessions.create()
    log(`control: signed in from ${key}`)
    send(res, 200, { signedIn: true, csrf: created.csrf }, { "Set-Cookie": sessionCookie(token, Math.floor(sessions.ttlMs / 1000)) })
  }

  async function signOut(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!sameOrigin(req)) throw new HttpError(403, "Cross-site request refused.")
    const { token } = session(req)
    sessions.delete(token)
    send(res, 204, null, { "Set-Cookie": clearedCookie() })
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

  return async function handleApi(req, res, pathname) {
    const method = req.method ?? "GET"
    try {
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
}
