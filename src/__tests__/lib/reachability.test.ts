import { checkReachability, CHECK_INTERVAL_MS } from "../../lib/reachability"

test("an answering service is up, through a no-cors request (AC-2)", async () => {
  const fetchImpl = jest.fn().mockResolvedValue({ type: "opaque" })
  await expect(checkReachability("http://host:8080/", { fetchImpl })).resolves.toBe("up")
  expect(fetchImpl).toHaveBeenCalledWith(
    "http://host:8080/",
    expect.objectContaining({ mode: "no-cors", cache: "no-store", credentials: "omit" }),
  )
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

test("the re-check interval is within SC-2's 30 seconds", () => {
  expect(CHECK_INTERVAL_MS).toBeLessThanOrEqual(30_000)
})
