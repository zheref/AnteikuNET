import * as React from "react"
import { displayAddress, HOST_TOKEN, isImageIcon, portLabel, Service } from "../lib/services"
import StatusPill, { CardStatus } from "./StatusPill"

export interface ServiceCardProps {
  service: Service
  /**
   * The address with {host} resolved, or null until the host is known. Always
   * null for an inactive entry, which is never linked.
   */
  href: string | null
  status: CardStatus
  index: number
}

/**
 * One service as a glass card. The name is the link; its hit area is
 * stretched over the whole card, so selecting anywhere opens the service.
 * An inactive entry (not served yet) is listed with no link.
 */
const ServiceCard: React.FC<ServiceCardProps> = ({ service, href, status, index }) => {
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
        <p className="card__address">
          <span className="card__port">{portLabel(service)}</span>
          {/* A real space, so the port and address never read as one word. */}
          {shown ? <> <span className="card__address-text">{shown}</span></> : null}
        </p>
        <p className="card__description">{service.description}</p>
      </div>
      <div className="card__status">
        <StatusPill status={shownStatus} />
      </div>
    </li>
  )
}

export default ServiceCard
