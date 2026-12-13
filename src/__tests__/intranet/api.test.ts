/** @jest-environment node */
import { chmodSync } from "node:fs"
import { request } from "node:http"
import type { Server } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import {
  COOKIE_NAME,
  HTTP_PORTS,
  localReachable,
  MAX_CONCURRENT_SIGN_INS,
  allowedHost,
  clearedCookie,
  createApi,
  readCookie,
  sameOrigin,
  sessionCookie,
} from "../../../ops/intranet/api.mts"
import data from "../../data/services.json"
import { parseServices } from "../../lib/services"
import { Credentials, LoginLimiter, Sessions, writeCredentials } from "../../../ops/intranet/auth.mts"
import type { ActResult, Controller, Snapshot } from "../../../ops/intranet/control.mts"
import { createStaticServer, listen } from "../../../ops/intranet/server.mts"
import { close, removeDir, tempDir, writeTree } from "./helpers"

// A throwaway value made up for these tests; it is no one's password.
const PASSWORD = "test-only-river-lantern-42"

interface Reply {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: string
  json: Record<string, unknown> | null
}

function call(
  server: Server,
  method: string,
  path: string,
  options: { headers?: Record<string, string>; body?: string } = {},
): Promise<Reply> {
  const { port } = server.address() as AddressInfo
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: options.headers }, (res) => {
      let body = ""
      res.setEncoding("utf8")
      res.on("data", (chunk) => (body += chunk))
      res.on("end", () => {
        let json: Record<string, unknown> | null = null
        try {
          json = JSON.parse(body)
        } catch {
          json = null
        }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body, json })
      })
    })
    req.on("error", reject)
    if (options.body !== undefined) req.write(options.body)
    req.end()
  })
}

function fakeController(overrides: Partial<Controller> = {}) {
  const acted: string[] = []
  let snapshots = 0
  const controller: Controller = {
    ids: ["svc", "other"],
    async snapshot(): Promise<Snapshot> {
      snapshots++
      return { available: true, reason: null, services: { svc: "running", other: "stopped" } }
    },
    async act(id, action): Promise<ActResult> {
      acted.push(`${action} ${id}`)
      return { ok: true, id, action: action as "stop", state: action === "stop" ? "stopped" : "running" }
    },
    ...overrides,
  }
  return { controller, acted, snapshots: () => snapshots }
}

let dir: string
let credentialsPath: string
let server: Server
let fake: ReturnType<typeof fakeController>
let logLines: string[]
let now: number

async function start(
  options: { controller?: Controller; limiter?: LoginLimiter; sessions?: Sessions; credentials?: Credentials } = {},
): Promise<void> {
  if (server) await close(server)
  const api = createApi({
    credentials: options.credentials ?? new Credentials(credentialsPath),
    controller: options.controller ?? fake.controller,
    limiter: options.limiter,
    sessions: options.sessions,
    log: (line) => logLines.push(line),
    now: () => now,
  })
  server = await listen(createStaticServer({ root: join(dir, "current"), api }), "127.0.0.1", 0)
}

beforeEach(async () => {
  dir = tempDir()
  writeTree(dir, { "current/index.html": "<h1>site</h1>", "current/api.html": "static" })
  credentialsPath = join(dir, "credentials.json")
  await writeCredentials(credentialsPath, "owner", PASSWORD)
  fake = fakeController()
  logLines = []
  now = 0
  await start()
})

afterEach(async () => {
  await close(server)
  removeDir(dir)
})

const JSON_HEADERS = { "Content-Type": "application/json" }

async function signIn(user = "owner", password = PASSWORD, headers: Record<string, string> = {}) {
  const reply = await call(server, "POST", "/api/session", { headers: { ...JSON_HEADERS, ...headers }, body: JSON.stringify({ user, password }) })
  const setCookie = reply.headers["set-cookie"]?.[0] ?? ""
  const cookie = setCookie.split(";")[0]
  return { reply, cookie, csrf: reply.json?.csrf as string | undefined }
}

async function act(id: string, action: string, auth: { cookie?: string; csrf?: string } = {}, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { ...extra }
  if (auth.cookie) headers.Cookie = auth.cookie
  if (auth.csrf) headers["X-CSRF-Token"] = auth.csrf
  return call(server, "POST", `/api/control/${id}/${action}`, { headers })
}

describe("status", () => {
  it("is public, lists only the controllable ids and their state, and is never cached", async () => {
    const reply = await call(server, "GET", "/api/control")
    expect(reply.status).toBe(200)
    expect(reply.headers["cache-control"]).toBe("no-store")
    expect(reply.json).toEqual({
      credentials: { ready: true },
      signedIn: false,
      csrf: null,
      control: { available: true },
      services: [
        { id: "svc", state: "running" },
        { id: "other", state: "stopped" },
      ],
    })
  })

  it("reuses a snapshot briefly, so a busy page cannot flood launchctl", async () => {
    await call(server, "GET", "/api/control")
    await call(server, "GET", "/api/control")
    expect(fake.snapshots()).toBe(1)
    now += 2000
    await call(server, "GET", "/api/control")
    expect(fake.snapshots()).toBe(2)
  })

  it("shares one launchctl read between parallel requests", async () => {
    await Promise.all(Array.from({ length: 8 }, () => call(server, "GET", "/api/control")))
    expect(fake.snapshots()).toBe(1)
  })

  it("drops a failed read so the next request tries again", async () => {
    let n = 0
    await start({
      controller: fakeController({
        snapshot: async () => {
          if (n++ === 0) throw new Error("launchctl vanished")
          return { available: true, reason: null, services: {} }
        },
      }).controller,
    })
    expect((await call(server, "GET", "/api/control")).status).toBe(500)
    expect((await call(server, "GET", "/api/control")).status).toBe(200)
  })

  it("says why control is off when the owner is not logged in (AC-7)", async () => {
    await start({
      controller: fakeController({ snapshot: async () => ({ available: false, reason: "not logged in", services: {} }) }).controller,
    })
    const reply = await call(server, "GET", "/api/control")
    expect(reply.json).toMatchObject({ control: { available: false, reason: "not logged in" }, services: [{ id: "svc", state: null }, { id: "other", state: null }] })
  })
})

describe("sign-in", () => {
  it("sets an HttpOnly, SameSite=Strict session cookie and returns a CSRF token", async () => {
    const { reply, cookie, csrf } = await signIn()
    expect(reply.status).toBe(200)
    const setCookie = String(reply.headers["set-cookie"])
    expect(setCookie).toMatch(new RegExp(`^${COOKIE_NAME}=[A-Za-z0-9_-]{43}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=43200$`))
    expect(reply.body).not.toContain(PASSWORD)
    expect(csrf).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const status = await call(server, "GET", "/api/control", { headers: { Cookie: cookie } })
    expect(status.json).toMatchObject({ signedIn: true, csrf })
    expect(logLines).toEqual(["control: signed in from 127.0.0.1"])
  })

  it("refuses wrong values with one message for both, and logs no value", async () => {
    const wrongPassword = await signIn("owner", "test-only-wrong-value-00")
    const wrongUser = await signIn("someone", PASSWORD)
    for (const reply of [wrongPassword.reply, wrongUser.reply]) {
      expect(reply.status).toBe(401)
      expect(reply.json).toEqual({ error: "Wrong user name or password." })
      expect(reply.headers["set-cookie"]).toBeUndefined()
    }
    expect(logLines.join("\n")).not.toMatch(/someone|test-only/)
  })

  it("locks an address out after repeated failures (rate limit)", async () => {
    await start({ limiter: new LoginLimiter({ max: 2, now: () => now }) })
    await signIn("owner", "test-only-wrong-value-00")
    await signIn("owner", "test-only-wrong-value-00")
    const locked = await signIn()
    expect(locked.reply.status).toBe(429)
    expect(locked.reply.headers["retry-after"]).toBe("900")
  })

  it("counts parallel attempts before any is verified, so a burst cannot outrun the lockout", async () => {
    const credentials = new Credentials(credentialsPath)
    let verifies = 0
    const realVerify = credentials.verify.bind(credentials)
    credentials.verify = async (user, password) => {
      verifies++
      return realVerify(user, password)
    }
    await start({ credentials, limiter: new LoginLimiter({ max: 3, now: () => now }) })
    const replies = await Promise.all(Array.from({ length: 12 }, () => signIn("owner", "test-only-wrong-value-00")))
    const statuses = replies.map((r) => r.reply.status)
    // Every attempt is counted before its first await, so the burst gets the address's 3 tries at most.
    expect(statuses.filter((s) => s === 401).length).toBeLessThanOrEqual(3)
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(9)
    expect(verifies).toBeLessThanOrEqual(3)
    expect(MAX_CONCURRENT_SIGN_INS).toBe(2)
    // Sequentially, the per-address limit still holds: max attempts in the window, then 429.
    await signIn("owner", "test-only-wrong-value-00")
    await signIn("owner", "test-only-wrong-value-00")
    expect((await signIn()).reply.status).toBe(429)
    expect(verifies).toBeLessThanOrEqual(3)
  })

  it("never lets a stalled upload hold a sign-in slot, and drops it after the body timeout", async () => {
    await (async () => {
      if (server) await close(server)
      const api = createApi({ credentials: new Credentials(credentialsPath), controller: fake.controller, bodyTimeoutMs: 150 })
      server = await listen(createStaticServer({ root: join(dir, "current"), api }), "127.0.0.1", 0)
    })()
    const { port } = server.address() as AddressInfo
    const stalled = [0, 1, 2].map(
      () =>
        new Promise<number>((resolve) => {
          const req = request(
            { host: "127.0.0.1", port, path: "/api/session", method: "POST", headers: { ...JSON_HEADERS, "Content-Length": "200" } },
            (res) => {
              res.resume()
              resolve(res.statusCode ?? 0)
            },
          )
          req.on("error", () => resolve(0))
          req.flushHeaders()
        }),
    )
    await new Promise((r) => setTimeout(r, 30))
    const owner = await signIn()
    expect(owner.reply.status).toBe(200)
    expect(await Promise.all(stalled)).toEqual([408, 408, 408])
  })

  it("is refused while the credentials file is unusable, saying why without a value (AC-6)", async () => {
    chmodSync(credentialsPath, 0o644)
    const { reply } = await signIn()
    expect(reply.status).toBe(503)
    expect(reply.json).toEqual({ error: "Service control is off: the credentials file is open to other users (mode 644); chmod 600 it." })
    const status = await call(server, "GET", "/api/control")
    expect(status.json).toMatchObject({ credentials: { ready: false, reason: expect.stringContaining("open to other users") }, signedIn: false })
  })

  it("wants JSON, small, from this origin", async () => {
    expect((await call(server, "POST", "/api/session", { body: "user=owner" })).status).toBe(415)
    expect((await call(server, "POST", "/api/session", { headers: JSON_HEADERS, body: "{" })).status).toBe(400)
    expect((await call(server, "POST", "/api/session", { headers: JSON_HEADERS, body: "[1]" })).status).toBe(400)
    const big = JSON.stringify({ user: "owner", password: "x".repeat(5000) })
    expect((await call(server, "POST", "/api/session", { headers: JSON_HEADERS, body: big })).status).toBe(413)
    expect((await signIn("owner", PASSWORD, { Origin: "http://evil.example" })).reply.status).toBe(403)
    expect((await signIn("owner", PASSWORD, { "Sec-Fetch-Site": "cross-site" })).reply.status).toBe(403)
    expect((await signIn("owner", PASSWORD, { Origin: "not a url" })).reply.status).toBe(403)
  })

  it("signs out, clearing the cookie", async () => {
    const { cookie, csrf } = await signIn()
    const out = await call(server, "DELETE", "/api/session", { headers: { Cookie: cookie } })
    expect(out.status).toBe(204)
    expect(out.headers["set-cookie"]).toEqual([clearedCookie()])
    expect((await act("svc", "stop", { cookie, csrf })).status).toBe(401)
    expect((await call(server, "DELETE", "/api/session", { headers: { Origin: "http://evil.example" } })).status).toBe(403)
  })

  it("replaces the browser's previous session on a new sign-in", async () => {
    const first = await signIn()
    const second = await signIn("owner", PASSWORD, { Cookie: first.cookie })
    expect((await act("svc", "stop", { cookie: first.cookie, csrf: first.csrf })).status).toBe(401)
    expect((await act("svc", "stop", { cookie: second.cookie, csrf: second.csrf })).status).toBe(200)
  })
})

describe("actions", () => {
  it("refuses a visitor who has not signed in, and nothing changes (AC-1)", async () => {
    for (const action of ["start", "stop", "restart"]) {
      const reply = await act("svc", action)
      expect(reply.status).toBe(401)
      expect(reply.json).toEqual({ error: "Sign in to control services." })
    }
    expect((await act("svc", "stop", { cookie: `${COOKIE_NAME}=forged` })).status).toBe(401)
    expect(fake.acted).toEqual([])
  })

  it("runs a listed action for the signed-in owner and reports the new state (AC-2..AC-4)", async () => {
    const auth = await signIn()
    const stop = await act("svc", "stop", auth)
    expect(stop.status).toBe(200)
    expect(stop.json).toEqual({ id: "svc", action: "stop", state: "stopped" })
    expect((await act("svc", "start", auth)).json).toMatchObject({ state: "running" })
    expect((await act("svc", "restart", auth)).json).toMatchObject({ state: "running" })
    expect(fake.acted).toEqual(["stop svc", "start svc", "restart svc"])
    expect(logLines).toContain("control: stop svc from 127.0.0.1 -> stopped")
  })

  it("refuses an unlisted service or an unknown action before anything else, running nothing (AC-5, SC-2)", async () => {
    const auth = await signIn()
    for (const [id, action] of [
      ["almighty", "stop"],
      ["explore-almighty", "stop"],
      ["anteikunet", "restart"],
      ["svc", "status"],
      ["svc", "delete"],
      ["svc", "stop%3Brm%20-rf"],
      ["__proto__", "stop"],
      ["..%2F..", "stop"],
    ]) {
      const signedIn = await act(id, action, auth)
      const anonymous = await act(id, action)
      for (const reply of [signedIn, anonymous]) {
        expect(reply.status).toBe(404)
        expect(reply.json).toEqual({ error: "No such service or action." })
      }
    }
    expect((await call(server, "POST", "/api/control/svc/stop/extra")).status).toBe(404)
    expect(fake.acted).toEqual([])
  })

  it("needs the session's CSRF token and a same-origin request", async () => {
    const auth = await signIn()
    expect((await act("svc", "stop", { cookie: auth.cookie })).status).toBe(403)
    expect((await act("svc", "stop", { cookie: auth.cookie, csrf: "x".repeat(43) })).status).toBe(403)
    expect((await act("svc", "stop", auth, { Origin: "http://evil.example" })).status).toBe(403)
    const port = (server.address() as AddressInfo).port
    expect((await act("svc", "stop", auth, { Origin: `http://127.0.0.1:${port}` })).status).toBe(200)
    expect(fake.acted).toEqual(["stop svc"])
  })

  it("refuses every action when the credentials go away, signing everyone out (AC-6)", async () => {
    const auth = await signIn()
    removeDir(credentialsPath)
    const reply = await act("svc", "stop", auth)
    expect(reply.status).toBe(503)
    expect(reply.json).toEqual({ error: expect.stringMatching(/^Service control is off: no dashboard credentials are set/) })
    await writeCredentials(credentialsPath, "owner", PASSWORD)
    expect((await act("svc", "stop", auth)).status).toBe(401)
    expect(fake.acted).toEqual([])
  })

  it("passes the controller's refusal through with its status", async () => {
    const failing = fakeController({ act: async () => ({ ok: false, status: 503, error: "not logged in" }) })
    await start({ controller: failing.controller })
    const auth = await signIn()
    const reply = await act("svc", "stop", auth)
    expect(reply.status).toBe(503)
    expect(reply.json).toEqual({ error: "not logged in" })
    expect(logLines).toContain("control: stop svc failed (503): not logged in")
  })

  it("answers 500 when the controller throws, without detail", async () => {
    await start({
      controller: fakeController({
        act: async () => {
          throw new Error("boom")
        },
      }).controller,
    })
    const auth = await signIn()
    const reply = await act("svc", "stop", auth)
    expect(reply.status).toBe(500)
    expect(reply.json).toEqual({ error: "Internal error." })
    expect(logLines).toContain("control: request failed /api/control/svc/stop: boom")
  })
})

describe("routing", () => {
  it("answers wrong methods and unknown API paths in JSON, and leaves the site alone", async () => {
    expect((await call(server, "POST", "/api/control")).headers.allow).toBe("GET")
    expect((await call(server, "PUT", "/api/session")).headers.allow).toBe("POST, DELETE")
    expect((await call(server, "GET", "/api/control/svc/stop")).headers.allow).toBe("POST")
    expect((await call(server, "GET", "/api/other")).status).toBe(404)
    expect((await call(server, "GET", "/api")).json).toEqual({ error: "Not found." })
    expect((await call(server, "GET", "/api.html")).body).toBe("static")
    expect((await call(server, "GET", "/")).body).toBe("<h1>site</h1>")
    expect((await call(server, "POST", "/")).status).toBe(405)
  })
})

describe("Host (DNS rebinding)", () => {
  it("answers only IP literals, localhost, .local names and this machine's name", async () => {
    expect((await call(server, "GET", "/api/control", { headers: { Host: "evil.example" } })).status).toBe(421)
    expect((await call(server, "POST", "/api/session", { headers: { ...JSON_HEADERS, Host: "evil.example" }, body: "{}" })).status).toBe(421)
    expect((await call(server, "GET", "/api/control", { headers: { Host: "mac-studio.local" } })).status).toBe(200)
    expect((await call(server, "GET", "/", { headers: { Host: "evil.example" } })).status).toBe(200)
    for (const ok of ["127.0.0.1:80", "192.168.1.81", "[::1]:80", "localhost:18680", "Mac-Studio.local", "mac-studio"]) {
      expect(allowedHost(ok, "Mac-Studio.local")).toBe(true)
    }
    for (const bad of [undefined, "", "evil.example", "192.168.1.81.evil.example", "[evil]", "mac-studio.evil"]) {
      expect(allowedHost(bad, "Mac-Studio.local")).toBe(false)
    }
  })
})

describe("helpers", () => {
  it("checks only active local HTTP apps, without forwarding redirects", async () => {
    const expected = parseServices(data).filter(service =>
      service.active && service.address?.startsWith("http://{host}:"))
    expect(Object.fromEntries(HTTP_PORTS)).toEqual(Object.fromEntries(expected.map(s => [s.id, s.port])))
    const request = jest.spyOn(global, "fetch").mockResolvedValueOnce(new Response(null, { status: 302 }))
      .mockRejectedValueOnce(new Error("offline"))
    try {
      expect(await localReachable("http://example.com")).toBe(false)
      expect(request).not.toHaveBeenCalled()
      expect(await localReachable("filo")).toBe(true)
      expect(request).toHaveBeenCalledWith("http://127.0.0.1:3070/", expect.objectContaining({ method: "HEAD", redirect: "manual" }))
      expect(await localReachable("filo")).toBe(false)
    } finally {
      request.mockRestore()
    }
  })

  it("keeps secure sessions separate from the HTTP dashboard", () => {
    expect(sessionCookie("t", 30, true)).toBe(`__Secure-${COOKIE_NAME}=t; Path=/api; HttpOnly; SameSite=Strict; Max-Age=30; Secure`)
    expect(clearedCookie(true)).toBe(sessionCookie("", 0, true))
    expect(sameOrigin({ headers: { origin: "https://localhost", host: "localhost" } } as never)).toBe(false)
  })

  it("reads one cookie out of a header", () => {
    expect(readCookie("a=1; anteikunet_session=tok; b=2", COOKIE_NAME)).toBe("tok")
    expect(readCookie("junk; anteikunet_session=", COOKIE_NAME)).toBeNull()
    expect(readCookie(undefined, COOKIE_NAME)).toBeNull()
    expect(sessionCookie("t", 60)).toBe(`${COOKIE_NAME}=t; Path=/api; HttpOnly; SameSite=Strict; Max-Age=60`)
  })

  it("treats a request with no Origin and no Fetch Metadata as same-origin", () => {
    expect(sameOrigin({ headers: {} } as never)).toBe(true)
    expect(sameOrigin({ headers: { "sec-fetch-site": "none" } } as never)).toBe(true)
    expect(sameOrigin({ headers: { "sec-fetch-site": "same-site" } } as never)).toBe(false)
  })
})
