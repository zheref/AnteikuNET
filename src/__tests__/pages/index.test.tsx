import * as React from "react"
import { act, fireEvent, render, screen } from "@testing-library/react"
import "@testing-library/jest-dom"
import servicesData from "../../data/services.json"
import IndexPage, { Head, services } from "../../pages/index"

beforeEach(() => {
  localStorage.clear()
  globalThis.fetch = jest.fn().mockResolvedValue({}) as unknown as typeof fetch
})

test("renders the AnteikuNET collection from the data file (AC-1, AC-6)", async () => {
  render(<IndexPage {...({} as any)} />)
  await act(async () => {})
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("AnteikuNET")
  expect(screen.getByRole("button", { name: "LAN" })).toHaveAttribute("aria-pressed", "true")
  expect(screen.getByRole("button", { name: "Web" })).toHaveAttribute("aria-pressed", "true")
  const banner = screen.getByRole("complementary", { name: /Sergio Daniel/ })
  const updated = screen.getByText("Updated just now")
  expect(updated.closest("header")).toHaveClass("masthead")
  expect(updated.parentElement?.previousElementSibling).toHaveClass("summary")
  expect(banner.compareDocumentPosition(screen.getByRole("searchbox"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  expect(screen.queryByRole("link", { name: "AnteikuNET" })).toBeNull()
  const web = services.filter(service => service.group === "Web")
  expect(screen.getAllByRole("listitem")).toHaveLength(web.length)
  for (const s of web) {
    const card = screen.getByRole("heading", { level: 3, name: s.name }).closest("li") as HTMLElement
    expect(card.querySelector(".card__port")?.textContent).toMatch(/^(Port \d+|No web port)$/)
    if (s.active) {
      expect(screen.getByRole("link", { name: s.name })).toHaveAttribute("href", s.address!.replace("{host}", servicesData.lanHost))
      expect(card.querySelector("code.card__address-text")).toHaveTextContent(servicesData.lanHost)
      expect(card.querySelector(".card__port svg")).toHaveAttribute("aria-hidden", "true")
    } else {
      expect(screen.queryByRole("link", { name: s.name })).toBeNull()
      expect(screen.getByRole("heading", { level: 3, name: s.name })).toBeInTheDocument()
    }
  }
})

test("sets the home page title and the token sheet", () => {
  render(<Head {...({} as any)} />)
  expect(document.querySelector("title")).toHaveTextContent("AnteikuNET")
  expect(document.querySelector("style#anteikunet-tokens")?.textContent).toContain("--glass-fill:")
  expect(document.querySelector('meta[name="color-scheme"]')).toHaveAttribute("content", "light dark")
  const themes = [...document.querySelectorAll('meta[name="theme-color"]')].map(m => m.getAttribute("content"))
  expect(themes).toEqual(["#22130c", "#f8f4ed", "#1d1613"])
})

test("Web and Native filter the intranet catalog by platform without changing service links", async () => {
  render(<IndexPage {...({} as any)} />)
  await act(async () => {})
  const names = () => screen.getAllByRole("heading", { level: 3 }).map(heading => heading.textContent)
  expect(screen.queryByRole("button", { name: "Intranet" })).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Native" }))
  expect(names()).toEqual(["GymKai (Expo Go)", "AnteikuTV"])
  expect(screen.queryByRole("link", { name: "AnteikuTV" })).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Web" }))
  expect(names()).toEqual(["Almighty", "GymKai", "Filo", "Kro Web", "Ztyle", "SwiftCheats"])
  expect(screen.getByRole("link", { name: "Almighty" })).toHaveAttribute("href", "https://192.168.1.81:4778/")
  expect(screen.queryByRole("button", { name: "All products" })).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "WAN" }))
  await act(async () => {})
  expect(screen.getAllByRole("link").map(link => link.getAttribute("href"))).toEqual([
    "https://gymk.ai/", "https://filo.instarti.us/", "https://kroapp.com/", "https://ztyle.zheref.io/", "https://swiftcheats.zheref.dev/",
  ])
  fireEvent.click(screen.getByRole("button", { name: "Native" }))
  expect(screen.queryByRole("link")).toBeNull()
  expect(screen.getByRole("button", { name: "WAN" })).toHaveAttribute("aria-pressed", "true")
  fireEvent.click(screen.getByRole("button", { name: "View LAN" }))
  await act(async () => {})
  expect(names()).toEqual(["GymKai (Expo Go)", "AnteikuTV"])
})

test("links the web app manifest, Apple touch icon and favicon", () => {
  render(<Head {...({} as any)} />)
  expect(document.querySelector('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest")
  const touch = document.querySelector('link[rel="apple-touch-icon"]')
  expect(touch).toHaveAttribute("href", "/apple-touch-icon-180x180.png")
  expect(document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute(
    "content",
    "black-translucent",
  )
  expect(touch).toHaveAttribute("sizes", "180x180")
  expect(touch).toHaveAttribute("type", "image/png")
  expect(document.querySelector('link[rel="icon"]')).toHaveAttribute("href", "/favicon.png")
})

test("remembers Spanish after a reload and can switch back to English", async () => {
  const first = render(<IndexPage {...({} as any)} />)
  await act(async () => {})
  fireEvent.click(screen.getByRole("button", { name: "Español" }))
  expect(document.documentElement.lang).toBe("es")
  expect(screen.getByText("Tu anfitrión")).toBeInTheDocument()
  expect(screen.getByText("Reservas de barbería")).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Instalar app" })).toBeInTheDocument()
  first.unmount()
  render(<IndexPage {...({} as any)} />)
  await act(async () => {})
  expect(screen.getByRole("searchbox", { name: "Buscar productos" })).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "English" }))
  expect(document.documentElement.lang).toBe("en")
  expect(screen.getByText("Welcome home.")).toBeInTheDocument()
})
