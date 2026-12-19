/** @jest-environment node */
import { chmodSync, readFileSync, statSync, writeFileSync } from "node:fs"
import type { IncomingMessage, ServerResponse } from "node:http"
import { join } from "node:path"
import { Readable } from "node:stream"
import { TLSSocket } from "node:tls"
import { createApi, type ApiHandler } from "../../../ops/intranet/api.mts"
import { Credentials, LoginLimiter, Sessions, writeCredentials } from "../../../ops/intranet/auth.mts"
import { readMirror } from "../../../ops/intranet/mirror.mts"
import { Household, InvalidChange, wallTime } from "../../../ops/intranet/household.mts"
import { createKazoku, homeConnection, homeRequest, STUDIO } from "../../../ops/intranet/kazoku.mts"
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
    return { status, cookie: sent["Set-Cookie"] ?? res.setHeader.mock.calls[0]?.[1], board: JSON.parse(res.end.mock.calls[0][0] || "null") }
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

test("a live service login unlocks only the admin panel, with its own token and bounded lifetime", async () => {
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
    expect(panel.board.accounts).toEqual([{ name: "Luz", active: true }])
    expect(panel.board.csrf).not.toBe(current.board.csrf)
    expect(panel.board.expires).toBeLessThanOrEqual(Date.now() + 120_000)
    const delegated = {
      cookie: cookie + "; " + panel.cookie.split(";")[0],
      "x-csrf-token": panel.board.csrf,
    }
    expect((await family(undefined, delegated)).board.user).toBe("")
    expect((await admin(create, { ...delegated, cookie: panel.cookie })).status).toBe(401)
    expect((await admin(create, { ...headers, cookie: delegated.cookie })).status).toBe(403)
    expect((await admin(create, delegated)).status).toBe(200)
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
      expect(db.members()).toEqual(["Luz"])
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
    expect(signed.board.accounts).toEqual([{ name: "Luz", active: true }])
    const headers = { cookie: signed.cookie, "x-csrf-token": signed.board.csrf }
    expect((await family(undefined, headers)).board.user).toBe("")
    expect((await admin(create, { cookie: signed.cookie })).status).toBe(403)
    expect((await admin(create, { ...headers, origin: "https://other.test" })).status).toBe(403)
    for (const action of ["create", "reset", "restore"]) {
      for (const [field, value] of [["name", "bad name"], ["password", "short"]]) {
        const response = await admin({ ...create, action, [field]: value }, headers)
        expect(response.status).toBe(422)
        expect(response.board).toEqual({ field })
      }
    }
    expect((await admin(create, headers)).status).toBe(200)
    expect((await admin(create, headers)).status).toBe(409)
    const sam = await family({ action: "login", user: "Sam", password })
    expect(sam.board.user).toBe("Sam")
    expect((await admin({ ...create, action: "reset" }, headers)).status).toBe(200)
    expect((await family(undefined, { cookie: sam.cookie })).board.user).toBe("")
    const disabled = await admin({ name: "Sam", action: "disable" }, headers)
    expect(disabled.board.accounts[1]).toEqual({ name: "Sam", active: false })
    expect(db.members()).toEqual(["Luz"])
    expect((await admin(create, headers)).status).toBe(409)
    expect((await admin({ ...create, action: "restore" }, headers)).status).toBe(200)
    expect((await admin({ action: "logout" }, headers)).cookie).toContain("Max-Age=0")
    expect((await admin(create, headers)).status).toBe(401)
    const fresh = await admin({ action: "login", user: "Studio", password })
    await writeCredentials(file, "Studio", password)
    expect((await admin(create, { cookie: fresh.cookie, "x-csrf-token": fresh.board.csrf })).status).toBe(401)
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

test("mirrors only fresh titles and times for family and returns aggregate counts without private items", async () => {
  const api = createKazoku(base, false)
  const board = client(api)
  const counts = client(api, "/api/kazoku/counts")
  const file = join(base, "kazoku", "calendar.json")
  const now = Date.now()
  const sample = { title: "Rehearsal", start: now, end: now + 3600000, allDay: false, location: "Secret" }
  const snapshot = (events: object[], timestamp = Date.now()) =>
    writeFileSync(file, JSON.stringify({ timestamp, events }), { mode: 0o600 })
  try {
    db.change("Luz", task)
    db.change("Luz", post)
    db.change("Luz", { ...event, start: "2090-04-01T14:00", end: "2090-04-01T15:00" })
    db.change("Luz", { ...event, audience: "busy" })
    snapshot([sample])
    expect((await counts()).board).toEqual({ events: 1, tasks: 1, notices: 1 })
    expect((await board()).board.items).toEqual([])
    const signed = await board({ action: "login", user: "Luz", password })
    const mirrored = signed.board.items.find((i: { mirrored?: boolean }) => i.mirrored)
    expect(mirrored.title).toBe("Rehearsal")
    expect(JSON.stringify(mirrored)).not.toContain("Secret")
    expect(() => db.change("Luz", { ...mirrored, action: "delete" })).toThrow(InvalidChange)
    snapshot([])
    expect((await counts()).board.events).toBe(0)
    snapshot([sample], now - 301000)
    expect(readMirror(base)).toBeNull()
    snapshot([{ ...sample, title: null }])
    expect(readMirror(base)).toBeNull()
    snapshot([sample])
    chmodSync(file, 0o644)
    expect(readMirror(base)).toBeNull()
  } finally { api.close() }
})
