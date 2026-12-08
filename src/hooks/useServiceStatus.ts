import * as React from "react"
import { CHECK_INTERVAL_MS, checkReachability, FetchLike, Status } from "../lib/reachability"

export interface StatusTarget {
  id: string
  url: string | null
}

export interface StatusSnapshot {
  statuses: Record<string, Status>
  lastChecked: Date | null
}

/**
 * Polls every target's reachability on an interval (ANT#1 AC-2, AC-3, SC-2).
 * A hidden tab skips its tick and re-checks as soon as it is visible again.
 */
export function useServiceStatus(
  targets: StatusTarget[],
  options: { intervalMs?: number; fetchImpl?: FetchLike } = {},
): StatusSnapshot {
  const intervalMs = options.intervalMs ?? CHECK_INTERVAL_MS
  const fetchImpl = options.fetchImpl
  const key = targets.map(t => `${t.id}=${t.url ?? ""}`).join("|")
  const [snapshot, setSnapshot] = React.useState<StatusSnapshot>(() => ({
    statuses: Object.fromEntries(targets.map(t => [t.id, "checking" as Status])),
    lastChecked: null,
  }))

  React.useEffect(() => {
    let cancelled = false
    const ready = targets.filter((t): t is { id: string; url: string } => t.url !== null)
    if (ready.length === 0) return undefined

    const runChecks = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return
      const results = await Promise.all(
        ready.map(async t => [t.id, await checkReachability(t.url, { fetchImpl })] as const),
      )
      if (cancelled) return
      setSnapshot(previous => ({
        statuses: { ...previous.statuses, ...Object.fromEntries(results) },
        lastChecked: new Date(),
      }))
    }

    void runChecks()
    const timer = setInterval(() => void runChecks(), intervalMs)
    const onVisible = () => {
      if (document.visibilityState === "visible") void runChecks()
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      cancelled = true
      clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
    // `key` stands for `targets`: it changes exactly when an id or url does.
  }, [key, intervalMs, fetchImpl])

  return snapshot
}
