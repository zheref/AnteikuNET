/** @jest-environment node */
import { once } from "node:events"
import { chmodSync, readFileSync, renameSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import type { IncomingMessage, ServerResponse } from "node:http"
import { createServer } from "node:net"
import { join } from "node:path"
import { Readable } from "node:stream"
import { TLSSocket } from "node:tls"
import { createApi, type ApiHandler } from "../../../ops/intranet/api.mts"
import { Credentials, LoginLimiter, Sessions, writeCredentials } from "../../../ops/intranet/auth.mts"
import { readMirror } from "../../../ops/intranet/mirror.mts"
import { Household, InvalidChange, wallTime } from "../../../ops/intranet/household.mts"
import { createKazoku, homeConnection, homeRequest, kazokuResetCookies, STUDIO } from "../../../ops/intranet/kazoku.mts"
import { main } from "../../../ops/intranet/cli.mts"
import { removeDir, tempDir } from "./helpers"

let base: string
let db: Household
const password = "unit-test-hill-789"
const event = { action: "create", kind: "event", title: "Appointment", start: "2030-04-01T14:00", end: "2030-04-01T15:00" }
const task = { action: "create", kind: "task", title: "Dishes", start: "2030-04-01" }
const post = { action: "create", kind: "notice", title: "Visitors", end: "2090-10-10T10:00" }

beforeEach(async () => {
  base = tempDir()
  db = new Household(base)
  await db.setMember("Luz", password)
})
afterEach(() => {
  db.close()
  removeDir(base)
})

test("local membership, salted storage, persistence and disable via CLI", async () => {
  const run = (...args: string[]) => main([...args, "--base", base, "--user", "Sam"], {
    runtimeSource: base, out: jest.fn(), readStdin: async () => password,
  })
  expect(await run("set-member", "--password-stdin")).toBe(0)
  expect(db.members()).toEqual(["Luz", "Sam"])
  expect(db.credential("Luz")).not.toEqual(db.credential("Sam"))
  db.change("Sam", event)
  db.close()
  db = new Household(base)
  expect(db.items("Sam")[0].title).toBe("Appointment")
  const file = join(base, "kazoku", "family.sqlite")
  expect(statSync(file).mode & 0o777).toBe(0o600)
  expect(readFileSync(file).includes(password)).toBe(false)
  expect(await run("disable-member")).toBe(0)
  expect(db.members()).toEqual(["Luz"])
  expect(await run("set-member", "--password-stdin")).toBe(0)
  chmodSync(file, 0o644)
  expect(() => new Household(base)).toThrow("private")
})

test("members see busy intervals without titles, guests only opted-in items without profiles", () => {
  db.change("Luz", event)
  db.change("Luz", { ...event, audience: "busy", title: "Dentist" })
  db.change("Luz", { ...event, audience: "family", title: "Movie" })
  db.change("Luz", { ...event, audience: "lan", title: "Dinner" })
  db.change("Luz", { ...post, audience: "lan" })
  db.change("Luz", task)
  expect(db.items("Luz")).toHaveLength(6)
  expect(db.items("Sam").map(i => i.title)).toEqual(["Visitors", "Dishes", "Dinner", "Movie", ""])
  expect(db.items("Sam").at(-1)).toMatchObject({ owner: "Luz", start: event.start, end: event.end })
  expect(db.items("").map(i => i.title)).toEqual(["Visitors", "Dinner"])
  expect(JSON.stringify(db.items(""))).not.toContain("Luz")
  expect(db.items("", post.end)).toHaveLength(1)
})

test("owner edits and deletes, claims use versions and completion advances a recurring due date once", async () => {
  await db.setMember("Sam", password)
  db.change("Luz", task)
  const first = db.items("Sam")[0]
  const claim = { ...first, action: "claim" }
  db.change("Sam", claim)
  expect(() => db.change("Luz", claim)).toThrow(InvalidChange)
  const assigned = db.items("Luz")[0]
  expect(assigned.assignee).toBe("Sam")
  expect(() => db.change("Sam", { ...assigned, action: "delete" })).toThrow(InvalidChange)
  db.change("Sam", { ...assigned, action: "toggle" })
  expect(db.items("Sam")[0].done).toBe(1)
  const act = (action: string, props = {}) => db.change("Luz", { ...db.items("Luz")[0], action, ...props })
  act("toggle")
  act("edit", { repeat: "weekly", title: "Laundry" })
  act("toggle")
  expect(db.items("Sam")[0]).toMatchObject({ title: "Laundry", done: 0, start: "2030-04-08" })
  act("edit", { repeat: "daily" })
  act("toggle")
  expect(db.items("Sam")[0].start).toBe("2030-04-09")
  act("delete")
  expect(db.items("Sam")).toHaveLength(0)
})

test("rejects invalid dates, assignees, audiences and injected ownership", () => {
  for (const item of [{ ...event, start: "2030-02-30T11:00" }, { ...event, end: event.start },
    { ...task, assignee: "Unknown" }, { ...task, audience: "lan" }, { ...post, title: " " },
    { ...post, end: "2001-01-01T16:00" }, { ...post, audience: "busy" }]) {
    expect(() => db.change("Luz", item)).toThrow(InvalidChange)
  }
  db.change("Luz", { ...post, owner: "Sam" })
  expect(db.items("Luz")[0].owner).toBe("Luz")
})

function request(body?: object, headers = {}, peer = "192.168.1.23") {
  const socket = Object.create(TLSSocket.prototype, { localAddress: { value: STUDIO }, remoteAddress: { value: peer } })
  return Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), {
    headers: { host: STUDIO, origin: "https://" + STUDIO, "content-type": "application/json", ...headers },
    method: body ? "POST" : "GET", socket,
  }) as unknown as IncomingMessage
}

test("only accepts the direct home subnet and certificate-backed host over TLS", () => {
  expect(homeRequest(request(), false)).toBe(true)
  expect(homeConnection({ localAddress: "10.211.55.2", remoteAddress: "192.168.1.23" })).toBe(false)
  expect(homeConnection({ localAddress: STUDIO, remoteAddress: "10.211.55.2" })).toBe(false)
  expect(homeConnection({ localAddress: STUDIO, remoteAddress: "192.168.1.23" })).toBe(true)
  for (const peer of ["192.168.1.1", "192.168.1.255", "192.168.2.7", "127.0.0.1", "10.0.0.7", "::1", "198.51.100.5"]) {
    expect(homeRequest(request(undefined, {}, peer), true)).toBe(false)
  }
  for (const headers of [{ host: "other.local" }, { forwarded: "for=192.168.1.2" }, { "x-forwarded-for": STUDIO }]) {
    expect(homeRequest(request(undefined, headers), true)).toBe(false)
  }
  const named = request(undefined, { host: "anteiku.home" })
  expect(homeRequest(named, false)).toBe(false)
  expect(homeRequest(named, true)).toBe(true)
  expect(homeRequest(Object.assign(request(), { socket: {} }), true)).toBe(false)
})

test("separate secure sessions, no-store, CSRF, logout, rotation and login throttling", async () => {
  const api = createKazoku(base, false)
  const call = client(api)
  try {
    const login = { action: "login", user: "Luz", password }
    expect((await call(login, { origin: "https://example.com" })).status).toBe(403)
    expect((await call(login, { origin: undefined })).status).toBe(403)
    expect((await call(event, { cookie: "__Secure-anteikunet_session=invalid" })).status).toBe(401)
    const signed = await call(login)
    expect(signed.cookie).toMatch(/^__Secure-kazoku=.*Path=\/api\/kazoku; Secure; HttpOnly; SameSite=Strict/)
    expect(signed.board.user).toBe("Luz")
    const headers = { cookie: signed.cookie, "x-csrf-token": signed.board.csrf }
    expect((await call(event, { cookie: signed.cookie })).status).toBe(403)
    expect(await call({ ...event, title: "" }, headers)).toMatchObject({ status: 422, board: { field: "title" } })
    expect((await call({ ...event, action: "edit" }, headers)).status).toBe(409)
    expect((await call(event, headers)).board.items[0].title).toBe("Appointment")
    expect((await call()).board).toMatchObject({ user: "", members: [], items: [], csrf: "" })
    expect((await call({ action: "logout" }, headers)).cookie).toMatch(/Max-Age=0/)
    expect((await call(undefined, headers)).board.user).toBe("")
    const again = await call(login)
    await db.setMember("Luz", password)
    expect((await call(undefined, { cookie: again.cookie })).board.items).toEqual([])
    for (let i = 0; i < 5; i++) expect((await call({ ...login, user: "Unknown" })).status).toBe(401)
    expect((await call(login)).status).toBe(429)
  } finally {
    api.close()
  }
})

function client(api: { handle: ApiHandler }, path = "/api/kazoku") {
  return async (body?: object, headers = {}, method = body ? "POST" : "GET") => {
    const res = { setHeader: jest.fn(), writeHead: jest.fn(), end: jest.fn() }
    const req = request(body, headers)
    req.method = method
    await api.handle(req, res as unknown as ServerResponse, path)
    const [status, sent] = res.writeHead.mock.calls[0]
    expect(sent["Cache-Control"]).toBe("no-store")
    const values = sent["Set-Cookie"] ?? res.setHeader.mock.calls[0]?.[1]
    const cookies: string[] = Array.isArray(values) ? values : values ? [values] : []
    const header = cookies.map(c => c.split(";")[0]).join("; ")
    return { status, cookie: cookies[0], cookies, header, board: JSON.parse(res.end.mock.calls[0][0] || "null") }
  }
}

test("a board carries the Studio clock and date from the same local minute", async () => {
  const api = createKazoku(base, false)
  try {
    const before = wallTime(new Date())
    const { board } = await client(api)()
    expect([before, wallTime(new Date())]).toContain(board.now)
    expect(board.now).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
    expect(board.today).toBe(board.now.slice(0, 10))
  } finally { api.close() }
})

test("owner sign-in limits combine panel and service attempts independently of family logins", async () => {
  const file = join(base, "credentials.json")
  await writeCredentials(file, "Studio", password)
  const credentials = new Credentials(file)
  const limiter = new LoginLimiter({ max: 2 })
  const api = createKazoku(base, false, credentials, limiter)
  const admin = client(api, "/api/kazoku/admin")
  const controller = { ids: [], snapshot: jest.fn(), act: jest.fn() }
  const control = client({ handle: createApi({ credentials, limiter, controller }) }, "/api/session")
  const bad = { action: "login", user: "Studio", password: "wrong" }
  try {
    expect((await control(bad)).status).toBe(401)
    expect((await admin(bad)).status).toBe(401)
    expect((await client(api)({ action: "login", user: "Luz", password })).status).toBe(200)
    expect((await admin({ ...bad, password })).status).toBe(429)
    expect((await control({ ...bad, password })).status).toBe(429)
  } finally { api.close() }
})

test("a live service login opens the board and separately unlocks the panel with a bounded lifetime", async () => {
  const file = join(base, "credentials.json")
  await writeCredentials(file, "Studio", password)
  const credentials = new Credentials(file)
  const sessions = new Sessions({ ttlMs: 120_000 })
  const controller = { ids: [], snapshot: jest.fn().mockResolvedValue({ available: true, services: {} }), act: jest.fn() }
  const handle = createApi({ credentials, controller, sessions })
  const control = client({ handle }, "/api/session")
  const status = client({ handle }, "/api/control")
  const api = createKazoku(base, false, credentials, undefined, handle.ownerSession)
  const admin = client(api, "/api/kazoku/admin")
  const family = client(api)
  const login = { user: " Studio ", password }
  const unlock = { action: "unlock" }
  const create = { action: "create", name: "Sam", password }
  try {
    const member = await family({ action: "login", user: "Luz", password })
    const familyHeaders = { cookie: member.cookie, "x-csrf-token": member.board.csrf }
    expect((await admin(unlock, familyHeaders)).status).toBe(401)
    const service = await control(login)
    expect(service.status).toBe(200)
    const cookie = service.cookie.split(";")[0]
    const current = await status(undefined, { cookie })
    const headers = { cookie, "x-csrf-token": current.board.csrf }
    expect(current.board.signedIn).toBe(true)
    expect((await admin(unlock, { cookie })).status).toBe(403)
    expect((await admin(unlock, { ...headers, origin: "https://other.test" })).status).toBe(403)
    expect((await admin(unlock, { cookie, "x-csrf-token": member.board.csrf })).status).toBe(403)
    expect((await admin(create, headers)).status).toBe(401)
    const panel = await admin(unlock, headers)
    expect(panel.status).toBe(200)
    expect(panel.board.accounts).toEqual([{ name: "Home owner", active: true, owner: true }, { name: "Luz", active: true }])
    expect(panel.board.csrf).not.toBe(current.board.csrf)
    expect(panel.board.expires).toBeLessThanOrEqual(Date.now() + 120_000)
    const delegated = {
      cookie: cookie + "; " + panel.cookie.split(";")[0],
      "x-csrf-token": panel.board.csrf,
    }
    expect((await family(undefined, delegated)).board.user).toBe("Home owner")
    expect((await admin(create, { ...delegated, cookie: panel.cookie })).status).toBe(401)
    expect((await admin(create, { ...headers, cookie: delegated.cookie })).status).toBe(403)
    const created = await admin(create, delegated)
    expect(created.status).toBe(200)
    delegated["x-csrf-token"] = created.board.csrf
    expect((await admin({ action: "logout" }, delegated)).status).toBe(204)
    expect((await status(undefined, { cookie })).board.signedIn).toBe(true)
    expect((await admin(create, delegated)).status).toBe(401)

    const next = await admin(unlock, headers)
    const reopened = { cookie: cookie + "; " + next.cookie.split(";")[0], "x-csrf-token": next.board.csrf }
    expect((await control(undefined, headers, "DELETE")).status).toBe(204)
    expect((await admin({ action: "disable", name: "Sam" }, reopened)).status).toBe(401)
    expect((await admin(unlock, headers)).status).toBe(401)
    expect((await family(undefined, familyHeaders)).board.user).toBe("Luz")
    expect((await admin({ ...login, action: "login", password: password + " " })).status).toBe(401)
    const direct = await admin({ ...login, action: "login" })
    expect(direct.status).toBe(200)
    expect((await status(undefined, { cookie: direct.cookie })).board.signedIn).toBe(false)
  } finally { api.close() }
})

test("expiry and credential rotation revoke delegated access even before the next service status check", async () => {
  const file = join(base, "credentials.json")
  await writeCredentials(file, "Studio", password)
  const credentials = new Credentials(file)
  let now = Date.now()
  const sessions = new Sessions({ now: () => now })
  const controller = { ids: [], snapshot: jest.fn(), act: jest.fn() }
  const handle = createApi({ credentials, controller, sessions })
  const control = client({ handle }, "/api/session")
  const api = createKazoku(base, false, credentials, undefined, handle.ownerSession)
  const admin = client(api, "/api/kazoku/admin")
  try {
    for (const revoke of ["expiry", "rotation"]) {
      const service = await control({ user: "Studio", password })
      const headers = { cookie: service.cookie.split(";")[0], "x-csrf-token": service.board.csrf }
      const panel = await admin({ action: "unlock" }, headers)
      expect(panel.status).toBe(200)
      expect(panel.cookie).toContain("Max-Age=600")
      if (revoke === "expiry") now += sessions.ttlMs
      else await writeCredentials(file, "Studio", password)
      expect((await admin({ action: "unlock" }, headers)).status).toBe(401)
      expect((await admin({ action: "disable", name: "Luz" }, {
        cookie: headers.cookie + "; " + panel.cookie.split(";")[0], "x-csrf-token": panel.board.csrf,
      })).status).toBe(401)
      expect(db.members()).toEqual(["Home owner", "Luz"])
    }
  } finally { api.close() }
})

test("only a distinct owner session can create, reset, disable and restore a member", async () => {
  const file = join(base, "credentials.json")
  await writeCredentials(file, "Studio", password)
  const api = createKazoku(base, false, new Credentials(file))
  const admin = client(api, "/api/kazoku/admin")
  const family = client(api)
  const create = { action: "create", name: "Sam", password }
  try {
    expect((await admin()).status).toBe(405)
    expect((await admin(create)).status).toBe(401)
    const member = await family({ action: "login", user: "Luz", password })
    expect((await admin(create, { cookie: member.cookie, "x-csrf-token": member.board.csrf })).status).toBe(401)
    expect((await admin({ action: "login", user: "Luz", password })).status).toBe(401)
    const signed = await admin({ action: "login", user: "Studio", password })
    expect(signed.cookie).toContain("Path=/api/kazoku/admin; Secure; HttpOnly; SameSite=Strict; Max-Age=600")
    expect(signed.board.accounts).toEqual([{ name: "Home owner", active: true, owner: true }, { name: "Luz", active: true }])
    const headers = { cookie: signed.header, "x-csrf-token": signed.board.csrf }
    expect((await family(undefined, headers)).board.user).toBe("Home owner")
    expect((await admin(create, { cookie: signed.header })).status).toBe(403)
    expect((await admin(create, { ...headers, origin: "https://other.test" })).status).toBe(403)
    for (const action of ["create", "reset", "restore"]) {
      for (const [field, value] of [["name", "bad name"], ["password", "short"]]) {
        const response = await admin({ ...create, action, [field]: value }, headers)
        expect(response.status).toBe(422)
        expect(response.board).toEqual({ field })
      }
    }
    const created = await admin(create, headers)
    expect(created.status).toBe(200)
    headers["x-csrf-token"] = created.board.csrf
    expect((await admin(create, headers)).status).toBe(409)
    const sam = await family({ action: "login", user: "Sam", password })
    expect(sam.board.user).toBe("Sam")
    const reset = await admin({ ...create, action: "reset" }, headers)
    expect(reset.status).toBe(200)
    headers["x-csrf-token"] = reset.board.csrf
    expect((await family(undefined, { cookie: sam.cookie })).board.user).toBe("")
    const disabled = await admin({ name: "Sam", action: "disable" }, headers)
    headers["x-csrf-token"] = disabled.board.csrf
    expect(disabled.board.accounts[2]).toEqual({ name: "Sam", active: false })
    expect(db.members()).toEqual(["Home owner", "Luz"])
    expect((await admin(create, headers)).status).toBe(409)
    const restored = await admin({ ...create, action: "restore" }, headers)
    expect(restored.status).toBe(200)
    headers["x-csrf-token"] = restored.board.csrf
    expect((await admin({ action: "logout" }, headers)).cookie).toContain("Max-Age=0")
    expect((await admin(create, headers)).status).toBe(401)
    const fresh = await admin({ action: "login", user: "Studio", password })
    await writeCredentials(file, "Studio", password)
    expect((await admin(create, { cookie: fresh.header, "x-csrf-token": fresh.board.csrf })).status).toBe(401)
  } finally { api.close() }
})

test("shopping items are shared, versioned and never exposed to visitors or counted as tasks", async () => {
  await db.setMember("Sam", password)
  const add = { action: "create", kind: "shopping", title: "Milk" }
  expect(() => db.change("Luz", { ...add, audience: "lan" })).toThrow(InvalidChange)
  db.change("Luz", add)
  expect(db.items("")).toHaveLength(0)
  const milk = db.items("Sam")[0]
  expect(milk).toMatchObject({ title: "Milk", audience: "family", owner: "Luz" })
  expect(() => db.change("Sam", { ...milk, action: "claim" })).toThrow(InvalidChange)
  db.change("Sam", { ...milk, action: "toggle" })
  expect(db.items("Luz")[0].done).toBe(1)
  expect(() => db.change("Sam", { ...milk, action: "toggle" })).toThrow(InvalidChange)
  expect(db.counts(task.start).tasks).toBe(0)
})

function publishCalendar(events: object[], timestamp = Date.now()) {
  const dir = join(base, "kazoku")
  writeFileSync(join(dir, "calendar.json"), JSON.stringify({ timestamp, events }), { mode: 0o600 })
  writeFileSync(join(dir, "calendar-share.json"), JSON.stringify({ timestamp }), { mode: 0o600 })
}

test("mirrors only consented titles and times for family and returns aggregate counts without private items", async () => {
  const api = createKazoku(base, false)
  const board = client(api)
  const counts = client(api, "/api/kazoku/counts")
  const file = join(base, "kazoku", "calendar.json")
  const now = Date.now()
  const sample = { title: "Rehearsal", start: now, end: now + 3600000, allDay: false, location: "Secret" }
  try {
    db.change("Luz", task)
    db.change("Luz", post)
    db.change("Luz", { ...event, start: "2090-04-01T14:00", end: "2090-04-01T15:00" })
    db.change("Luz", { ...event, audience: "busy" })
    publishCalendar([sample])
    expect((await counts()).board).toEqual({ events: 1, tasks: 1, notices: 1 })
    expect((await board()).board.items).toEqual([])
    const signed = await board({ action: "login", user: "Luz", password })
    const mirrored = signed.board.items.find((i: { mirrored?: boolean }) => i.mirrored)
    expect(mirrored.title).toBe("Rehearsal")
    expect(JSON.stringify(mirrored)).not.toContain("Secret")
    expect(() => db.change("Luz", { ...mirrored, action: "delete" })).toThrow(InvalidChange)
    publishCalendar([])
    expect((await counts()).board.events).toBe(0)
    publishCalendar([sample], now + 60_000)
    expect(readMirror(base, db.calendarRetention())).toBeNull()
    publishCalendar([{ ...sample, title: null }])
    expect(readMirror(base, db.calendarRetention())).toBeNull()
    publishCalendar([sample])
    chmodSync(file, 0o644)
    expect(readMirror(base, db.calendarRetention())).toBeNull()
  } finally { api.close() }
})

test("a missing, malformed, mismatched, public or linked sharing marker denies even a fresh snapshot", () => {
  const file = join(base, "kazoku", "calendar-share.json")
  const now = Date.now()
  const read = () => readMirror(base, db.calendarRetention(), now)
  publishCalendar([], now)
  expect(read()).toMatchObject({ stale: false, expired: false })
  writeFileSync(file, "bad")
  expect(read()).toBeNull()
  writeFileSync(file, JSON.stringify({ timestamp: now - 1 }))
  expect(read()).toBeNull()
  publishCalendar([], now)
  chmodSync(file, 0o644)
  expect(read()).toBeNull()
  chmodSync(file, 0o600)
  renameSync(file, file + ".old")
  expect(read()).toBeNull()
  symlinkSync(file + ".old", file)
  expect(read()).toBeNull()
})

test("five minutes of freshness and exactly one day of default visibility, then only a timestamp", () => {
  const now = Date.now()
  publishCalendar([{ title: "Still upcoming", start: now, end: now + 172800000, allDay: true }], now)
  const read = (age: number) => readMirror(base, db.calendarRetention(), now + age)
  expect(read(300_000)).toMatchObject({ stale: false, expired: false })
  expect(read(300_001)).toMatchObject({ stale: true, expired: false })
  expect(read(86_400_000)?.items[0].title).toBe("Still upcoming")
  expect(read(86_400_001)).toEqual({ updated: new Date(now).toISOString(), items: [], expired: true, stale: false })
  db.setCalendarRetention(0)
  expect(read(300_000)?.items).toHaveLength(1)
  expect(read(300_001)?.items).toHaveLength(0)
})

const retention = { action: "retention" }

test("only the owner configures the offline window and existing expired events cannot be revived", async () => {
  const { picker, family, counts, close, login } = await ownerClients()
  try {
    const now = Date.now()
    const events = [
      { title: "Still upcoming", start: now, end: now + 3600000, allDay: false },
      { title: "Finished", start: now - 7200000, end: now - 3600000, allDay: false },
    ]
    const timestamp = now - 7200000
    const synced = new Date(timestamp).toISOString()
    publishCalendar(events, timestamp)
    const guest = (await family()).board
    expect(guest.items).toEqual([])
    expect(guest.synced).toBeUndefined()
    expect(guest.calendarStale).toBeUndefined()
    expect((await counts()).board).toEqual({ events: 1, tasks: 0, notices: 0 })
    const member = await family({ action: "login", user: "Luz", password })
    expect(member.board).toMatchObject({ synced, calendarStale: true, items: [{ title: "Still upcoming" }] })
    const owner = await family(login)
    const auth = { cookie: owner.header, "x-csrf-token": owner.board.csrf }
    const save = (hours: unknown) => picker({ ...retention, hours }, auth)
    expect((await picker(retention, auth)).board).toEqual({ hours: 24 })
    for (const bad of ["24", 49, -1, 0.5, 2, null, true]) expect((await save(bad)).status).toBe(422)
    expect((await picker({ ...retention, hours: 1, other: true }, auth)).status).toBe(422)
    expect((await picker({ ...retention, path: "file" }, auth)).status).toBe(422)
    expect((await save(1)).board).toEqual({ hours: 1 })
    expect((await counts()).board.events).toBe(0)
    const board = async () => (await family(undefined, { cookie: member.header })).board
    expect(await board()).toMatchObject({ calendarExpired: true, synced, items: [] })
    for (const hours of [0, 6, 12, 24, 48]) expect((await save(hours)).board).toEqual({ hours })
    db.close()
    db = new Household(base)
    expect(db.calendarRetention().hours).toBe(48)
    expect(readMirror(base, db.calendarRetention())?.items).toEqual([])
    expect(await board()).toMatchObject({ calendarExpired: true, synced, items: [] })
    publishCalendar(events)
    const live = await board()
    expect(live.items.map((i: { title: string }) => i.title)).toEqual(["Still upcoming"])
    expect(live.calendarStale).toBeUndefined()
    expect(live.calendarExpired).toBeUndefined()
    renameSync(join(base, "kazoku", "calendar-share.json"), join(base, "revoked"))
    expect((await board()).items).toEqual([])
    expect((await board()).synced).toBeUndefined()
    expect((await counts()).board.events).toBe(0)
  } finally { close() }
})

async function ownerClients() {
  const file = join(base, "credentials.json")
  const login = { action: "login", user: "Studio", password: "separate-owner-fixture" }
  await writeCredentials(file, login.user, login.password)
  const credentials = new Credentials(file)
  const limiter = new LoginLimiter()
  const controller = { ids: [], snapshot: jest.fn().mockResolvedValue({ available: true, services: {} }), act: jest.fn() }
  const handle = createApi({ credentials, controller, limiter, resetCookies: kazokuResetCookies() })
  const api = createKazoku(base, false, credentials, limiter, handle.ownerSession)
  return {
    file, login, close: api.close, family: client(api), admin: client(api, "/api/kazoku/admin"),
    service: client({ handle }, "/api/session"), status: client({ handle }, "/api/control"),
    picker: client(api, "/api/kazoku/calendars"), counts: client(api, "/api/kazoku/counts"),
  }
}

test("the current service owner automatically owns a distinct board session and signs out both ways", async () => {
  const { service, status, family, login, close } = await ownerClients()
  try {
    const member = await family({ action: "login", user: "Luz", password })
    db.change("Luz", event)
    const signed = await service(login)
    expect(signed.cookies.slice(1)).toEqual(kazokuResetCookies())
    const cookie = signed.cookies[0].split(";")[0]
    const shared = cookie + "; " + member.header
    const board = await family(undefined, { cookie: shared })
    expect(board.board).toMatchObject({ user: "Home owner", ownerSource: "services", items: [] })
    expect(board.board.csrf).not.toBe(signed.board.csrf)
    expect(board.board.csrf).not.toBe(member.board.csrf)
    expect(JSON.stringify(board.board)).not.toContain(login.user)
    expect((await family(undefined, { cookie: member.header })).board.user).toBe("")
    expect((await family(task, { cookie, "x-csrf-token": signed.board.csrf })).status).toBe(403)
    expect((await family(task, { cookie, "x-csrf-token": member.board.csrf })).status).toBe(403)
    const auth = { cookie, "x-csrf-token": board.board.csrf }
    expect((await family(task, auth)).board.items[0].owner).toBe("Home owner")
    const out = await family({ action: "logout" }, auth)
    expect(out.board.user).toBe("")
    expect(out.cookies).toContainEqual(expect.stringMatching(/__Secure-anteikunet_session=; Path=\/api; .*Max-Age=0/))
    expect((await status(undefined, { cookie })).board.signedIn).toBe(false)
    expect((await family(undefined, { cookie: shared })).board.user).toBe("")
    const again = await service(login)
    const next = { cookie: again.cookies[0] }
    expect((await family(undefined, next)).board.user).toBe("Home owner")
    await service(undefined, next, "DELETE")
    expect((await family(undefined, next)).board.user).toBe("")
  } finally { close() }
})

test("direct Admin opens a family session that survives panel close and ends on logout or rotation", async () => {
  const { admin, status, family, login, close, file } = await ownerClients()
  try {
    for (const revoke of ["panel", "board", "rotation"]) {
      const signed = await admin(login)
      expect(signed.cookies).toHaveLength(2)
      const headers = { cookie: signed.header, "x-csrf-token": signed.board.csrf }
      expect((await status(undefined, headers)).board.signedIn).toBe(false)
      const board = await family(undefined, headers)
      expect(board.board).toMatchObject({ user: "Home owner", ownerSource: "owner" })
      expect(board.board.csrf).not.toBe(signed.board.csrf)
      if (revoke === "panel") {
        expect((await admin({ action: "logout" }, headers)).status).toBe(204)
        expect((await family(undefined, headers)).board.user).toBe("Home owner")
      }
      if (revoke === "rotation") await writeCredentials(file, login.user, login.password)
      else expect((await family({ action: "logout" }, { ...headers, "x-csrf-token": board.board.csrf })).status).toBe(200)
      expect((await family(undefined, headers)).board.user).toBe("")
      expect((await admin({ action: "disable", name: "Luz" }, headers)).status).toBe(401)
    }
  } finally { close() }
})

test("family form accepts the owner login with no control or Admin grant, without trusting a matching name", async () => {
  const { family, admin, status, service, login, close } = await ownerClients()
  try {
    await db.setMember(login.user, password)
    db.change(login.user, event)
    const member = await family({ ...login, password })
    expect(member.board.user).toBe(login.user)
    expect(member.board.ownerSource).toBeUndefined()
    const direct = await family(login)
    expect(direct.board).toMatchObject({ user: "Home owner", ownerSource: "owner", items: [] })
    const headers = { cookie: direct.header, "x-csrf-token": direct.board.csrf }
    expect((await status(undefined, headers)).board.signedIn).toBe(false)
    expect((await admin({ action: "unlock" }, headers)).status).toBe(401)
    for (let i = 0; i < 5; i++) expect((await family({ ...login, password: "wrong" })).status).toBe(401)
    expect((await service(login)).status).toBe(429)
  } finally { close() }
})

test("only a verified active member can be linked once, retiring old board sessions and preserving entries", async () => {
  const { family, admin, login, close } = await ownerClients()
  try {
    db.change("Luz", event)
    const member = await family({ action: "login", user: "Luz", password })
    const signed = await admin(login)
    const headers = { cookie: signed.header, "x-csrf-token": signed.board.csrf }
    const link = { action: "linkOwner", name: "Luz", password }
    expect(signed.board.ownerLinked).toBe(false)
    expect((await admin(link, { cookie: member.header, "x-csrf-token": member.board.csrf })).status).toBe(401)
    expect((await admin(link, { cookie: signed.header })).status).toBe(403)
    expect((await admin({ ...link, password: "wrong" }, headers))).toMatchObject({ status: 422, board: { field: "password" } })
    expect((await family(undefined, headers)).board.items).toEqual([])
    const linked = await admin(link, headers)
    headers["x-csrf-token"] = linked.board.csrf
    expect(linked.board).toMatchObject({ ownerLinked: true, accounts: [{ name: "Luz", owner: true, active: true }] })
    expect((await family(undefined, headers)).board).toMatchObject({ user: "Luz", ownerSource: "owner", items: [{ title: event.title }] })
    expect((await family(undefined, { cookie: member.header })).board.user).toBe("")
    expect((await family({ action: "login", user: "Luz", password })).status).toBe(401)
    expect((await family(login)).board.user).toBe("Luz")
    await db.setMember("Sam", password)
    expect((await admin({ ...link, name: "Sam" }, headers)).status).toBe(409)
  } finally { close() }
})

test("only an owner can rename or confirm permanent member deletion and the owner is protected", async () => {
  const { admin, family, login, close } = await ownerClients()
  try {
    const member = await family({ action: "login", user: "Luz", password })
    const signed = await admin(login)
    const headers = { cookie: signed.header, "x-csrf-token": signed.board.csrf }
    const rename = { action: "rename", name: "Luz", newName: "Sam" }
    const remove = { action: "delete", name: "Sam", confirmName: "Sam" }
    for (const action of [rename, remove]) {
      expect((await admin(action, { cookie: member.header, "x-csrf-token": member.board.csrf })).status).toBe(401)
      expect((await admin(action, { cookie: signed.header })).status).toBe(403)
      expect((await admin({ ...action, name: "Home owner", confirmName: "Home owner" }, headers)).status).toBe(409)
    }
    expect(await admin({ ...rename, newName: "bad name" }, headers)).toMatchObject({ status: 422, board: { field: "newName" } })
    const updated = await admin(rename, headers)
    expect(updated.status).toBe(200)
    headers["x-csrf-token"] = updated.board.csrf
    expect((await family(undefined, { cookie: member.header })).board.user).toBe("")
    const renamed = await family({ action: "login", user: "Sam", password })
    expect(renamed.board.user).toBe("Sam")
    expect((await admin({ ...remove, confirmName: "sam" }, headers)).status).toBe(422)
    expect(db.members()).toContain("Sam")
    expect((await admin(remove, headers)).status).toBe(200)
    expect((await family(undefined, { cookie: renamed.header })).board.user).toBe("")
    expect(db.members()).toEqual(["Home owner"])
  } finally { close() }
})

test("stale admin forms cannot delete a different account that acquired the same name", async () => {
  const { admin, login, close } = await ownerClients()
  try {
    await db.setMember("Sam", password)
    db.change("Sam", event)
    const first = await admin(login)
    const second = await admin(login)
    const stale = { cookie: first.header, "x-csrf-token": first.board.csrf }
    const current = { cookie: second.header, "x-csrf-token": second.board.csrf }
    const remove = { action: "delete", name: "Luz", confirmName: "Luz" }
    const moved = await admin({ action: "rename", name: "Luz", newName: "Lisa" }, current)
    expect(moved.status).toBe(200)
    const replaced = await admin({ action: "rename", name: "Sam", newName: "Luz" },
      { ...current, "x-csrf-token": moved.board.csrf })
    expect(replaced.status).toBe(200)
    expect((await admin(remove, stale)).status).toBe(401)
    expect((await admin(remove, current)).status).toBe(403)
    expect(db.members()).toEqual(["Home owner", "Lisa", "Luz"])
    expect(db.items("Luz")).toEqual([expect.objectContaining({ owner: "Luz", title: event.title })])
  } finally { close() }
})

const revision = "003EC2FA-E2E0-4A54-AC88-41BCB6B977AE"
const list = { action: "list" }
const share = { action: "share", revision, ids: [0] }
const stop = { action: "stop", revision }
const row = { id: 0, label: "Local · 家族", selected: true }
const pickerState = { revision, calendars: [row], missing: 0, sharing: true, authorized: true, synced: true }

async function withCompanion(check: (helper: {
  path: string; requests: string[]; received: Promise<void>; reply: (body: string | null) => void
}, clients: Awaited<ReturnType<typeof ownerClients>>) => Promise<void>) {
  const path = join(base, "kazoku", "calendar.sock")
  const clients = await ownerClients()
  const requests: string[] = []
  const received = Promise.withResolvers<void>()
  let response: string | null = JSON.stringify({
    ...pickerState, calendars: [{ ...row, nativeId: "private" }], path: "private",
  }) + "\n"
  const server = createServer(socket => {
    let request = ""
    socket.on("error", () => {}) // the client can close early on oversized replies
    socket.on("data", chunk => {
      request += chunk
      if (request.endsWith("\n")) {
        requests.push(request)
        received.resolve()
        if (response !== null) socket.end(response)
      }
    })
  })
  try {
    server.listen(path)
    await once(server, "listening")
    chmodSync(path, 0o600)
    await check({ path, requests, received: received.promise, reply: value => { response = value } }, clients)
  } finally {
    clients.close()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
}

test("only home HTTPS POSTs with an active owner board and its own CSRF can list or change calendars", async () => {
  await withCompanion(async ({ requests }, { family, picker, login, service, counts, file }) => {
    expect((await picker()).status).toBe(405)
    expect((await picker(login)).status).toBe(401)
    await db.setMember(login.user, password)
    const member = await family({ ...login, password })
    const direct = await family(login)
    const auth = { cookie: direct.header, "x-csrf-token": direct.board.csrf }
    for (const action of [list, share, stop, retention, { ...retention, hours: 48 }]) {
      expect((await picker(action)).status).toBe(401)
      expect((await picker(action, { cookie: member.header, "x-csrf-token": member.board.csrf })).status).toBe(401)
      expect((await picker(action, { cookie: direct.header })).status).toBe(403)
      expect((await picker(action, { ...auth, "x-csrf-token": member.board.csrf })).status).toBe(403)
    }
    for (const headers of [{ origin: undefined }, { origin: "https://example.com" }, { "x-forwarded-for": STUDIO }]) {
      expect((await picker(list, { ...auth, ...headers })).status).toBe(403)
    }
    expect((await picker(login, auth)).status).toBe(422)
    expect((await counts(undefined, auth)).board).toEqual({ events: 0, tasks: 0, notices: 0 })
    expect((await family(undefined, auth)).board.calendars).toBeUndefined()
    const signed = await service(login)
    const cookie = signed.cookies[0].split(";")[0]
    expect((await picker(list, { cookie, "x-csrf-token": signed.board.csrf })).status).toBe(403)
    const board = await family(undefined, { cookie })
    const delegated = { cookie, "x-csrf-token": board.board.csrf }
    expect(requests).toHaveLength(0)
    expect(await picker(list, auth)).toMatchObject({ status: 200 })
    expect((await picker(share, auth)).board).toEqual(pickerState)
    expect((await picker(stop, delegated)).board).toEqual(pickerState)
    await service(undefined, { cookie }, "DELETE")
    expect((await picker(list, delegated)).status).toBe(401)
    await writeCredentials(file, login.user, login.password)
    expect((await picker(share, auth)).status).toBe(401)
    expect(requests).toEqual([list, share, stop].map(body => JSON.stringify(body) + "\n"))
  })
})

test("an observed cleanup failure blocks the old publication even if both files remain intact", async () => {
  await withCompanion(async ({ reply }, { family, picker, login, counts }) => {
    const signed = await family(login)
    const auth = { cookie: signed.header, "x-csrf-token": signed.board.csrf }
    const now = Date.now()
    publishCalendar([{ title: "Private", start: now, end: now + 3600000, allDay: false }], now - 600_000)
    expect((await counts()).board.events).toBe(1)
    reply(JSON.stringify({ error: "failed" }) + "\n")
    expect((await picker(stop, auth)).status).toBe(503)
    expect((await counts()).board.events).toBe(0)
    expect((await family(undefined, auth)).board.items).toEqual([])
    expect(db.calendarRetention().hours).toBe(24)
  })
})

test("calendar commands require an exact shape and return only validated helper data", async () => {
  await withCompanion(async ({ requests, reply }, { family, picker, login }) => {
    const signed = await family(login)
    const auth = { cookie: signed.header, "x-csrf-token": signed.board.csrf }
    for (const invalid of [{}, { ...list, path: "/tmp" }, { ...stop, revision: "bad" }, { ...stop, ids: [] },
      { action: "share", ids: [0] }, ...[[], [0, 0], [-1], [0.5], ["0"], [500], null].map(ids => ({ ...share, ids }))]) {
      expect(await picker(invalid, auth)).toMatchObject({ status: 422, board: { error: "invalid" } })
    }
    expect((await picker({ ...list, data: "a".repeat(4096) }, auth)).status).toBe(413)
    expect(requests).toHaveLength(0)
    for (const [error, status] of Object.entries({ stale: 409, invalid: 422, busy: 503, permission: 503, failed: 503 })) {
      reply(JSON.stringify({ error, detail: "private" }) + "\n")
      const response = await picker(share, auth)
      expect(response.status).toBe(status)
      expect(response.board).toEqual({ error })
    }
    for (const cleanupPending of [true, false]) {
      const state = { ...pickerState, calendars: [], sharing: false, synced: false, cleanupPending }
      reply(JSON.stringify({ ...state, detail: "private" }) + "\n")
      expect((await picker(list, auth)).board).toEqual(state)
    }
    for (const bad of [{ error: "private" }, { ...pickerState, revision: 1 }, { ...pickerState, missing: -1 },
      { ...pickerState, cleanupPending: null }, { ...pickerState, cleanupPending: "true" },
      { ...pickerState, synced: "true" }, { ...pickerState, calendars: [{ ...row, id: 1 }] },
      { ...pickerState, calendars: [{ ...row, label: "a".repeat(513) }] }, { ...pickerState, calendars: Array(501).fill(row) }]) {
      reply(JSON.stringify(bad) + "\n")
      expect(await picker(list, auth)).toMatchObject({ status: 503, board: { error: "failed" } })
    }
    for (const malformed of ["bad\n", JSON.stringify(pickerState), JSON.stringify(pickerState) + "\n\n",
      JSON.stringify({ ...pickerState, extra: "x".repeat(2_000_000) }) + "\n"]) {
      reply(malformed)
      expect(await picker(list, auth)).toMatchObject({ status: 503, board: { error: "failed" } })
    }
  })
})

test("the calendar picker refuses broad permissions and symlinks before connecting", async () => {
  await withCompanion(async ({ path, requests }, { family, picker, login }) => {
    const signed = await family(login)
    const auth = { cookie: signed.header, "x-csrf-token": signed.board.csrf }
    const unavailable = async () => expect(await picker(list, auth)).toMatchObject({ status: 503, board: { error: "offline" } })
    const dir = join(base, "kazoku")
    chmodSync(dir, 0o755)
    await unavailable()
    chmodSync(dir, 0o700)
    chmodSync(path, 0o666)
    await unavailable()
    chmodSync(path, 0o600)
    renameSync(path, path + ".real")
    await unavailable()
    symlinkSync(path + ".real", path)
    await unavailable()
    renameSync(path + ".real", path)
    renameSync(dir, dir + ".real")
    symlinkSync(dir + ".real", dir)
    await unavailable()
    expect(requests).toHaveLength(0)
  })
})

test("a stalled helper times out, refuses overlapping changes and releases the picker", async () => {
  await withCompanion(async ({ requests, reply, received }, { family, picker, login }) => {
    const signed = await family(login)
    const auth = { cookie: signed.header, "x-csrf-token": signed.board.csrf }
    reply(null)
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] })
    try {
      const stalled = picker(list, auth)
      await received
      expect(await picker(share, auth)).toMatchObject({ status: 503, board: { error: "busy" } })
      jest.advanceTimersByTime(4000)
      expect(await stalled).toMatchObject({ status: 503, board: { error: "offline" } })
    } finally {
      jest.useRealTimers()
    }
    reply(JSON.stringify(pickerState) + "\n")
    expect((await picker(list, auth)).board).toEqual(pickerState)
    expect(requests).toHaveLength(2)
  })
})
