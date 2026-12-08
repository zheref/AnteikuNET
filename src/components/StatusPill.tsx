import * as React from "react"
import type { Status } from "../lib/reachability"

export const STATUS_LABEL: Record<Status, string> = {
  checking: "Checking",
  up: "Up",
  down: "Down",
}

/** Status in words and colour, never colour alone. */
const StatusPill: React.FC<{ status: Status }> = ({ status }) => (
  <span className={`status status--${status}`} data-status={status}>
    <span className="status__dot" aria-hidden="true" />
    <span className="status__label">
      <span className="visually-hidden">Status: </span>
      {STATUS_LABEL[status]}
    </span>
  </span>
)

export default StatusPill
