import * as React from "react"
import { ServiceControl, useServiceControl } from "../hooks/useServiceControl"
import { useServiceStatus } from "../hooks/useServiceStatus"
import type { ApiFetch } from "../lib/control"
import { fetchServedPaths, ServedPaths } from "../lib/paths"
import { CHECK_INTERVAL_MS, FetchLike, Status } from "../lib/reachability"
import { groupServices, portOf, resolveAddress, Service, ServiceGroup, shownAddress } from "../lib/services"
import { useLanguage } from "./Language"
import KazokuBanner from "./KazokuBanner"
import HostBanner from "./HostBanner"
import Masthead from "./Masthead"
import ServiceToolbar from "./ServiceToolbar"
import ControlPanel from "./ControlPanel"
import ServiceCard, { CardControls } from "./ServiceCard"

export interface ServiceCollectionProps extends React.PropsWithChildren {
  services: Service[]
  intervalMs?: number
  fetchImpl?: FetchLike
  /** The host {host} resolves to; defaults to the page's own host once mounted. */
  hostname?: string | null
  /** The same-origin fetch for the control API (ANT#9); defaults to the browser's. */
  apiFetch?: ApiFetch
}

export interface ServiceCollectionViewProps extends React.PropsWithChildren {
  groups: ServiceGroup[]
  platforms?: ServiceGroup[]
  wan?: boolean
  onWan?(wan: boolean): void
  hrefs: Record<string, string | null>
  /** Resolved launch URLs (exp://…) for cards that declare one; absent otherwise. */
  launches?: Record<string, string | null>
  statuses: Record<string, Status>
  lastChecked: Date | null
  /** Service control (ANT#9); without it the collection is view-only. */
  control?: ServiceControl
  /** Live served directory per card id (LAN only); absent or empty shows none. */
  servedPaths?: ServedPaths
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

/** The collection as plain values: a summary, then the cards, grouped when the data groups them. */
export const ServiceCollectionView: React.FC<ServiceCollectionViewProps> = ({
  groups,
  platforms = groups,
  wan = false,
  onWan = () => {},
  hrefs,
  launches = {},
  statuses,
  lastChecked,
  control,
  servedPaths = {},
  children,
}) => {
  const { t } = useLanguage()
  const defaultGroup = platforms.find(g => g.name === "Web")?.id ?? platforms.find(g => g.name === "Native")?.id ?? ""
  const [groupId, setGroupId] = React.useState(defaultGroup)
  const search = React.useRef<HTMLInputElement>(null)
  const [query, setQuery] = React.useState("")
  const [list, setList] = React.useState(true)
  const selected = groups.filter(g => !groupId || g.id === groupId)
  const services = (defaultGroup ? selected : groups).flatMap(g => g.services)
  if (platforms.length === 0) {
    return (
      <>
        <Masthead />
        <p className="empty">{t("No services are listed yet.", "Aún no hay servicios.")}</p>
        {children && <div className="grid">{children}</div>}
      </>
    )
  }
  // Only active entries are counted; an inactive one is listed but never checked.
  const active = services.filter(s => s.active)
  const up = active.filter(s => statuses[s.id] === "up").length
  const inactive = services.length - active.length
  const count = active.length
  const serviceLabel = count === 1 ? t("service", "servicio") : t("services", "servicios")
  const hasResults = lastChecked && active.some(s => statuses[s.id] === "up" || statuses[s.id] === "down")
  const checked = count === 0 ? null : hasResults
    ? t(`${up} of ${count} ${serviceLabel} up`, `${up} de ${count} ${serviceLabel} en línea`)
    : t(`Checking ${count} ${serviceLabel}`, `Verificando ${count} ${serviceLabel}`)
  const notServed = inactive > 0 ? t(`${inactive} not served yet`, `${inactive} sin publicar`) : null
  const summary = [checked, notServed].filter(Boolean).join(" · ")
  const health = hasResults ? (up === count ? "up" : "down") : undefined
  const term = query.trim().toLowerCase()
  const results = selected
    .map(group => ({
      ...group,
      services: group.services.filter(service => {
        if (!term) return true
        const href = hrefs[service.id]
        return [service.name, service.description, service.descriptionEs, href ?? shownAddress(service, href), service.port]
          .join(" ").toLowerCase().includes(term)
      }),
    }))
    .filter(group => group.services.length)
  const panel = control && (!wan || control.status?.signedIn) ? (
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
      <Masthead summary={summary} health={health} lastChecked={hasResults ? lastChecked : null}>
        {unsupported ? null : panel}
      </Masthead>
      <noscript>
        <p className="footnote">{t("Live status needs JavaScript.", "Activa JavaScript para ver el estado en vivo.")}</p>
      </noscript>
      {!wan && !term && <KazokuBanner />}
      <HostBanner />
      {unsupported ? panel : null}
      <ServiceToolbar
        groups={platforms}
        wan={wan}
        onWan={onWan}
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
          {!selected.length && wan
            ? t("No public version is available for this platform yet.", "Aún no hay versiones públicas para esta plataforma.")
            : t("No matching products.", "No hay productos que coincidan.")}{" "}
          <button
            type="button"
            className="control__button"
            onClick={() => {
              setQuery("")
              if (!selected.length && wan) onWan(false)
              else if (!defaultGroup) setGroupId("")
              search.current?.focus()
            }}
          >
            {!selected.length && wan ? t("View LAN", "Ver LAN")
              : defaultGroup ? t("Clear search", "Borrar búsqueda") : t("Show all products", "Ver todos los productos")}
          </button>
        </p>
      ) : null}
      <div className={list ? "grid" : "grid grid--tiles"}>
        {results.map(group => (
          <section className="group" key={group.id} aria-labelledby={group.id}>
            <h2 className="visually-hidden" id={group.id}>{group.name === "Native" ? t("Native", "Nativa") : group.name ?? t("Services", "Servicios")}</h2>
            <ul role="list">
              {group.services.map(service => (
                <ServiceCard
                  key={service.id}
                  service={service}
                  href={hrefs[service.id] ?? null}
                  launchHref={wan ? null : launches[service.id] ?? null}
                  status={service.active ? (statuses[service.id] ?? "checking") : "inactive"}
                  index={index++}
                  controls={wan ? undefined : controlsFor(control, service)}
                  servedFrom={wan || !service.active ? null : servedPaths[service.id] ?? null}
                />
              ))}
            </ul>
          </section>
        ))}
        {children}
      </div>
    </>
  )
}

/** The stateful wrapper: resolves {host}, polls reachability, and hands plain values to the view. */
const ServiceCollection: React.FC<ServiceCollectionProps> = ({ services, intervalMs, fetchImpl, hostname, apiFetch, children }) => {
  const host = usePageHostname(hostname)
  const [wan, setWan] = React.useState(false)
  const secureOrigin = typeof window !== "undefined" && window.location.protocol === "https:"
  const platforms = React.useMemo(() => groupServices(services), [services])
  const catalog = React.useMemo(() => wan
    ? services.flatMap(service => service.wan
      ? [{ ...service, address: service.wan, health: undefined, port: portOf(service.wan), active: true }]
      : [])
    : services, [services, wan])
  const hrefs = React.useMemo(() => Object.fromEntries(catalog.map(s =>
    [s.id, s.active && s.address ? resolveAddress(s.address, host) : null],
  )), [catalog, host])
  // Launch links (Expo Go's exp://) share the address host but never feed the reachability probes.
  const launches = React.useMemo(() => Object.fromEntries(services.flatMap(s =>
    s.active && s.launch ? [[s.id, resolveAddress(s.launch, host)]] : [],
  )), [services, host])
  // Only active entries are status-checked; an inactive one is never fetched.
  const targets = React.useMemo(() => catalog.filter(s => s.active).map(s => {
    // The health URL is LAN-only: the WAN catalog above drops it with the LAN address.
    const url = s.health ? resolveAddress(s.health, host) : hrefs[s.id]
    // Browsers block insecure fetches from a secure page. Keep the actual links intact.
    return { id: s.id, url: secureOrigin && url && /^http:/i.test(url) ? "/api/reachability/" + s.id : url }
  }), [catalog, hrefs, host, secureOrigin])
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
  // Live served paths: read on load, on the status interval, and again after every
  // reachability check (so Recheck and post-action follow-ups refresh them too).
  const [servedPaths, setServedPaths] = React.useState<ServedPaths>({})
  React.useEffect(() => {
    let alive = true
    const read = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return
      void fetchServedPaths(apiFetch).then(next => {
        if (alive) setServedPaths(next)
      })
    }
    read()
    const timer = setInterval(read, intervalMs ?? CHECK_INTERVAL_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [apiFetch, intervalMs, lastChecked])

  return (
    <ServiceCollectionView
      groups={groups}
      platforms={platforms}
      wan={wan}
      onWan={setWan}
      hrefs={hrefs}
      launches={launches}
      statuses={statuses}
      lastChecked={lastChecked}
      control={control}
      servedPaths={servedPaths}
    >
      {children}
    </ServiceCollectionView>
  )
}

export default ServiceCollection
