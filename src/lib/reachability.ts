/**
 * Client-side reachability (ANT#1 AS-1): a cross-origin fetch in "no-cors"
 * mode resolves with an opaque response when the service answers at all and
 * rejects on a network error, so no CORS headers are needed on the services.
 */
export type Status = "checking" | "up" | "down"

export const CHECK_INTERVAL_MS = 30_000
export const CHECK_TIMEOUT_MS = 8_000

export type FetchLike = (input: string, init?: RequestInit) => Promise<unknown>

export async function checkReachability(
  url: string,
  options: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<"up" | "down"> {
  const fetchImpl: FetchLike | undefined =
    options.fetchImpl ?? (typeof fetch === "function" ? fetch.bind(globalThis) : undefined)
  if (!fetchImpl) return "down"
  const controller = typeof AbortController === "function" ? new AbortController() : null
  const timer = setTimeout(() => controller?.abort(), options.timeoutMs ?? CHECK_TIMEOUT_MS)
  try {
    await fetchImpl(url, {
      mode: "no-cors",
      cache: "no-store",
      credentials: "omit",
      redirect: "follow",
      signal: controller?.signal,
    })
    return "up"
  } catch {
    return "down"
  } finally {
    clearTimeout(timer)
  }
}
