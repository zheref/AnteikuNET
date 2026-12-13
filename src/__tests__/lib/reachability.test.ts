import { checkReachability, CHECK_INTERVAL_MS, CHECK_TIMEOUT_MS, STATUS_BOUND_MS } from "../../lib/reachability"

test("an answering service is up, through a no-cors request (AC-2)", async () => {
  const fetchImpl = jest.fn().mockResolvedValue({ type: "opaque" })
  await expect(checkReachability("http://host:8080/", { fetchImpl })).resolves.toBe("up")
  expect(fetchImpl).toHaveBeenCalledWith(
    "http://host:8080/",
    expect.objectContaining({ mode: "no-cors", cache: "no-store", credentials: "omit" }),
  )
})

test("an error status such as 401 still answers, so the service is up", async () => {
  // A sign-in wall (Almighty) answers 401: in the browser the no-cors
  // response is opaque, and a test double may expose the status; both are up.
  for (const response of [{ type: "opaque", status: 0 }, { type: "basic", status: 401, ok: false }]) {
    const fetchImpl = jest.fn().mockResolvedValue(response)
    await expect(checkReachability("http://192.168.1.81:4777/", { fetchImpl })).resolves.toBe("up")
  }
})

test("a network error is down (AC-2)", async () => {
  const fetchImpl = jest.fn().mockRejectedValue(new TypeError("Failed to fetch"))
  await expect(checkReachability("http://host:9/", { fetchImpl })).resolves.toBe("down")
})

test("a service that never answers is down after the timeout", async () => {
  jest.useFakeTimers()
  const fetchImpl = jest.fn(
    (_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))
      }),
  )
  const result = checkReachability("http://host:1/", { fetchImpl, timeoutMs: 1000 })
  jest.advanceTimersByTime(1000)
  await expect(result).resolves.toBe("down")
  jest.useRealTimers()
})

test("with no fetch available the service reads down", async () => {
  const original = globalThis.fetch
  // @ts-expect-error -- simulate an environment without fetch
  delete globalThis.fetch
  try {
    await expect(checkReachability("http://host/")).resolves.toBe("down")
  } finally {
    if (original) globalThis.fetch = original
  }
})

test("the default fetch is used when none is passed", async () => {
  const original = globalThis.fetch
  globalThis.fetch = jest.fn().mockResolvedValue({}) as unknown as typeof fetch
  try {
    await expect(checkReachability("http://host/")).resolves.toBe("up")
  } finally {
    globalThis.fetch = original
  }
})

test("a change shows within SC-2's 30 seconds: next tick plus the longest a check can take", () => {
  expect(STATUS_BOUND_MS).toBe(30_000)
  expect(CHECK_INTERVAL_MS + CHECK_TIMEOUT_MS).toBeLessThanOrEqual(STATUS_BOUND_MS)
})

test("a caller's signal aborts the request in flight", async () => {
  const caller = new AbortController()
  let seen: AbortSignal | undefined
  const fetchImpl = jest.fn(
    (_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        seen = init?.signal ?? undefined
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))
      }),
  )
  const result = checkReachability("http://host:1/", { fetchImpl, signal: caller.signal })
  caller.abort()
  await expect(result).resolves.toBe("down")
  expect(seen?.aborted).toBe(true)
})

test("an already-aborted signal aborts the request at once", async () => {
  const caller = new AbortController()
  caller.abort()
  const fetchImpl = jest.fn((_url: string, init?: RequestInit) =>
    init?.signal?.aborted ? Promise.reject(new Error("aborted")) : Promise.resolve(),
  )
  await expect(checkReachability("http://host/", { fetchImpl, signal: caller.signal })).resolves.toBe("down")
})

test("the same-origin HTTPS status helper must confirm a response from the app", async () => {
  for (const status of [204, 200, 404, 503]) {
    const fetchImpl = jest.fn().mockResolvedValue({ status })
    await expect(checkReachability("/api/reachability/filo", { fetchImpl })).resolves.toBe(status === 204 ? "up" : "down")
    expect(fetchImpl).toHaveBeenCalledWith("/api/reachability/filo", expect.objectContaining({ redirect: "error", credentials: "omit" }))
  }
})
