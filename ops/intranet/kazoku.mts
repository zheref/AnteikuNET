import { randomBytes } from "node:crypto"
import type { IncomingMessage } from "node:http"
import { isIPv4 } from "node:net"
import type { Socket } from "node:net"
import { TLSSocket } from "node:tls"
import { clearedCookie, CSRF_HEADER, HttpError, MAX_CONCURRENT_SIGN_INS, readCookie, readJson, sameOrigin, send } from "./api.mts"
import type { ApiHandler, OwnerSession } from "./api.mts"
import { Credentials, CredentialError, LoginLimiter, MAX_PASSWORD_LENGTH, sameSecret, Sessions, userProblem } from "./auth.mts"
import type { Session } from "./auth.mts"
import { calendarPicker, readMirror } from "./mirror.mts"
import { CALENDAR_HOURS, Household, InvalidChange, wallTime } from "./household.mts"
import type { Board } from "./household.mts"

export const STUDIO = "192.168.1.81"
// The Studio hosts sibling HTTPS apps on other ports. Scope the cookie to this API.
const COOKIE = "__Secure-kazoku"
const ADMIN = "__Secure-kazoku-owner"
const ADMIN_PATH = "/api/kazoku/admin"
function cookie(token: string, age: number, admin = false) {
  return `${admin ? ADMIN : COOKIE}=${token}; Path=${admin ? ADMIN_PATH : "/api/kazoku"}; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`
}

export function kazokuResetCookies() {
  return [cookie("", 0), cookie("", 0, true)]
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
  let store: Household | undefined
  const sessions = new Sessions()
  const admins = new Sessions({ ttlMs: 10 * 60_000, max: 4 })
  type Identity = { name: string; version: string } | { owner: true; version: string }
  const identities = new WeakMap<Session, Identity>()
  // The service token never becomes a board token. The CSRF and the right to use
  // it are attached to the original in-memory session, not the member's name.
  const boardTokens = new WeakMap<Readonly<Session>, string>()
  let grants = new WeakMap<Session, { version: string; source: "services" | "owner"; parent: Readonly<Session> }>()
  const limiter = new LoginLimiter()
  let pending = 0
  let adminBusy = false
  let pickerBusy = false

  function signIn(token: string | null, identity: Identity) {
    sessions.delete(token)
    const created = sessions.create()
    identities.set(created.session, identity)
    return { session: created.session, cookie: cookie(created.token, sessions.ttlMs / 1000) }
  }

  // A normal member login never unlocks Admin or Services, even when the
  // member's name matches the owner username. Active family credentials take
  // precedence over an ambiguous match. Do not debit the owner for other names.
  async function authenticate(db: Household, peer: string, user: unknown, password: unknown): Promise<Identity> {
    if (limiter.retryAfter(peer) || pending >= MAX_CONCURRENT_SIGN_INS) throw new HttpError(429, "Try later")
    limiter.fail(peer)
    if (typeof user !== "string" || typeof password !== "string" || password.length > MAX_PASSWORD_LENGTH) {
      throw new HttpError(401, "Invalid sign-in")
    }
    pending++
    try {
      const member = await db.authenticate(user, password)
      if (member) {
        limiter.succeed(peer)
        return { name: user, version: member }
      }
      const state = await owner?.current()
      if (owner && state?.ok && !ownerLimiter.retryAfter(peer)) {
        // Keep failed sign-ins indistinguishable regardless of the supplied name.
        if (sameSecret(user.trim(), state.record.user)) ownerLimiter.fail(peer)
        if (await owner.verify(user, password) && await owner.version() === state.record.hash) {
          ownerLimiter.succeed(peer)
          limiter.succeed(peer)
          return { owner: true, version: state.record.hash }
        }
      }
      throw new HttpError(401, "Invalid sign-in")
    } finally {
      pending--
    }
  }

  const manage: ApiHandler = async (req, res) => {
    if (!owner || req.method !== "POST") throw new HttpError(405, "POST required")
    const body = await readJson(req)
    const previous = readCookie(req.headers.cookie, ADMIN)
    const token = readCookie(req.headers.cookie, COOKIE)
    const version = await owner.version()
    if (!version) throw new HttpError(503, "Owner unavailable")
    if (adminBusy) throw new HttpError(429, "Try later")
    const db = store ??= new Household(base)
    const peer = req.socket.remoteAddress!
    let session = admins.get(previous)
    adminBusy = true
    try {
      const csrf = req.headers[CSRF_HEADER]
      if (body.action === "login" || body.action === "unlock") {
        if (body.action === "login") {
          if (ownerLimiter.retryAfter(peer)) throw new HttpError(429, "Try later")
          ownerLimiter.fail(peer)
          if (!await owner.verify(body.user, body.password) || await owner.version() !== version) {
            throw new HttpError(401, "Owner required")
          }
          ownerLimiter.succeed(peer)
        }
        const service = ownerSession?.(req, version)
        if (body.action === "unlock") {
          if (!service) throw new HttpError(401, "Owner required")
          if (typeof csrf !== "string" || !sameSecret(csrf, service.csrf)) throw new HttpError(403, "Refresh")
        }
        admins.delete(previous)
        const created = admins.create()
        session = created.session
        let boardCookie: string | undefined
        if (service) {
          sessions.delete(token)
          session.expires = Math.min(session.expires, service.expires)
          grants.set(session, { version, source: "services", parent: service })
        } else {
          const direct = signIn(token, { owner: true, version })
          grants.set(session, { version, source: "owner", parent: direct.session })
          boardCookie = direct.cookie
        }
        const adminCookie = cookie(created.token, Math.ceil((session.expires - Date.now()) / 1000), true)
        res.setHeader("Set-Cookie", boardCookie ? [adminCookie, boardCookie] : adminCookie)
      } else {
        const grant = session && grants.get(session)
        const active = () => {
          if (!grant || grant.version !== version || admins.get(previous) !== session) return false
          const parent = grant.source === "services" ? ownerSession?.(req, version) : sessions.get(token)
          return grant.parent === parent
        }
        if (!session || !grant || !active()) throw new HttpError(401, "Owner required")
        if (typeof csrf !== "string" || !sameSecret(csrf, session.csrf)) throw new HttpError(403, "Refresh")
        if (body.action === "logout") {
          admins.delete(previous)
          res.setHeader("Set-Cookie", cookie("", 0, true))
          return send(res, 204, null)
        }
        const { action, name, password } = body
        if (typeof name !== "string") throw new InvalidChange("name")
        if (action === "rename") {
          if (typeof body.newName !== "string" || userProblem(body.newName)) throw new InvalidChange("newName")
          db.renameMember(name, body.newName)
        } else if (action === "delete") {
          if (body.confirmName !== name) throw new InvalidChange("confirmName")
          db.deleteMember(name)
        } else if (action === "linkOwner") {
          if (limiter.retryAfter(peer)) throw new HttpError(429, "Try later")
          limiter.fail(peer)
          if (typeof password !== "string" || password.length > MAX_PASSWORD_LENGTH) throw new InvalidChange("password")
          const credential = await db.authenticate(name, password)
          if (!credential) throw new InvalidChange("password")
          if (await owner.version() !== version || !active()) throw new HttpError(401, "Owner required")
          db.linkOwner(name, credential)
          limiter.succeed(peer)
        } else if (action === "disable") await db.setMember(name, null)
        else if (action === "create" || action === "reset" || action === "restore") {
          if (typeof password !== "string") throw new InvalidChange("password")
          await db.setMember(name, password, action)
        } else throw new HttpError(400, "Invalid action")
        // Names can be reassigned. Only the updated roster returned below may
        // authorize another edit, even from a second tab using this same cookie.
        grants = new WeakMap([[session, grant]])
        session.csrf = randomBytes(32).toString("base64url")
      }
      const { linked } = db.ownerProfile()
      send(res, 200, { accounts: db.accounts(), ownerLinked: linked, csrf: session.csrf, expires: session.expires })
    } finally {
      adminBusy = false
    }
  }
  const handle: ApiHandler = async (req, res, path) => {
    try {
      if (!homeRequest(req, allowName) || !sameOrigin(req) || (req.method !== "GET" && !req.headers.origin)) {
        throw new HttpError(403, "Home HTTPS only")
      }
      if (path === ADMIN_PATH) return await manage(req, res, path)
      if (path === "/api/kazoku/counts" && req.method === "GET") {
        const db = store ??= new Household(base)
        const counts = db.counts(wallTime(new Date()))
        counts.events += readMirror(base, db.calendarRetention())?.items.length ?? 0
        return send(res, 200, counts)
      }
      const picker = path === "/api/kazoku/calendars"
      if (picker && req.method !== "POST") throw new HttpError(405, "POST required")
      if (!picker && path !== "/api/kazoku") throw new HttpError(404, "Not found")
      if (req.method !== "GET" && req.method !== "POST") throw new HttpError(405, "Unsupported method")
      const db = store ??= new Household(base)
      const token = readCookie(req.headers.cookie, COOKIE)
      const body = req.method === "POST" ? await readJson(req) : null
      const version = await owner?.version()
      const service = version && ownerSession ? ownerSession(req, version) : null
      const current = sessions.get(token)
      let identity = current && identities.get(current)
      let csrf = current?.csrf ?? ""
      let ownerSource: Board["ownerSource"]
      if (service) {
        // A signed-in owner takes precedence on a shared browser. Never restore
        // a shadowed member session after the owner signs out or expires.
        if (token) {
          sessions.delete(token)
          res.setHeader("Set-Cookie", cookie("", 0))
        }
        identity = null
        ownerSource = "services"
        csrf = boardTokens.get(service) ?? randomBytes(32).toString("base64url")
        boardTokens.set(service, csrf)
      } else if (identity) {
        const valid = "owner" in identity ? version : db.credential(identity.name)
        if (identity.version !== valid) {
          sessions.delete(token)
          identity = null
        }
      }
      function requireBoardCsrf() {
        const supplied = req.headers[CSRF_HEADER]
        if (typeof supplied !== "string" || !sameSecret(supplied, csrf)) throw new HttpError(403, "Refresh")
      }
      if (picker && body) {
        if (!service && !(identity && "owner" in identity)) throw new HttpError(401, "Owner required")
        requireBoardCsrf()
        if (body.action === "retention") {
          const { hours } = body
          if (Object.keys(body).length !== 1) {
            if (Object.keys(body).length !== 2 || typeof hours !== "number" || !CALENDAR_HOURS.includes(hours)) {
              return send(res, 422, { error: "invalid" })
            }
            db.setCalendarRetention(hours)
          }
          return send(res, 200, { hours: db.calendarRetention().hours })
        }
        if (pickerBusy) return send(res, 503, { error: "busy" })
        pickerBusy = true
        try {
          const response = await calendarPicker(base, body)
          // A failed native cleanup can leave both files on disk. Once the
          // helper reports revocation, require a new publication even then.
          const state = response.body
          if ("sharing" in state ? !state.authorized || !state.sharing || state.cleanupPending :
            state.error === "permission" || (state.error === "failed" && (body.action === "stop" || body.action === "share"))) {
            db.revokeCalendarCopy()
          }
          return send(res, response.status, response.body)
        } finally {
          pickerBusy = false
        }
      }
      if (body?.action === "login") {
        if (service) throw new HttpError(409, "Sign out first")
        identity = await authenticate(db, req.socket.remoteAddress!, body.user, body.password)
        const created = signIn(token, identity)
        csrf = created.session.csrf
        res.setHeader("Set-Cookie", created.cookie)
      }
      if (identity && "owner" in identity) ownerSource = "owner"
      let user = ownerSource ? db.ownerProfile().name : (identity && "name" in identity ? identity.name : "")
      if (body && body.action !== "login") {
        if (!user) throw new HttpError(401, "Sign in")
        requireBoardCsrf()
        if (body.action === "logout") {
          sessions.delete(token)
          if (service) ownerSession!.signOut(req, service)
          const clear = kazokuResetCookies()
          if (service) clear.push(clearedCookie(true))
          res.setHeader("Set-Cookie", ownerSource ? clear : cookie("", 0))
          user = ""
          ownerSource = undefined
        } else db.change(user, body)
      }
      const now = wallTime(new Date())
      const board: Board = {
        user, ownerSource, csrf: user ? csrf : "", members: user ? db.members() : [],
        items: db.items(user, now), zone: Intl.DateTimeFormat().resolvedOptions().timeZone, now, today: now.slice(0, 10),
      }
      const mirror = user && readMirror(base, db.calendarRetention())
      if (mirror) {
        board.synced = mirror.updated
        if (mirror.expired) board.calendarExpired = true
        else if (mirror.stale) board.calendarStale = true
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
