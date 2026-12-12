import * as React from "react"
import { ACTION_LABEL, AgentState, CONTROL_ACTIONS, ControlAction } from "../lib/control"
import { displayAddress, HOST_TOKEN, isImageIcon, portLabel, Service } from "../lib/services"
import StatusPill, { CardStatus } from "./StatusPill"

/** Start, Stop and Restart for a card the owner may control (ANT#9); absent when signed out. */
export interface CardControls {
  /** launchd's view of the service, or null when unknown. */
  state: AgentState | null
  pending: ControlAction | null
  message: string
  onAction(action: ControlAction): void
}

const PENDING_LABEL: Record<ControlAction, string> = { start: "Starting…", stop: "Stopping…", restart: "Restarting…" }

export interface ServiceCardProps {
  service: Service
  /**
   * The address with {host} resolved, or null until the host is known. Always
   * null for an inactive entry, which is never linked.
   */
  href: string | null
  status: CardStatus
  index: number
  controls?: CardControls
}

/**
 * One service as a glass card. The name is the link; its hit area is
 * stretched over the whole card, so selecting anywhere opens the service.
 * An inactive entry (not served yet) is listed with no link.
 */
const ServiceCard: React.FC<ServiceCardProps> = ({ service, href, status, index, controls }) => {
  const address = service.active ? (href ?? service.address) : service.address
  // Before the host is known (server HTML, or no JavaScript) the raw {host} token is never shown.
  // An inactive entry with no address shows its port label alone; the pill says it is not served.
  const shown = address ? displayAddress(address.split(HOST_TOKEN).join("…")) : null
  const link = service.active ? href : null
  const shownStatus: CardStatus = service.active ? status : "inactive"
  return (
    <li
      className="card"
      data-status={shownStatus}
      style={{ "--card-index": index } as React.CSSProperties}
    >
      <div className="card__icon" aria-hidden="true">
        {isImageIcon(service.icon) ? <img src={service.icon} alt="" width={32} height={32} /> : service.icon}
      </div>
      <div className="card__body">
        <h3 className="card__name">
          {link ? (
            <a className="card__link" href={link}>
              {service.name}
            </a>
          ) : service.active ? (
            <span className="card__link card__link--pending">{service.name}</span>
          ) : (
            <span className="card__link card__link--inactive">{service.name}</span>
          )}
        </h3>
        <p className="card__description">{service.description}</p>
      </div>
      {link ? (
        <svg className="card__arrow" aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 18 18 6M6 6h12v12" />
        </svg>
      ) : null}
      <div className="card__footer">
        <p className="card__address">
          <span className="card__port">{portLabel(service)}</span>
          {/* A real space, so the port and address never read as one word. */}
          {shown ? <> <span className="card__address-text">{shown}</span></> : null}
        </p>
        <StatusPill status={shownStatus} />
      </div>
      {controls && service.active ? (
        <div className="card__controls" role="group" aria-label={`Control ${service.name}`}>
          {CONTROL_ACTIONS.map(action => {
            // aria-disabled rather than disabled: the button keeps focus while its action runs
            // and after it settles, so a keyboard user is never dropped back to the page.
            const unavailable =
              controls.pending !== null ||
              (action === "start" && controls.state === "running") ||
              (action === "stop" && controls.state === "stopped")
            return (
              <button
                key={action}
                type="button"
                className="card__control"
                aria-label={`${ACTION_LABEL[action]} ${service.name}`}
                aria-disabled={unavailable || undefined}
                onClick={() => {
                  if (!unavailable) controls.onAction(action)
                }}
              >
                {ACTION_LABEL[action]}
              </button>
            )
          })}
          <span className="card__control-message" role="status">
            {controls.pending ? PENDING_LABEL[controls.pending] : controls.message}
          </span>
        </div>
      ) : null}
    </li>
  )
}

export default ServiceCard
