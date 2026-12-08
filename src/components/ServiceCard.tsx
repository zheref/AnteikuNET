import * as React from "react"
import type { Status } from "../lib/reachability"
import { displayAddress, HOST_TOKEN, isImageIcon, Service } from "../lib/services"
import StatusPill from "./StatusPill"

export interface ServiceCardProps {
  service: Service
  /** The address with {host} resolved, or null until the host is known. */
  href: string | null
  status: Status
  index: number
}

/**
 * One service as a glass card. The name is the link; its hit area is
 * stretched over the whole card, so selecting anywhere opens the service.
 */
const ServiceCard: React.FC<ServiceCardProps> = ({ service, href, status, index }) => {
  // Before the host is known (server HTML, or no JavaScript) the raw {host} token is never shown.
  const shown = displayAddress(href ?? service.address.split(HOST_TOKEN).join("…"))
  return (
    <li
      className="card"
      data-status={status}
      style={{ "--card-index": index } as React.CSSProperties}
    >
      <div className="card__icon" aria-hidden="true">
        {isImageIcon(service.icon) ? <img src={service.icon} alt="" width={32} height={32} /> : service.icon}
      </div>
      <div className="card__body">
        <h3 className="card__name">
          {href ? (
            <a className="card__link" href={href}>
              {service.name}
            </a>
          ) : (
            <span className="card__link card__link--pending">{service.name}</span>
          )}
        </h3>
        <p className="card__address">{shown}</p>
        <p className="card__description">{service.description}</p>
      </div>
      <div className="card__status">
        <StatusPill status={status} />
      </div>
    </li>
  )
}

export default ServiceCard
