import * as React from "react"
import { useServiceStatus } from "../hooks/useServiceStatus"
import { CHECK_INTERVAL_MS, FetchLike, Status } from "../lib/reachability"
import { groupServices, resolveAddress, Service, ServiceGroup } from "../lib/services"
import ServiceCard from "./ServiceCard"

export interface ServiceCollectionProps {
  services: Service[]
  intervalMs?: number
  fetchImpl?: FetchLike
  /** The host {host} resolves to; defaults to the page's own host once mounted. */
  hostname?: string | null
}

export interface ServiceCollectionViewProps {
  groups: ServiceGroup[]
  hrefs: Record<string, string | null>
  statuses: Record<string, Status>
  lastChecked: Date | null
  intervalMs: number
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
}) => {
  const services = groups.flatMap(g => g.services)
  if (services.length === 0) {
    return <p className="empty">No services are listed yet. Add one to src/data/services.json and rebuild.</p>
  }
  const up = services.filter(s => statuses[s.id] === "up").length
  let index = 0

  return (
    <>
      <p className="summary" aria-live="polite">
        {lastChecked ? `${up} of ${services.length} services up` : `Checking ${services.length} services`}
      </p>
      <noscript>
        <p className="footnote">Links and live status need JavaScript in this browser.</p>
      </noscript>
      {groups.map(group => (
        <section className="group" key={group.id} aria-labelledby={group.id}>
          <h2 className={group.name ? "group__title" : "visually-hidden"} id={group.id}>
            {group.name ?? "Services"}
          </h2>
          <ul className="grid" role="list">
            {group.services.map(service => (
              <ServiceCard
                key={service.id}
                service={service}
                href={hrefs[service.id] ?? null}
                status={statuses[service.id] ?? "checking"}
                index={index++}
              />
            ))}
          </ul>
        </section>
      ))}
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
    </>
  )
}

/** The stateful wrapper: resolves {host}, polls reachability, and hands plain values to the view. */
const ServiceCollection: React.FC<ServiceCollectionProps> = ({ services, intervalMs, fetchImpl, hostname }) => {
  const host = usePageHostname(hostname)
  const hrefs = React.useMemo(
    () => Object.fromEntries(services.map(s => [s.id, resolveAddress(s.address, host)])),
    [services, host],
  )
  const targets = React.useMemo(() => services.map(s => ({ id: s.id, url: hrefs[s.id] })), [services, hrefs])
  const { statuses, lastChecked } = useServiceStatus(targets, { intervalMs, fetchImpl })
  const groups = React.useMemo(() => groupServices(services), [services])

  return (
    <ServiceCollectionView
      groups={groups}
      hrefs={hrefs}
      statuses={statuses}
      lastChecked={lastChecked}
      intervalMs={intervalMs ?? CHECK_INTERVAL_MS}
    />
  )
}

export default ServiceCollection
