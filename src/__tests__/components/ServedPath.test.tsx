import * as React from "react"
import { act, fireEvent, render, screen } from "@testing-library/react"
import ServiceCard from "../../components/ServiceCard"
import ServiceCollection, { ServiceCollectionView } from "../../components/ServiceCollection"
import { fetchServedPaths } from "../../lib/paths"
import { groupServices, parseServices } from "../../lib/services"

const service = {
  id: "ztyle",
  name: "Ztyle",
  icon: "👕",
  address: "http://{host}:3110/",
  description: "Wardrobe planner",
  port: 3110,
  active: true,
  wan: "https://ztyle.zheref.io/",
}

describe("ServiceCard served path", () => {
  it("shows the served directory with a bilingual label and the full path as its title", () => {
    render(<ul><ServiceCard service={service} href="http://h:3110/" status="up" index={0} servedFrom="~/Code/Lan/ztyle" /></ul>)
    const path = screen.getByText("~/Code/Lan/ztyle")
    expect(path).toHaveClass("card__served-path")
    expect(screen.getByText("Served from")).toBeInTheDocument()
    expect(path.closest(".card__served")).toHaveAttribute("title", "Served from ~/Code/Lan/ztyle")
  })

  it("shows nothing when the path is unknown or the entry is inactive", () => {
    const { rerender, container } = render(<ul><ServiceCard service={service} href="http://h:3110/" status="up" index={0} /></ul>)
    expect(container.querySelector(".card__served")).toBeNull()
    rerender(<ul><ServiceCard service={{ ...service, active: false }} href={null} status="inactive" index={0} servedFrom="~/x" /></ul>)
    expect(container.querySelector(".card__served")).toBeNull()
  })

  it("keeps the card link intact", () => {
    render(<ul><ServiceCard service={service} href="http://h:3110/" status="up" index={0} servedFrom="~/Code/Lan/ztyle" /></ul>)
    expect(screen.getByRole("link", { name: "Ztyle" })).toHaveAttribute("href", "http://h:3110/")
  })
})

describe("ServiceCollectionView served paths", () => {
  const services = parseServices({ services: [service, { ...service, name: "Filo", address: "http://{host}:3070/", port: 3070 }] })
  const groups = groupServices(services)
  const view = (wan: boolean) => (
    <ServiceCollectionView
      groups={groups}
      wan={wan}
      hrefs={{ ztyle: "http://h:3110/", filo: "http://h:3070/" }}
      statuses={{}}
      lastChecked={null}
      servedPaths={{ ztyle: "~/Code/Lan/ztyle" }}
    />
  )

  it("shows each known served path in LAN mode and hides every path in WAN mode", () => {
    const { rerender, container } = render(view(false))
    expect(screen.getByText("~/Code/Lan/ztyle")).toBeInTheDocument()
    expect(container.querySelectorAll(".card__served")).toHaveLength(1)
    rerender(view(true))
    expect(container.querySelector(".card__served")).toBeNull()
  })
})

describe("fetchServedPaths", () => {
  const reply = (status: number, body: unknown) =>
    Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body } as Response)

  it("keeps only non-empty string paths", async () => {
    const fetchImpl = jest.fn(() => reply(200, { paths: { ztyle: "~/Code/Lan/ztyle", filo: 3, gymkai: "" } }))
    await expect(fetchServedPaths(fetchImpl)).resolves.toEqual({ ztyle: "~/Code/Lan/ztyle" })
    expect(fetchImpl).toHaveBeenCalledWith("/api/paths", expect.objectContaining({ cache: "no-store" }))
  })

  it("returns no paths for an older server or a network error", async () => {
    await expect(fetchServedPaths(jest.fn(() => reply(404, { error: "Not found." })))).resolves.toEqual({})
    await expect(fetchServedPaths(jest.fn(() => Promise.reject(new Error("offline"))))).resolves.toEqual({})
    await expect(fetchServedPaths(jest.fn(() => reply(200, { paths: [] })))).resolves.toEqual({})
    await expect(fetchServedPaths(null)).resolves.toEqual({})
  })
})

describe("ServiceCollection live served paths", () => {
  const services = parseServices({ services: [service] })

  it("reads /api/paths on load and shows the path on the card", async () => {
    const apiFetch = jest.fn(async (input: string) => {
      if (input === "/api/paths") {
        return { ok: true, status: 200, json: async () => ({ paths: { ztyle: "~/Code/GatsbyJS/ztyle/.worktrees/integration" } }) } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    })
    const fetchImpl = jest.fn(async () => ({ type: "opaque" }))
    await act(async () => {
      render(<ServiceCollection services={services} hostname="h" fetchImpl={fetchImpl} apiFetch={apiFetch} />)
    })
    expect(apiFetch).toHaveBeenCalledWith("/api/paths", expect.anything())
    expect(await screen.findByText("~/Code/GatsbyJS/ztyle/.worktrees/integration")).toBeInTheDocument()
  })
})
