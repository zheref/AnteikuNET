import * as React from "react"
import { useLanguage } from "./Language"
import { spanishControlMessage, ACTION_LABEL, AgentState, CONTROL_ACTIONS, ControlAction } from "../lib/control"
import { isImageIcon, portLabel, Service, shownAddress } from "../lib/services"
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
  const { t } = useLanguage()
  const port = t(portLabel(service), service.port === null ? "Sin puerto web" : `Puerto ${service.port}`)
  const shown = shownAddress(service, href)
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
        <p className="card__description">{t(service.description, service.descriptionEs ?? service.description)}</p>
      </div>
      {link ? (
        <svg className="card__arrow" aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 18 18 6M6 6h12v12" />
        </svg>
      ) : null}
      <div className="card__footer">
        <p className="card__address">
          <span className="card__port" title={port}>
            {service.port === null ? port : (
              <>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
                  strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 5h18v12h-5v3H8v-3H3zM7.5 5v4m3-4v4m3-4v4m3-4v4" />
                </svg>
                <span className="visually-hidden">{t("Port ", "Puerto ")}</span>{service.port}
              </>
            )}
          </span>
          {/* A real space, so the port and address never read as one word. */}
          {shown ? <> <code className="card__address-text">{shown}</code></> : null}
        </p>
        <StatusPill status={shownStatus} />
      </div>
      {controls && service.active ? (
        <div className="card__controls" role="group" aria-label={`${t("Control", "Administrar")} ${service.name}`}>
          {CONTROL_ACTIONS.map(action => {
            const label = t(ACTION_LABEL[action], { start: "Iniciar", stop: "Detener", restart: "Reiniciar" }[action])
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
                aria-label={`${label} ${service.name}`}
                aria-disabled={unavailable || undefined}
                onClick={() => {
                  if (!unavailable) controls.onAction(action)
                }}
              >
                {label}
              </button>
            )
          })}
          <span className="card__control-message" role="status">
            {controls.pending
              ? t(PENDING_LABEL[controls.pending], { start: "Iniciando…", stop: "Deteniendo…", restart: "Reiniciando…" }[controls.pending])
              : t(controls.message, spanishControlMessage(controls.message))}
          </span>
        </div>
      ) : null}
    </li>
  )
}

export default ServiceCard
