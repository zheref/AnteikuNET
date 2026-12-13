import * as React from "react"
import { act, fireEvent, render, screen } from "@testing-library/react"
import "@testing-library/jest-dom"
import servicesData from "../../data/services.json"
import IndexPage, { Head, services } from "../../pages/index"

beforeEach(() => {
  globalThis.fetch = jest.fn().mockResolvedValue({}) as unknown as typeof fetch
})

test("renders the AnteikuNET collection from the data file (AC-1, AC-6)", async () => {
  render(<IndexPage {...({} as any)} />)
  await act(async () => {})
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("AnteikuNET")
  expect(screen.getAllByRole("listitem")).toHaveLength(servicesData.services.length)
  for (const s of services) {
    const card = screen.getByRole("heading", { level: 3, name: s.name }).closest("li") as HTMLElement
    expect(card.querySelector(".card__port")?.textContent).toMatch(/^(Port \d+|No web port)$/)
    if (s.active) {
      expect(screen.getByRole("link", { name: s.name })).toBeInTheDocument()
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
  expect(themes).toEqual(["#f8f4ed", "#1d1613"])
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
  expect(names()).toEqual(["AnteikuNET", "Almighty", "GymKai", "Filo", "Kro Web", "Ztyle", "SwiftCheats"])
  expect(screen.getByRole("link", { name: "Almighty" })).toHaveAttribute("href", "https://192.168.1.81:4778/")
  fireEvent.click(screen.getByRole("button", { name: "All products" }))
  expect(names()).toHaveLength(services.length)
})

test("links the web app manifest, Apple touch icon and favicon", () => {
  render(<Head {...({} as any)} />)
  expect(document.querySelector('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest")
  expect(document.querySelector('link[rel="apple-touch-icon"]')).toHaveAttribute("href", "/apple-touch-icon.png")
  expect(document.querySelector('link[rel="icon"]')).toHaveAttribute("href", "/favicon.png")
})
