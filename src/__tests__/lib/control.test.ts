import {
  ApiFetch,
  UNSUPPORTED,
  fetchControlStatus,
  resultMessage,
  runAction,
  signIn,
  signOut,
} from "../../lib/control"

function reply(status: number, body?: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (body === undefined) throw new SyntaxError("no body")
      return body
    },
  } as Response
}

const ready = {
  credentials: { ready: true },
  signedIn: true,
  csrf: "tok",
  control: { available: true },
  services: [
    { id: "filo", state: "running" },
    { id: "ztyle", state: "stopped" },
    { id: "odd", state: "weird" },
    null,
    { state: "running" },
  ],
}

describe("fetchControlStatus", () => {
  it("reads a working, signed-in server", async () => {
    const fetchImpl = jest.fn<Promise<Response>, Parameters<ApiFetch>>(async () => reply(200, ready))
    expect(await fetchControlStatus(fetchImpl)).toEqual({
      supported: true,
      credentialsReady: true,
      signedIn: true,
      csrf: "tok",
      available: true,
      reason: null,
      services: { filo: "running", ztyle: "stopped", odd: null },
    })
    expect(fetchImpl).toHaveBeenCalledWith("/api/control", { credentials: "same-origin", cache: "no-store" })
  })

  it("explains credentials that are not set up, in a sentence (AC-6)", async () => {
    const status = await fetchControlStatus(async () =>
      reply(200, { ...ready, signedIn: false, csrf: null, credentials: { ready: false, reason: "no dashboard credentials are set" } }),
    )
    expect(status).toMatchObject({ credentialsReady: false, signedIn: false, csrf: null })
    expect(status.reason).toBe("Service controls are off: No dashboard credentials are set.")
    const bare = await fetchControlStatus(async () => reply(200, { ...ready, credentials: {} }))
    expect(bare.reason).toBe("Service controls are off: no sign-in is set up.")
  })

  it("explains an unreachable login session (AC-7)", async () => {
    const status = await fetchControlStatus(async () =>
      reply(200, { ...ready, control: { available: false, reason: "The owner is not logged in." } }),
    )
    expect(status).toMatchObject({ available: false, reason: "The owner is not logged in." })
    const bare = await fetchControlStatus(async () => reply(200, { ...ready, control: {} }))
    expect(bare.reason).toBe("Service controls are unavailable right now.")
  })

  it("treats a server without the API, an odd answer or no network as unsupported", async () => {
    expect(await fetchControlStatus(async () => reply(404, "Not Found"))).toBe(UNSUPPORTED)
    expect(await fetchControlStatus(async () => reply(200))).toBe(UNSUPPORTED)
    expect(await fetchControlStatus(async () => reply(200, [1]))).toBe(UNSUPPORTED)
    expect(await fetchControlStatus(async () => reply(200, { services: "x" }))).toBe(UNSUPPORTED)
    expect(await fetchControlStatus(async () => Promise.reject(new Error("offline")))).toBe(UNSUPPORTED)
    expect(await fetchControlStatus(null)).toBe(UNSUPPORTED)
  })

  it("uses the browser's fetch by default", async () => {
    const original = (globalThis as { fetch?: unknown }).fetch
    ;(globalThis as { fetch?: unknown }).fetch = jest.fn(async () => reply(200, ready))
    try {
      expect((await fetchControlStatus()).supported).toBe(true)
    } finally {
      ;(globalThis as { fetch?: unknown }).fetch = original
    }
  })
})

describe("signIn and signOut", () => {
  it("posts JSON and returns the CSRF token", async () => {
    const fetchImpl = jest.fn<Promise<Response>, Parameters<ApiFetch>>(async () => reply(200, { signedIn: true, csrf: "c" }))
    expect(await signIn("owner", "pw", fetchImpl)).toEqual({ ok: true, csrf: "c" })
    expect(fetchImpl).toHaveBeenCalledWith("/api/session", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user: "owner", password: "pw" }),
    })
  })

  it("passes the server's refusal through, or a fallback", async () => {
    expect(await signIn("o", "p", async () => reply(401, { error: "Wrong user name or password." }))).toEqual({
      ok: false,
      error: "Wrong user name or password.",
    })
    expect(await signIn("o", "p", async () => reply(502))).toEqual({ ok: false, error: "Sign-in failed (HTTP 502)." })
    expect(await signIn("o", "p", async () => Promise.reject(new Error()))).toEqual({ ok: false, error: "The server did not answer. Try again." })
    expect(await signIn("o", "p", null)).toEqual({ ok: false, error: "This browser cannot reach the server." })
  })

  it("signs out with DELETE and tolerates a failure", async () => {
    const fetchImpl = jest.fn<Promise<Response>, Parameters<ApiFetch>>(async () => reply(204))
    await signOut(fetchImpl)
    expect(fetchImpl).toHaveBeenCalledWith("/api/session", { method: "DELETE", credentials: "same-origin" })
    await expect(signOut(async () => Promise.reject(new Error()))).resolves.toBeUndefined()
    await expect(signOut(null)).resolves.toBeUndefined()
  })
})

describe("runAction", () => {
  it("posts the action with the CSRF token and returns the new state", async () => {
    const fetchImpl = jest.fn<Promise<Response>, Parameters<ApiFetch>>(async () => reply(200, { id: "filo", state: "stopped" }))
    expect(await runAction("filo", "stop", "tok", fetchImpl)).toEqual({ ok: true, state: "stopped" })
    expect(fetchImpl).toHaveBeenCalledWith("/api/control/filo/stop", {
      method: "POST",
      credentials: "same-origin",
      headers: { "X-CSRF-Token": "tok" },
    })
  })

  it("returns the status and the server's words on a refusal", async () => {
    expect(await runAction("filo", "stop", "t", async () => reply(401, { error: "Sign in to control services." }))).toEqual({
      ok: false,
      status: 401,
      error: "Sign in to control services.",
    })
    expect(await runAction("filo", "stop", "t", async () => reply(500))).toEqual({
      ok: false,
      status: 500,
      error: "The server refused (HTTP 500).",
    })
    expect(await runAction("filo", "stop", "t", async () => Promise.reject(new Error()))).toMatchObject({ ok: false, status: 0 })
    expect(await runAction("filo", "stop", "t", null)).toMatchObject({ ok: false, status: 0 })
  })
})

test("resultMessage says what happened in words", () => {
  expect(resultMessage("stop", "stopped")).toBe("Stopped.")
  expect(resultMessage("stop", "running")).toBe("Asked to stop; still running.")
  expect(resultMessage("start", "running")).toBe("Started.")
  expect(resultMessage("restart", "stopped")).toBe("Asked to restart; not running yet.")
})
