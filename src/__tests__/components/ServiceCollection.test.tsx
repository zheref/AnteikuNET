import * as React from "react"
import { act, render, screen, within } from "@testing-library/react"
import ServiceCollection from "../../components/ServiceCollection"
import { parseServices } from "../../lib/services"

const services = parseServices({
  services: [
    { name: "Plex", icon: "🎬", address: "http://{host}:32400/web", description: "Media server", group: "Media" },
    { name: "Router", icon: "/icons/router.svg", address: "http://192.168.1.1/", description: "Gateway admin" },
    { name: "Jellyfin", icon: "🍿", address: "http://{host}:8096/", description: "Another media server", group: "Media" },
  ],
})

const flush = () => act(async () => {})

test("each service is a card with name, icon, address, description and a link that opens it (AC-1)", async () => {
  const fetchImpl = jest.fn(() => Promise.resolve())
  render(<ServiceCollection services={services} fetchImpl={fetchImpl} />)
  await flush()

  const items = screen.getAllByRole("listitem")
  expect(items).toHaveLength(3)

  const plex = items[0]
  expect(within(plex).getByRole("heading", { level: 3 })).toHaveTextContent("Plex")
  expect(within(plex).getByRole("link", { name: "Plex" })).toHaveAttribute("href", "http://localhost:32400/web")
  expect(within(plex).getByText("localhost:32400/web")).toBeInTheDocument()
  expect(within(plex).getByText("Media server")).toBeInTheDocument()
  expect(within(plex).getByText("🎬")).toHaveAttribute("aria-hidden", "true")

  const router = screen.getByRole("link", { name: "Router" }).closest("li") as HTMLElement
  expect(within(router).getByRole("link", { name: "Router" })).toHaveAttribute("href", "http://192.168.1.1/")
  expect(router.querySelector("img")).toHaveAttribute("src", "/icons/router.svg")
})

test("groups render as labelled sections, in data order", async () => {
  render(<ServiceCollection services={services} fetchImpl={jest.fn(() => Promise.resolve())} />)
  await flush()
  const media = screen.getByRole("region", { name: "Media" })
  expect(within(media).getAllByRole("listitem").map(li => within(li).getByRole("heading").textContent)).toEqual([
    "Plex",
    "Jellyfin",
  ])
  expect(screen.getByRole("region", { name: "Services" })).toBeInTheDocument()
})

test("shows up and down per card and a live summary (AC-2)", async () => {
  const fetchImpl = jest.fn((url: string) => (url.includes("8096") ? Promise.reject(new Error()) : Promise.resolve()))
  render(<ServiceCollection services={services} fetchImpl={fetchImpl} />)
  expect(screen.getByText("Checking 3 services")).toBeInTheDocument()
  await flush()

  const card = (name: string) => screen.getByRole("link", { name }).closest("li") as HTMLElement
  expect(within(card("Plex")).getByText("Up")).toBeInTheDocument()
  expect(within(card("Router")).getByText("Up")).toBeInTheDocument()
  expect(within(card("Jellyfin")).getByText("Down")).toBeInTheDocument()
  expect(card("Jellyfin")).toHaveAttribute("data-status", "down")

  const summary = screen.getByText("2 of 3 services up")
  expect(summary).toHaveAttribute("aria-live", "polite")
  expect(screen.getByText(/Last checked at/)).toBeInTheDocument()
  expect(screen.getByText(/every 30 seconds/)).toBeInTheDocument()
})

test("a status change shows on the next check without a reload (AC-3)", async () => {
  jest.useFakeTimers()
  let jellyfinUp = false
  const fetchImpl = jest.fn((url: string) =>
    url.includes("8096") && !jellyfinUp ? Promise.reject(new Error()) : Promise.resolve(),
  )
  render(<ServiceCollection services={services} fetchImpl={fetchImpl} intervalMs={30_000} />)
  await flush()
  expect(screen.getByText("2 of 3 services up")).toBeInTheDocument()

  jellyfinUp = true
  await act(async () => {
    jest.advanceTimersByTime(30_000)
  })
  expect(screen.getByText("3 of 3 services up")).toBeInTheDocument()
  const jellyfin = screen.getByRole("link", { name: "Jellyfin" }).closest("li") as HTMLElement
  expect(within(jellyfin).getByText("Up")).toBeInTheDocument()
  jest.useRealTimers()
})

test("an empty collection says how to add a service", () => {
  render(<ServiceCollection services={[]} />)
  expect(screen.getByText(/No services are listed yet/)).toBeInTheDocument()
})
