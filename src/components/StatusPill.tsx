import * as React from "react"
import { useLanguage } from "./Language"
import type { Status } from "../lib/reachability"

/** A card's status: a live check result, or "inactive" for an entry not served yet. */
export type CardStatus = Status | "inactive"

export const STATUS_LABEL: Record<CardStatus, string> = {
  checking: "Checking",
  up: "Up",
  down: "Down",
  inactive: "Not served yet",
}

/** Status in words and colour, never colour alone. */
const STATUS_ES: Record<CardStatus, string> = {
  checking: "Verificando", up: "En línea", down: "Sin conexión", inactive: "Sin publicar",
}

const StatusPill: React.FC<{ status: CardStatus }> = ({ status }) => {
  const { t } = useLanguage()
  return (
    <span className={`status status--${status}`} data-status={status}>
      <span className="status__dot" aria-hidden="true" />
      <span className="status__label">
        <span className="visually-hidden">{t("Status:", "Estado:")} </span>
        {t(STATUS_LABEL[status], STATUS_ES[status])}
      </span>
    </span>
  )
}

export default StatusPill
