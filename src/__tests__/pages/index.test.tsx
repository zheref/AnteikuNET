import * as React from "react"
import { act, render, screen } from "@testing-library/react"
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
  expect(themes).toEqual(["#ecf0f7", "#0b0d14"])
})
