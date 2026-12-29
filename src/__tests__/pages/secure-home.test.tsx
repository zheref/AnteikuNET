/**
 * @jest-environment jsdom
 * @jest-environment-options {"url":"https://studio.local:9443/"}
 */
import * as React from "react"
import { act, render, screen } from "@testing-library/react"
import ServiceCollection from "../../components/ServiceCollection"
import KazokuBanner from "../../components/KazokuBanner"
import { services } from "../../pages/index"

test("the HTTPS dashboard checks HTTP apps without mixed content or polling itself", async () => {
  const fetchImpl = jest.fn(async (url: string) => ({ status: url.startsWith("/api/reachability/") ? 204 : 200 }))
  render(<ServiceCollection services={services} fetchImpl={fetchImpl} />)
  await act(async () => {})
  const checked = fetchImpl.mock.calls.map(([url]) => url)
  expect(checked).not.toContain("https://studio.local:9443/")
  expect(checked).toContain("https://192.168.1.81:4778/")
  expect(checked).toContain("https://192.168.1.84:8443/up")
  expect(checked).toContain("/api/reachability/filo")
  expect(checked).not.toContain("/api/reachability/anteikutv")
  expect(checked.some(url => url.startsWith("http:"))).toBe(false)
  expect(screen.getByRole("link", { name: "Filo" })).toHaveAttribute("href", "http://studio.local:3070/")
  expect(screen.queryByRole("link", { name: "AnteikuNET" })).toBeNull()
  expect(screen.queryByTitle("Port 9443")).toBeNull()
})

test("the banner reads only aggregate counts without sending a session cookie", async () => {
  const original = globalThis.fetch
  const request = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ notices: 2, tasks: 1, events: 0 }) })
  globalThis.fetch = request
  try {
    render(<KazokuBanner />)
    const loading = screen.getByRole("link").querySelector(".kazoku-badges")
    expect(loading).toHaveAttribute("aria-hidden", "true")
    expect(loading?.textContent).toBe("")
    await screen.findByText("notices")
    expect(screen.getByRole("link")).toHaveAccessibleName(/2 notices 1 task 0 events/)
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith("/api/kazoku/counts", expect.objectContaining({
      cache: "no-store", credentials: "omit",
    }))
  } finally { globalThis.fetch = original }
})
