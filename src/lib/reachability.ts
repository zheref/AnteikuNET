/**
 * Client-side reachability (ANT#1 AS-1): a cross-origin fetch in "no-cors"
 * mode resolves with an opaque response when the service answers at all and
 * rejects on a network error, so no CORS headers are needed on the services.
 */
export type Status = "checking" | "up" | "down"

/**
 * SC-2: a change shows within 30 seconds. The worst case is a change just
 * after a check, seen at the next tick and settled by its timeout at the
 * latest, so interval + timeout must stay within 30 seconds.
 */
export const CHECK_INTERVAL_MS = 20_000
export const CHECK_TIMEOUT_MS = 8_000
export const STATUS_BOUND_MS = 30_000

export type FetchLike = (input: string, init?: RequestInit) => Promise<unknown>

export async function checkReachability(
  url: string,
  options: { fetchImpl?: FetchLike; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<"up" | "down"> {
  const fetchImpl: FetchLike | undefined =
    options.fetchImpl ?? (typeof fetch === "function" ? fetch.bind(globalThis) : undefined)
  if (!fetchImpl) return "down"
  const controller = typeof AbortController === "function" ? new AbortController() : null
  const abort = () => controller?.abort()
  if (options.signal?.aborted) abort()
  options.signal?.addEventListener("abort", abort)
  const timer = setTimeout(abort, options.timeoutMs ?? CHECK_TIMEOUT_MS)
  try {
    const localCheck = url.startsWith("/api/reachability/")
    const response = await fetchImpl(url, {
      mode: "no-cors",
      cache: "no-store",
      credentials: "omit",
      redirect: localCheck ? "error" : "follow",
      signal: controller?.signal,
    })
    // Only the local helper assigns meaning to the HTTP response code.
    if (localCheck && (response as Response).status !== 204) return "down"
    return "up"
  } catch {
    return "down"
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener("abort", abort)
  }
}
