/**
 * The browser side of the served-path display: a thin, read-only client for
 * the intranet server's GET /api/paths (ops/intranet/paths.mts). It maps each
 * card id to the "~"-shortened directory that service's files are served from.
 * An older server, gatsby develop or a network error simply yields no paths.
 */
import type { ApiFetch } from "./control"

export type ServedPaths = Record<string, string>

function defaultFetch(): ApiFetch | null {
  return typeof fetch === "function" ? fetch.bind(globalThis) : null
}

/** Read the live served paths; {} when the server does not offer them. */
export async function fetchServedPaths(fetchImpl: ApiFetch | null = defaultFetch()): Promise<ServedPaths> {
  if (!fetchImpl) return {}
  try {
    const response = await fetchImpl("/api/paths", { credentials: "same-origin", cache: "no-store" })
    if (!response.ok) return {}
    const body: unknown = await response.json()
    if (typeof body !== "object" || body === null) return {}
    const paths = (body as { paths?: unknown }).paths
    if (typeof paths !== "object" || paths === null || Array.isArray(paths)) return {}
    const result: ServedPaths = {}
    for (const [id, path] of Object.entries(paths as Record<string, unknown>)) {
      if (typeof path === "string" && path.trim() !== "") result[id] = path
    }
    return result
  } catch {
    return {}
  }
}
