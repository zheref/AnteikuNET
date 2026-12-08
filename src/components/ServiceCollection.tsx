import * as React from "react"
import { useServiceStatus } from "../hooks/useServiceStatus"
import type { FetchLike } from "../lib/reachability"
import { groupServices, resolveAddress, Service, slugify } from "../lib/services"
import ServiceCard from "./ServiceCard"

export interface ServiceCollectionProps {
  services: Service[]
  intervalMs?: number
  fetchImpl?: FetchLike
}

function useHostname(): string | null {
  const [hostname, setHostname] = React.useState<string | null>(null)
  React.useEffect(() => {
    setHostname(window.location.hostname || "localhost")
  }, [])
  return hostname
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })
}

/** The collection: a summary, then the cards, grouped when the data groups them. */
const ServiceCollection: React.FC<ServiceCollectionProps> = ({ services, intervalMs, fetchImpl }) => {
  const hostname = useHostname()
  const hrefs = React.useMemo(
    () => Object.fromEntries(services.map(s => [s.id, resolveAddress(s.address, hostname)])),
    [services, hostname],
  )
  const targets = React.useMemo(() => services.map(s => ({ id: s.id, url: hrefs[s.id] })), [services, hrefs])
  const { statuses, lastChecked } = useServiceStatus(targets, { intervalMs, fetchImpl })
  const groups = groupServices(services)
  const up = services.filter(s => statuses[s.id] === "up").length
  let index = 0

  if (services.length === 0) {
    return <p className="empty">No services are listed yet. Add one to src/data/services.json and rebuild.</p>
  }

  return (
    <>
      <p className="summary" aria-live="polite">
        {lastChecked ? `${up} of ${services.length} services up` : `Checking ${services.length} services`}
      </p>
      {groups.map(group => (
        <section
          className="group"
          key={group.name ?? "ungrouped"}
          aria-labelledby={group.name ? `group-${slugify(group.name)}` : undefined}
          aria-label={group.name ? undefined : "Services"}
        >
          {group.name ? (
            <h2 className="group__title" id={`group-${slugify(group.name)}`}>
              {group.name}
            </h2>
          ) : null}
          <ul className="grid" role="list">
            {group.services.map(service => (
              <ServiceCard
                key={service.id}
                service={service}
                href={hrefs[service.id]}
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
            is re-checked from this browser every {Math.round((intervalMs ?? 30_000) / 1000)} seconds.
          </>
        ) : (
          "Status is checked from this browser."
        )}
      </p>
    </>
  )
}

export default ServiceCollection
