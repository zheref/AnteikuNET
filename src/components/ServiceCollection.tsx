import * as React from "react"
import { ServiceControl, useServiceControl } from "../hooks/useServiceControl"
import { useServiceStatus } from "../hooks/useServiceStatus"
import type { ApiFetch } from "../lib/control"
import { CHECK_INTERVAL_MS, FetchLike, Status } from "../lib/reachability"
import { groupServices, resolveAddress, Service, ServiceGroup, shownAddress } from "../lib/services"
import Masthead from "./Masthead"
import ServiceToolbar from "./ServiceToolbar"
import ControlPanel from "./ControlPanel"
import ServiceCard, { CardControls } from "./ServiceCard"

export interface ServiceCollectionProps {
  services: Service[]
  intervalMs?: number
  fetchImpl?: FetchLike
  /** The host {host} resolves to; defaults to the page's own host once mounted. */
  hostname?: string | null
  /** The same-origin fetch for the control API (ANT#9); defaults to the browser's. */
  apiFetch?: ApiFetch
}

export interface ServiceCollectionViewProps {
  groups: ServiceGroup[]
  hrefs: Record<string, string | null>
  statuses: Record<string, Status>
  lastChecked: Date | null
  intervalMs: number
  /** Service control (ANT#9); without it the collection is view-only. */
  control?: ServiceControl
}

function controlsFor(control: ServiceControl | undefined, service: Service): CardControls | undefined {
  const status = control?.status
  if (!control || !status?.signedIn || !status.available || !service.active) return undefined
  if (!Object.prototype.hasOwnProperty.call(status.services, service.id)) return undefined
  return {
    state: status.services[service.id] ?? null,
    pending: control.pending[service.id] ?? null,
    message: control.messages[service.id] ?? "",
    onAction: action => void control.act(service.id, action),
  }
}

function usePageHostname(override: string | null | undefined): string | null {
  const [hostname, setHostname] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (override === undefined) setHostname(window.location.hostname || "localhost")
  }, [override])
  return override === undefined ? hostname : override
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })
}

/** The collection as plain values: a summary, then the cards, grouped when the data groups them. */
export const ServiceCollectionView: React.FC<ServiceCollectionViewProps> = ({
  groups,
  hrefs,
  statuses,
  lastChecked,
  intervalMs,
  control,
}) => {
  const [groupId, setGroupId] = React.useState("")
  const search = React.useRef<HTMLInputElement>(null)
  const [query, setQuery] = React.useState("")
  const [list, setList] = React.useState(false)
  const services = groups.flatMap(g => g.services)
  if (services.length === 0) {
    return (
      <>
        <Masthead />
        <p className="empty">No services are listed yet. Add one to src/data/services.json and rebuild.</p>
      </>
    )
  }
  // Only active entries are counted; an inactive one is listed but never checked.
  const active = services.filter(s => s.active)
  const up = active.filter(s => statuses[s.id] === "up").length
  const inactive = services.length - active.length
  const checked =
    active.length === 0
      ? null
      : lastChecked
        ? `${up} of ${active.length} services up`
        : `Checking ${active.length} services`
  const notServed = inactive > 0 ? `${inactive} not served yet` : null
  const summary = [checked, notServed].filter(Boolean).join(" · ")
  const health = active.length && lastChecked ? (up === active.length ? "up" : "down") : undefined
  const term = query.trim().toLowerCase()
  const results = groups
    .filter(group => !groupId || group.id === groupId)
    .map(group => ({
      ...group,
      services: group.services.filter(service => {
        if (!term) return true
        const href = hrefs[service.id]
        return [service.name, service.description, href ?? shownAddress(service, href), service.port]
          .join(" ").toLowerCase().includes(term)
      }),
    }))
    .filter(group => group.services.length)
  const panel = control ? (
    <ControlPanel
      status={control.status}
      signingIn={control.signingIn}
      signInError={control.signInError}
      onSignIn={control.signIn}
      onSignOut={control.signOut}
      onDismissError={control.clearSignInError}
    />
  ) : null
  const unsupported = control?.status?.supported === false
  let index = 0

  return (
    <>
      <Masthead summary={summary} health={health}>{unsupported ? null : panel}</Masthead>
      <noscript>
        <p className="footnote">Links and live status need JavaScript in this browser.</p>
      </noscript>
      <ServiceToolbar
        groups={groups}
        groupId={groupId}
        onGroup={setGroupId}
        query={query}
        search={search}
        onSearch={setQuery}
        list={list}
        onLayout={setList}
      />
      {results.length === 0 ? (
        <p className="empty" role="status">
          No matching products.{" "}
          <button
            type="button"
            className="control__button"
            onClick={() => {
              setQuery("")
              setGroupId("")
              search.current?.focus()
            }}
          >
            Show all products
          </button>
        </p>
      ) : null}
      <div className={list ? "grid grid--list" : "grid"}>
        {results.map(group => (
          <section className="group" key={group.id} aria-labelledby={group.id}>
            <h2 className="visually-hidden" id={group.id}>{group.name ?? "Services"}</h2>
            <ul role="list">
              {group.services.map(service => (
                <ServiceCard
                  key={service.id}
                  service={service}
                  href={hrefs[service.id] ?? null}
                  status={service.active ? (statuses[service.id] ?? "checking") : "inactive"}
                  index={index++}
                  controls={controlsFor(control, service)}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
      <p className="footnote">
        {lastChecked ? (
          <>
            Last checked at <time dateTime={lastChecked.toISOString()}>{formatTime(lastChecked)}</time>. Status
            is re-checked from this browser every {Math.round(intervalMs / 1000)} seconds.
          </>
        ) : (
          "Status is checked from this browser."
        )}
      </p>
      {unsupported ? panel : null}
    </>
  )
}

/** The stateful wrapper: resolves {host}, polls reachability, and hands plain values to the view. */
const ServiceCollection: React.FC<ServiceCollectionProps> = ({ services, intervalMs, fetchImpl, hostname, apiFetch }) => {
  const host = usePageHostname(hostname)
  const secureOrigin = host && typeof window !== "undefined" && window.location.protocol === "https:"
    ? window.location.origin : null
  const catalog = React.useMemo(() => services.map(service => {
    if (!secureOrigin || service.id !== "anteikunet") return service
    return { ...service, address: secureOrigin + "/", port: Number(new URL(secureOrigin).port) || 443 }
  }), [services, secureOrigin])
  const hrefs = React.useMemo(() => Object.fromEntries(catalog.map(s =>
    [s.id, s.active && s.address ? resolveAddress(s.address, host) : null],
  )), [catalog, host])
  // Only active entries are status-checked; an inactive one is never fetched.
  const targets = React.useMemo(() => catalog.filter(s => s.active).map(s => ({
    id: s.id,
    // Browsers block insecure fetches from a secure page. Keep the actual links intact.
    url: secureOrigin && hrefs[s.id]?.startsWith("http:") ? "/api/reachability/" + s.id : hrefs[s.id],
  })), [catalog, hrefs, secureOrigin])
  const { statuses, lastChecked, recheck } = useServiceStatus(targets, { intervalMs, fetchImpl })
  const groups = React.useMemo(() => groupServices(catalog), [catalog])
  // After an action, re-check reachability at once and again shortly after, as a service
  // takes a few seconds to bind its port (SC-1 bounds the wait at 30 seconds either way).
  const followUps = React.useRef<ReturnType<typeof setTimeout>[]>([])
  React.useEffect(() => () => followUps.current.forEach(clearTimeout), [])
  const onSettled = React.useCallback(() => {
    recheck()
    followUps.current.forEach(clearTimeout)
    followUps.current = [setTimeout(recheck, 4000), setTimeout(recheck, 10000)]
  }, [recheck])
  const control = useServiceControl({ fetchImpl: apiFetch, intervalMs: intervalMs ?? CHECK_INTERVAL_MS, onSettled })

  return (
    <ServiceCollectionView
      groups={groups}
      hrefs={hrefs}
      statuses={statuses}
      lastChecked={lastChecked}
      intervalMs={intervalMs ?? CHECK_INTERVAL_MS}
      control={control}
    />
  )
}

export default ServiceCollection
