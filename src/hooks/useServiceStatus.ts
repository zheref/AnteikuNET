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
 * Each target's result is committed as soon as it settles, so one slow
 * service never holds back the others. A hidden tab skips its tick and
 * re-checks as soon as it is visible again. Runs are numbered per target: a
 * result older than one already shown is dropped, and every request still in
 * flight is aborted when the targets change or the component unmounts.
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
    const ready = targets.filter((t): t is { id: string; url: string } => t.url !== null)
    if (ready.length === 0) return undefined
    const controller = typeof AbortController === "function" ? new AbortController() : null
    let cancelled = false
    let run = 0
    const shown: Record<string, number> = {}

    const runChecks = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return
      const thisRun = ++run
      for (const target of ready) {
        void checkReachability(target.url, { fetchImpl, signal: controller?.signal }).then(status => {
          if (cancelled || (shown[target.id] ?? 0) > thisRun) return
          shown[target.id] = thisRun
          setSnapshot(previous => ({
            statuses: { ...previous.statuses, [target.id]: status },
            lastChecked: new Date(),
          }))
        })
      }
    }

    runChecks()
    const timer = setInterval(runChecks, intervalMs)
    const onVisible = () => {
      if (document.visibilityState === "visible") runChecks()
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      cancelled = true
      controller?.abort()
      clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
    // `key` stands for `targets`: it changes exactly when an id or url does.
  }, [key, intervalMs, fetchImpl])

  return snapshot
}
