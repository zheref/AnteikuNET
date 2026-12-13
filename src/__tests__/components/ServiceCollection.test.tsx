import * as React from "react"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import ServiceCollection, { ServiceCollectionView } from "../../components/ServiceCollection"
import { groupServices, parseServices } from "../../lib/services"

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
  expect(within(plex).getByTitle("Port 32400")).toBeInTheDocument()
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
  const status = screen.getByText(/Last checked at/).closest(".check-status")
  expect(screen.getByRole("complementary").compareDocumentPosition(status!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  expect(status?.compareDocumentPosition(screen.getByRole("searchbox"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  expect(screen.getByText(/every 20 seconds/)).toBeInTheDocument()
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

test("a given hostname resolves {host} without waiting for the page (UZF-16)", async () => {
  render(<ServiceCollection services={services} hostname="192.168.1.20" fetchImpl={jest.fn(() => Promise.resolve())} />)
  await flush()
  expect(screen.getByRole("link", { name: "Plex" })).toHaveAttribute("href", "http://192.168.1.20:32400/web")
  expect(screen.getByRole("link", { name: "Jellyfin" })).toHaveAttribute("href", "http://192.168.1.20:8096/")
})

describe("ServiceCollectionView, from plain values", () => {
  const groups = groupServices(services)
  const hrefs = { plex: "http://h:32400/web", router: "http://192.168.1.1/", jellyfin: null }

  test("before any check every card reads Checking and the summary counts them", () => {
    render(<ServiceCollectionView groups={groups} hrefs={hrefs} statuses={{}} lastChecked={null} intervalMs={20_000} />)
    expect(screen.getByText("Checking 3 services")).toBeInTheDocument()
    expect(screen.getAllByText("Checking")).toHaveLength(3)
    expect(screen.getByText("Checking services…")).toBeInTheDocument()
  })

  test("up, down and checking render side by side, with the up count", () => {
    render(
      <ServiceCollectionView
        groups={groups}
        hrefs={hrefs}
        statuses={{ plex: "up", router: "down", jellyfin: "checking" }}
        lastChecked={new Date(0)}
        intervalMs={20_000}
      />,
    )
    expect(screen.getByText("1 of 3 services up")).toBeInTheDocument()
    const items = screen.getAllByRole("listitem")
    expect(items.map(li => li.getAttribute("data-status"))).toEqual(["up", "checking", "down"])
    expect(within(items[1]).queryByRole("link")).toBeNull()
  })

  test("every section is named by a real h2, the ungrouped one visually hidden (WCAG 1.3.1)", () => {
    render(<ServiceCollectionView groups={groups} hrefs={hrefs} statuses={{}} lastChecked={null} intervalMs={20_000} />)
    const headings = screen.getAllByRole("heading", { level: 2 })
    expect(headings.map(h => h.textContent)).toEqual(["Media", "Services"])
    expect(headings[1]).toHaveClass("visually-hidden")
    expect(new Set(headings.map(h => h.id)).size).toBe(2)
  })
})

test("an empty collection says how to add a service", async () => {
  render(<ServiceCollection services={[]} />)
  await flush()
  expect(screen.getByText(/No services are listed yet/)).toBeInTheDocument()
})

test("an inactive entry is listed but never linked and never status-checked", async () => {
  const withInactive = parseServices({
    services: [
      { name: "Plex", icon: "🎬", address: "http://{host}:32400/web", description: "Media server" },
      { name: "Kro", icon: "🌐", address: "http://{host}:3080/", description: "Not yet", active: false },
      { name: "Ztyle", icon: "👗", description: "Not yet either", active: false },
    ],
  })
  const fetchImpl = jest.fn(() => Promise.resolve())
  render(<ServiceCollection services={withInactive} fetchImpl={fetchImpl} />)
  expect(screen.getByText("Checking 1 service · 2 not served yet")).toBeInTheDocument()
  await flush()

  expect(fetchImpl).toHaveBeenCalledTimes(1)
  expect(fetchImpl).toHaveBeenCalledWith("http://localhost:32400/web", expect.anything())
  expect(screen.getAllByRole("link").map(a => a.textContent)).toEqual(["Plex"])
  expect(screen.getAllByRole("listitem")).toHaveLength(3)
  for (const name of ["Kro", "Ztyle"]) {
    const card = screen.getByRole("heading", { name }).closest("li") as HTMLElement
    expect(card).toHaveAttribute("data-status", "inactive")
    expect(within(card).getByText("Not served yet")).toBeInTheDocument()
  }
  expect(screen.getByText("1 of 1 service up · 2 not served yet")).toBeInTheDocument()
})

test("search finds an inactive product by its displayed address without linking or polling it", async () => {
  const fetchImpl = jest.fn(() => Promise.resolve())
  const catalog = parseServices({
    services: [
      { name: "Kro", icon: "🌐", address: "https://archive.local/", description: "Coming soon", active: false },
      { name: "Ztyle", icon: "👗", description: "Coming soon", active: false },
    ],
  })
  render(<ServiceCollection services={catalog} fetchImpl={fetchImpl} />)
  await flush()
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "ARCHIVE.local" } })
  expect(screen.getByText("archive.local")).toBeInTheDocument()
  expect(screen.getAllByRole("listitem")).toHaveLength(1)
  expect(screen.queryByRole("link")).not.toBeInTheDocument()
  expect(fetchImpl).not.toHaveBeenCalled()
})

test("a collection of inactive entries only checks nothing and says so", async () => {
  const fetchImpl = jest.fn(() => Promise.resolve())
  render(
    <ServiceCollection
      services={parseServices({ services: [{ name: "Kro", icon: "🌐", description: "Not yet", active: false }] })}
      fetchImpl={fetchImpl}
    />,
  )
  await flush()
  expect(fetchImpl).not.toHaveBeenCalled()
  expect(screen.getByText("1 not served yet")).toBeInTheDocument()
})

test("search, filters and layout change the view without changing the network count or polling", async () => {
  const fetchImpl = jest.fn(() => Promise.resolve())
  render(<ServiceCollection services={services} hostname="localhost" fetchImpl={fetchImpl} />)
  await flush()
  const search = screen.getByRole("searchbox", { name: "Search products" })
  const media = screen.getByRole("button", { name: "Media" })
  const list = screen.getByRole("button", { name: "List view" })
  expect(list).toHaveAttribute("aria-pressed", "true")
  const grid = screen.getAllByRole("listitem")[0].closest(".grid")
  expect(grid).not.toHaveClass("grid--tiles")
  fireEvent.click(media)
  expect(list).toHaveAttribute("aria-pressed", "true")
  expect(media).toHaveAttribute("aria-pressed", "true")
  expect(screen.getAllByRole("listitem")).toHaveLength(2)
  for (const term of [" plex ", "32400", "LOCALHOST:32", "Media server "]) {
    fireEvent.change(search, { target: { value: term } })
    expect(screen.getByRole("link", { name: "Plex" })).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Router" })).toBeNull()
  }
  fireEvent.change(search, { target: { value: "router" } })
  expect(screen.queryAllByRole("listitem")).toHaveLength(0)
  expect(screen.getByText("3 of 3 services up")).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Show all products" }))
  expect(search).toHaveFocus()
  expect(search).toHaveValue("")
  expect(screen.getAllByRole("listitem")).toHaveLength(3)
  expect(list).toHaveAttribute("aria-pressed", "true")
  fireEvent.click(screen.getByRole("button", { name: "Tile view" }))
  expect(list).toHaveAttribute("aria-pressed", "false")
  expect(grid).toHaveClass("grid--tiles")
  expect(screen.getAllByRole("listitem")).toHaveLength(3)
  fireEvent.click(list)
  expect(grid).not.toHaveClass("grid--tiles")
  expect(fetchImpl).toHaveBeenCalledTimes(3)
})

test("the welcome date advances at local midnight", () => {
  jest.useFakeTimers()
  try {
    jest.setSystemTime(new Date(2026, 11, 12, 23, 59, 50))
    render(<ServiceCollectionView groups={[]} hrefs={{}} statuses={{}} lastChecked={null} intervalMs={20_000} />)
    expect(screen.getByText("Saturday, December 12")).toBeInTheDocument()
    act(() => { jest.advanceTimersByTime(60_000) })
    expect(screen.getByText("Sunday, December 13")).toBeInTheDocument()
  } finally {
    jest.useRealTimers()
  }
})
