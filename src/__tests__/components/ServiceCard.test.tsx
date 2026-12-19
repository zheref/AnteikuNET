import * as React from "react"
import { render, screen } from "@testing-library/react"
import ServiceCard from "../../components/ServiceCard"
import StatusPill from "../../components/StatusPill"

const service = {
  id: "plex",
  name: "Plex",
  icon: "🎬",
  address: "http://{host}:32400/",
  description: "Media",
  port: 32400,
  active: true,
}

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
  expect(screen.getByTitle("Port 32400")).toHaveClass("card__port")
  // A real space separates the port from the address, so they never read as one word.
  expect(document.querySelector(".card__address")?.textContent).toBe("Port 32400 …:32400")
})

test("the card carries its stagger index for the entrance motion", () => {
  render(
    <ul>
      <ServiceCard service={service} href="http://h:32400/" status="up" index={4} />
    </ul>,
  )
  expect(screen.getByRole("listitem").style.getPropertyValue("--card-index")).toBe("4")
})

test("an inactive entry is listed with no link and a not-served pill, whatever status it is handed", () => {
  render(
    <ul>
      <ServiceCard
        service={{ ...service, address: null, port: 3080, active: false }}
        href="http://h:32400/"
        status="up"
        index={0}
      />
    </ul>,
  )
  expect(screen.queryByRole("link")).toBeNull()
  expect(screen.getByRole("heading", { name: "Plex" })).toBeInTheDocument()
  expect(document.querySelector(".card__address-text")).toBeNull()
  expect(screen.getByText("Not served yet")).toBeInTheDocument()
  expect(screen.getByRole("listitem")).toHaveAttribute("data-status", "inactive")
  expect(screen.getByTitle("Port 3080")).toHaveClass("card__port")
})

test("an entry with no web service says it has no port", () => {
  render(
    <ul>
      <ServiceCard service={{ ...service, address: null, port: null, active: false }} href={null} status="checking" index={0} />
    </ul>,
  )
  expect(screen.getByText("No web port")).toHaveClass("card__port")
})

test.each([
  ["up", "Up"],
  ["down", "Down"],
  ["checking", "Checking"],
  ["inactive", "Not served yet"],
] as const)("the %s pill states its status in words, not colour alone", (status, label) => {
  const { container } = render(<StatusPill status={status} />)
  expect(container.textContent).toBe(`Status: ${label}`)
  expect(container.firstChild).toHaveClass(`status--${status}`)
})
