import * as React from "react"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { LanguageProvider } from "../../components/Language"
import Masthead from "../../components/Masthead"
import SiteHead from "../../components/SiteHead"
import { schemeKey } from "../../theme/scheme"

const originalMatch = window.matchMedia
const originalObserver = window.ResizeObserver

afterEach(() => {
  localStorage.clear()
  delete document.documentElement.dataset.scheme
  window.matchMedia = originalMatch
  window.ResizeObserver = originalObserver
  jest.restoreAllMocks()
})

test("the update time follows language changes and ages outside the live summary", () => {
  jest.useFakeTimers()
  try {
    const checked = new Date(Date.now() - 59_000)
    render(<LanguageProvider><Masthead summary="2 of 2 services up" lastChecked={checked} /></LanguageProvider>)
    const time = screen.getByText("Updated 59 seconds ago")
    expect(time).toHaveAttribute("datetime", checked.toISOString())
    expect(time.closest("[aria-live]")).toBeNull()
    act(() => { jest.advanceTimersByTime(1000) })
    expect(time).toHaveTextContent("Updated 1 minute ago")
    fireEvent.click(screen.getByRole("button", { name: "Español" }))
    expect(time).toHaveTextContent("Actualizado hace 1 minuto")
  } finally {
    jest.useRealTimers()
  }
})

test("follows the system until a manual choice, then keeps it through reloads", () => {
  const media = new EventTarget() as MediaQueryList
  window.matchMedia = () => media
  const setSystem = (dark: boolean) => {
    Object.defineProperty(media, "matches", { value: dark, configurable: true })
    act(() => { media.dispatchEvent(new Event("change")) })
  }
  const first = render(<Masthead />)
  expect(screen.getByRole("button", { name: "Switch to dark mode" })).toBeInTheDocument()
  setSystem(true)
  fireEvent.click(screen.getByRole("button", { name: "Switch to light mode" }))
  expect(document.documentElement.dataset.scheme).toBe("light")
  expect(localStorage.getItem(schemeKey)).toBe("light")
  first.unmount()
  delete document.documentElement.dataset.scheme
  render(<LanguageProvider><Masthead /></LanguageProvider>)
  expect(document.documentElement.dataset.scheme).toBe("light")
  fireEvent.click(screen.getByRole("button", { name: "Español" }))
  fireEvent.click(screen.getByRole("button", { name: "Cambiar a modo oscuro" }))
  setSystem(false)
  expect(document.documentElement.dataset.scheme).toBe("dark")
  expect(screen.getByRole("button", { name: "Cambiar a modo claro" })).toBeInTheDocument()
})

test("a blocked storage write still switches the current page", () => {
  jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked") })
  render(<Masthead />)
  fireEvent.click(screen.getByRole("button", { name: "Switch to dark mode" }))
  expect(document.documentElement.dataset.scheme).toBe("dark")
})

test("another tab and restored history both pick up the last saved palette", () => {
  render(<Masthead />)
  localStorage.setItem(schemeKey, "dark")
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key: schemeKey, newValue: "dark" })) })
  expect(document.documentElement.dataset.scheme).toBe("dark")
  localStorage.setItem(schemeKey, "light")
  act(() => { window.dispatchEvent(new Event("pageshow")) })
  expect(document.documentElement.dataset.scheme).toBe("light")
})

test("the browser theme colour survives a fresh Gatsby head render", () => {
  const head = render(<SiteHead title="AnteikuNET" />)
  render(<Masthead />)
  const colors = () => Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'), tag => tag.content)
  fireEvent.click(screen.getByRole("button", { name: "Switch to dark mode" }))
  expect(colors()).toEqual(["#22130c", "#1d1613", "#1d1613"])
  head.unmount()
  render(<SiteHead title="AnteikuNET" />)
  expect(colors()).toEqual(["#22130c", "#1d1613", "#1d1613"])
  fireEvent.click(screen.getByRole("button", { name: "Switch to light mode" }))
  expect(colors()).toEqual(["#22130c", "#f8f4ed", "#f8f4ed"])
})

test("folds only when the logo and actions no longer fit and returns focus on Escape", () => {
  let width = 800
  let measure: () => void
  window.ResizeObserver = class {
    constructor(callback: () => void) { measure = callback }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const sizes: Record<string, number> = { masthead__bar: width, brand: 170, masthead__actions: 500 }
    return { width: sizes[this.className] ?? 0 } as DOMRect
  })
  render(<Masthead />)
  expect(screen.queryByRole("button", { name: "More options" })).toBeNull()
  width = 600
  act(() => measure())
  const more = screen.getByRole("button", { name: "More options" })
  expect(more).toHaveAttribute("aria-expanded", "false")
  expect(screen.queryByRole("navigation")).toBeNull()
  fireEvent.click(more)
  expect(more).toHaveAttribute("aria-expanded", "true")
  expect(screen.getByRole("navigation")).toHaveTextContent("Mac Studio")
  const language = screen.getByRole("button", { name: "English" })
  language.focus()
  fireEvent.keyDown(language, { key: "Escape" })
  expect(more).toHaveFocus()
  expect(more).toHaveAttribute("aria-expanded", "false")
  width = 800
  act(() => measure())
  expect(screen.getByRole("navigation")).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "More options" })).toBeNull()
})
