import fs from "fs"
import path from "path"
import * as React from "react"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import "@testing-library/jest-dom"
import servicesData from "../../data/services.json"
import IndexPage from "../../pages/index"
import ServiceCard from "../../components/ServiceCard"
import ServiceCollection from "../../components/ServiceCollection"
import { LanguageProvider } from "../../components/Language"
import { parseServices } from "../../lib/services"

const fetchMock = () => globalThis.fetch as unknown as jest.Mock

beforeEach(() => {
  localStorage.clear()
  globalThis.fetch = jest.fn().mockResolvedValue({ status: 204 }) as unknown as typeof fetch
})

async function openNative() {
  render(<IndexPage {...({} as any)} />)
  await act(async () => {})
  fireEvent.click(screen.getByRole("button", { name: "Native" }))
  await act(async () => {})
}

const cardOf = (name: string) => screen.getByRole("heading", { level: 3, name }).closest("li") as HTMLElement

test("Expo Go cards open their exp:// launch URL while still showing the HTTP address", async () => {
  await openNative()
  expect(screen.getByRole("link", { name: "Ztyle (Expo Go)" })).toHaveAttribute("href", `exp://${servicesData.lanHost}:8083`)
  expect(screen.getByRole("link", { name: "GymKai (Expo Go)" })).toHaveAttribute("href", `exp://${servicesData.lanHost}:8082`)
  expect(cardOf("Ztyle (Expo Go)").querySelector("code.card__address-text")).toHaveTextContent(`${servicesData.lanHost}:8083`)
})

test("reachability still probes the HTTP address of Expo Go cards, never exp://", async () => {
  const services = parseServices(servicesData)
  render(<ServiceCollection services={services} hostname="10.0.0.7" />)
  await act(async () => {})
  fireEvent.click(screen.getByRole("button", { name: "Native" }))
  const urls = fetchMock().mock.calls.map(call => String(call[0]))
  expect(urls.some(u => u.startsWith("exp:"))).toBe(false)
  expect(urls).toContain("http://10.0.0.7:8083/")
  expect(urls).toContain("http://10.0.0.7:8082/")
  expect(screen.getByRole("link", { name: "Ztyle (Expo Go)" })).toHaveAttribute("href", "exp://10.0.0.7:8083")
})

test("on a secure page the Expo Go probes go through the same-origin reachability API", async () => {
  const original = window.location
  Object.defineProperty(window, "location", { configurable: true, value: { ...original, protocol: "https:", hostname: "192.168.1.81" } })
  try {
    render(<IndexPage {...({} as any)} />)
    await act(async () => {})
    const urls = fetchMock().mock.calls.map(call => String(call[0]))
    expect(urls).toContain("/api/reachability/ztyle-expo-go")
    expect(urls).toContain("/api/reachability/gymkai-expo-go")
  } finally {
    Object.defineProperty(window, "location", { configurable: true, value: original })
  }
})

test("the QR button appears only on exp:// cards", async () => {
  await openNative()
  expect(screen.getByRole("button", { name: "Show QR code for Ztyle (Expo Go)" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Show QR code for GymKai (Expo Go)" })).toBeInTheDocument()
  expect(within(cardOf("AnteikuTV")).queryByRole("button", { name: /QR/ })).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Web" }))
  expect(screen.queryByRole("button", { name: /QR code/ })).toBeNull()
})

test("a card with an http launch link gets no QR button", () => {
  const [service] = parseServices({
    services: [{ name: "Docs", icon: "📄", address: "http://{host}:3000/", description: "Docs", launch: "http://{host}:3001/" }],
  })
  render(<ul><ServiceCard service={service} href="http://h:3000/" launchHref="http://h:3001/" status="up" index={0} /></ul>)
  expect(screen.getByRole("link", { name: "Docs" })).toHaveAttribute("href", "http://h:3001/")
  expect(screen.queryByRole("button", { name: /QR/ })).toBeNull()
})

test("clicking QR opens a dialog with a live SVG code and the resolved exp:// URL, without navigating", async () => {
  await openNative()
  const button = screen.getByRole("button", { name: "Show QR code for Ztyle (Expo Go)" })
  expect(screen.queryByRole("dialog")).toBeNull()
  fireEvent.click(button)
  const dialog = screen.getByRole("dialog", { name: "Ztyle (Expo Go)" })
  expect(dialog).toHaveTextContent("Scan with your iPhone Camera to open in Expo Go")
  const svg = within(dialog).getByRole("img", { name: "QR code for Ztyle (Expo Go)" })
  expect(svg.tagName.toLowerCase()).toBe("svg")
  expect(svg.querySelector("path")?.getAttribute("d")).toMatch(/^M\d/)
  expect(within(dialog).getByText(`exp://${servicesData.lanHost}:8083`).tagName.toLowerCase()).toBe("code")
  fireEvent.click(within(dialog).getByRole("button", { name: "Close" }))
  expect(screen.queryByRole("dialog")).toBeNull()
})

test("the QR dialog closes on Escape and encodes the host the collection resolved", async () => {
  render(<ServiceCollection services={parseServices(servicesData)} hostname="10.0.0.7" />)
  await act(async () => {})
  fireEvent.click(screen.getByRole("button", { name: "Native" }))
  fireEvent.click(screen.getByRole("button", { name: "Show QR code for GymKai (Expo Go)" }))
  const dialog = screen.getByRole("dialog", { name: "GymKai (Expo Go)" })
  expect(within(dialog).getByText("exp://10.0.0.7:8082")).toBeInTheDocument()
  fireEvent(dialog, new Event("cancel", { cancelable: true }))
  expect(screen.queryByRole("dialog")).toBeNull()
})

test("the QR dialog is bilingual", async () => {
  localStorage.setItem("anteiku.language", "es")
  render(
    <LanguageProvider>
      <IndexPage {...({} as any)} />
    </LanguageProvider>,
  )
  await act(async () => {})
  fireEvent.click(screen.getByRole("button", { name: "Nativa" }))
  const button = await screen.findByRole("button", { name: "Mostrar código QR de Ztyle (Expo Go)" })
  expect(button).toHaveTextContent("Código QR")
  fireEvent.click(button)
  const dialog = screen.getByRole("dialog", { name: "Ztyle (Expo Go)" })
  expect(dialog).toHaveTextContent("Escanea con la cámara de tu iPhone para abrir en Expo Go")
  expect(within(dialog).getByRole("button", { name: "Cerrar" })).toBeInTheDocument()
})

test("the QR dialog and its Close button accept taps despite the card QR strip ignoring the pointer", async () => {
  const css = fs.readFileSync(path.join(__dirname, "../../styles/global.css"), "utf8")
  const rule = (selector: string) => {
    const start = css.indexOf(`\n${selector} {`)
    expect(start).toBeGreaterThan(-1)
    return css.slice(start, css.indexOf("}", start))
  }
  // The dialog is rendered inside .card__qr (pointer-events: none), so it must opt back in.
  expect(rule(".card__qr")).toContain("pointer-events: none")
  expect(rule(".qr__dialog")).toContain("pointer-events: auto")
  expect(rule(".qr__dialog")).toContain("overflow-y: auto")
  expect(rule(".qr__dialog")).toContain("100dvh")
  expect(rule(".qr__dialog::backdrop")).toContain("cursor: pointer")
  const close = rule(".qr__close")
  expect(close).toContain("min-height: 48px")
  expect(close).toContain("min-width: 48px")
  expect(close).toContain("width: 100%")
  expect(close).toContain("touch-action: manipulation")
})

test("the QR dialog's Close button is a full-width button labelled Close", async () => {
  await openNative()
  fireEvent.click(screen.getByRole("button", { name: "Show QR code for GymKai (Expo Go)" }))
  const dialog = screen.getByRole("dialog", { name: "GymKai (Expo Go)" })
  const close = within(dialog).getByRole("button", { name: "Close" })
  expect(close).toHaveClass("qr__close")
  // The dialog is nested in the card's QR strip, whose pointer-events: none it must override (see the CSS test).
  expect(dialog.closest(".card__qr")).not.toBeNull()
  fireEvent.click(close)
  expect(screen.queryByRole("dialog")).toBeNull()
})
