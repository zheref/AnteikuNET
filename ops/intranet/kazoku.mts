import type { IncomingMessage } from "node:http"
import { isIPv4 } from "node:net"
import type { Socket } from "node:net"
import { TLSSocket } from "node:tls"
import { CSRF_HEADER, HttpError, MAX_CONCURRENT_SIGN_INS, readCookie, readJson, sameOrigin, send } from "./api.mts"
import type { ApiHandler, OwnerSession } from "./api.mts"
import { Credentials, CredentialError, LoginLimiter, MAX_PASSWORD_LENGTH, sameSecret, Sessions } from "./auth.mts"
import type { Session } from "./auth.mts"
import { readMirror } from "./mirror.mts"
import { Household, InvalidChange, wallTime } from "./household.mts"
import type { Board } from "./household.mts"

export const STUDIO = "192.168.1.81"
// The Studio hosts sibling HTTPS apps on other ports. Scope the cookie to this API.
const COOKIE = "__Secure-kazoku"
const ADMIN = "__Secure-kazoku-owner"
const ADMIN_PATH = "/api/kazoku/admin"
function cookie(token: string, age: number, admin = false) {
  return `${admin ? ADMIN : COOKIE}=${token}; Path=${admin ? ADMIN_PATH : "/api/kazoku"}; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`
}

// Only the directly connected Studio LAN. Never derive trust from forwarding headers.
export function homeConnection(socket: Pick<Socket, "localAddress" | "remoteAddress">) {
  const { remoteAddress: peer, localAddress } = socket
  return localAddress === STUDIO && !!peer && isIPv4(peer) && peer.startsWith("192.168.1.") &&
    !["0", "1", "255"].includes(peer.split(".")[3])
}

export function homeRequest(req: IncomingMessage, allowName: boolean) {
  const host = req.headers.host?.toLowerCase()
  return req.socket instanceof TLSSocket && homeConnection(req.socket) &&
    (host === STUDIO || host === STUDIO + ":443" || (allowName && (host === "anteiku.home" || host === "anteiku.home:443"))) &&
    !Object.keys(req.headers).some(key => key === "forwarded" || key === "x-real-ip" || key.startsWith("x-forwarded-"))
}

export function createKazoku(
  base: string,
  allowName: boolean,
  owner?: Credentials,
  ownerLimiter = new LoginLimiter(),
  ownerSession?: OwnerSession,
) {
  const admins = new Sessions({ ttlMs: 10 * 60_000, max: 4 })
  const grants = new WeakMap<Session, { version: string; parent?: Readonly<Session> }>()
  let adminBusy = false

  const manage: ApiHandler = async (req, res) => {
    if (!owner || req.method !== "POST") throw new HttpError(405, "POST required")
    const body = await readJson(req)
    const previous = readCookie(req.headers.cookie, ADMIN)
    const version = await owner.version()
    if (!version) throw new HttpError(503, "Owner unavailable")
    if (adminBusy) throw new HttpError(429, "Try later")
    const db = store ??= new Household(base)
    let session = admins.get(previous)
    adminBusy = true
    try {
      const csrf = req.headers[CSRF_HEADER]
      if (body.action === "login" || body.action === "unlock") {
        let parent: Readonly<Session> | undefined
        if (body.action === "unlock") {
          // The service CSRF token is accepted only for this exchange, never for mutations.
          parent = ownerSession?.(req, version) ?? undefined
          if (!parent) throw new HttpError(401, "Owner required")
          if (typeof csrf !== "string" || !sameSecret(csrf, parent.csrf)) throw new HttpError(403, "Refresh")
        } else {
          const peer = req.socket.remoteAddress!
          if (ownerLimiter.retryAfter(peer)) throw new HttpError(429, "Try later")
          ownerLimiter.fail(peer)
          if (!await owner.verify(body.user, body.password) || await owner.version() !== version) {
            throw new HttpError(401, "Owner required")
          }
          ownerLimiter.succeed(peer)
        }
        admins.delete(previous)
        const created = admins.create()
        session = created.session
        if (parent) session.expires = Math.min(session.expires, parent.expires)
        grants.set(session, { version, parent })
        const age = Math.ceil((session.expires - Date.now()) / 1000)
        res.setHeader("Set-Cookie", cookie(created.token, age, true))
      } else {
        const grant = session && grants.get(session)
        // A delegated session also ends when its original service session goes away.
        if (!session || !grant || grant.version !== version ||
            (grant.parent && grant.parent !== ownerSession?.(req, version))) {
          throw new HttpError(401, "Owner required")
        }
        if (typeof csrf !== "string" || !sameSecret(csrf, session.csrf)) throw new HttpError(403, "Refresh")
        if (body.action === "logout") {
          admins.delete(previous)
          res.setHeader("Set-Cookie", cookie("", 0, true))
          return send(res, 204, null)
        }
        const { action, name, password } = body
        if (typeof name !== "string") throw new InvalidChange("name")
        if (action === "disable") await db.setMember(name, null)
        else if (action === "create" || action === "reset" || action === "restore") {
          if (typeof password !== "string") throw new InvalidChange("password")
          await db.setMember(name, password, action)
        } else throw new HttpError(400, "Invalid action")
      }
      send(res, 200, { accounts: db.accounts(), csrf: session.csrf, expires: session.expires })
    } finally {
      adminBusy = false
    }
  }
  let store: Household | undefined
  const sessions = new Sessions()
  const identities = new WeakMap<Session, { name: string; version: string }>()
  const limiter = new LoginLimiter()
  let pending = 0
  const handle: ApiHandler = async (req, res, path) => {
    try {
      if (!homeRequest(req, allowName) || !sameOrigin(req) || (req.method !== "GET" && !req.headers.origin)) {
        throw new HttpError(403, "Home HTTPS only")
      }
      if (path === ADMIN_PATH) return await manage(req, res, path)
      if (path === "/api/kazoku/counts" && req.method === "GET") {
        const db = store ??= new Household(base)
        const counts = db.counts(wallTime(new Date()))
        counts.events += readMirror(base)?.items.length ?? 0
        return send(res, 200, counts)
      }
      if (path !== "/api/kazoku") throw new HttpError(404, "Not found")
      if (req.method !== "GET" && req.method !== "POST") throw new HttpError(405, "Unsupported method")
      const db = store ??= new Household(base)
      const token = readCookie(req.headers.cookie, COOKIE)
      const body = req.method === "POST" ? await readJson(req) : null
      let current = sessions.get(token)
      let identity = current && identities.get(current)
      if (identity && identity.version !== db.credential(identity.name)) {
        sessions.delete(token)
        identity = undefined
      }
      if (body?.action === "login") {
        const peer = req.socket.remoteAddress!
        if (limiter.retryAfter(peer) || pending >= MAX_CONCURRENT_SIGN_INS) throw new HttpError(429, "Try later")
        limiter.fail(peer)
        const { user, password } = body
        if (typeof user !== "string" || typeof password !== "string" || password.length > MAX_PASSWORD_LENGTH) {
          throw new HttpError(401, "Invalid sign-in")
        }
        pending++
        let version
        try {
          version = await db.authenticate(user, password)
        } finally {
          pending--
        }
        if (!version) throw new HttpError(401, "Invalid sign-in")
        limiter.succeed(peer)
        sessions.delete(token)
        const created = sessions.create()
        current = created.session
        identity = { name: user, version }
        identities.set(current, identity)
        res.setHeader("Set-Cookie", cookie(created.token, sessions.ttlMs / 1000))
      } else if (body) {
        if (!identity || !current) throw new HttpError(401, "Sign in")
        const csrf = req.headers[CSRF_HEADER]
        if (typeof csrf !== "string" || !sameSecret(csrf, current.csrf)) throw new HttpError(403, "Refresh")
        if (body.action === "logout") {
          sessions.delete(token)
          res.setHeader("Set-Cookie", cookie("", 0))
          identity = undefined
        } else db.change(identity.name, body)
      }
      const user = identity?.name ?? ""
      const now = wallTime(new Date())
      const board: Board = {
        user, csrf: user ? current!.csrf : "", members: user ? db.members() : [],
        items: db.items(user, now), zone: Intl.DateTimeFormat().resolvedOptions().timeZone, now, today: now.slice(0, 10),
      }
      const mirror = user && readMirror(base)
      if (mirror) {
        board.synced = mirror.updated
        board.items.push(...mirror.items)
        board.items.sort((a, b) => a.start.localeCompare(b.start))
      }
      send(res, 200, board)
    } catch (error) {
      if (error instanceof CredentialError) return send(res, 422, { error: "Invalid member credentials" })
      if (error instanceof InvalidChange && error.message) {
        send(res, 422, { field: error.message })
        return
      }
      const status = error instanceof HttpError ? error.status : error instanceof InvalidChange ? 409 : 503
      send(res, status, { error: "Request refused" })
    }
  }
  return { handle, close: () => store?.close() }
}
