import * as React from "react"
import { render, screen } from "@testing-library/react"
import ServiceCard from "../../components/ServiceCard"
import StatusPill from "../../components/StatusPill"

const service = { id: "plex", name: "Plex", icon: "🎬", address: "http://{host}:32400/", description: "Media" }

test("before the host is known the card shows its name without a broken link", () => {
  render(
    <ul>
      <ServiceCard service={service} href={null} status="checking" index={0} />
    </ul>,
  )
  expect(screen.queryByRole("link")).toBeNull()
  expect(screen.getByRole("heading", { name: "Plex" })).toBeInTheDocument()
  expect(screen.getByText("…:32400")).toBeInTheDocument()
  expect(screen.queryByText(/\{host\}/)).toBeNull()
  expect(screen.getByText("Checking")).toBeInTheDocument()
})

test("the card carries its stagger index for the entrance motion", () => {
  render(
    <ul>
      <ServiceCard service={service} href="http://h:32400/" status="up" index={4} />
    </ul>,
  )
  expect(screen.getByRole("listitem").style.getPropertyValue("--card-index")).toBe("4")
})

test.each([
  ["up", "Up"],
  ["down", "Down"],
  ["checking", "Checking"],
] as const)("the %s pill states its status in words, not colour alone", (status, label) => {
  const { container } = render(<StatusPill status={status} />)
  expect(container.textContent).toBe(`Status: ${label}`)
  expect(container.firstChild).toHaveClass(`status--${status}`)
})
