/**
 * @jest-environment jsdom
 * @jest-environment-options {"url":"https://studio.local:8443/"}
 */
import * as React from "react"
import { act, render, screen } from "@testing-library/react"
import ServiceCollection from "../../components/ServiceCollection"
import { services } from "../../pages/index"

test("the HTTPS dashboard checks HTTP apps without mixed content or polling itself", async () => {
  const fetchImpl = jest.fn(async (url: string) => ({ status: url.startsWith("/api/reachability/") ? 204 : 200 }))
  render(<ServiceCollection services={services} fetchImpl={fetchImpl} />)
  await act(async () => {})
  const checked = fetchImpl.mock.calls.map(([url]) => url)
  expect(checked).not.toContain("https://studio.local:8443/")
  expect(checked).toContain("https://192.168.1.81:4778/")
  expect(checked).toContain("/api/reachability/filo")
  expect(checked).not.toContain("/api/reachability/anteikutv")
  expect(checked.some(url => url.startsWith("http:"))).toBe(false)
  expect(screen.getByRole("link", { name: "Filo" })).toHaveAttribute("href", "http://studio.local:3070/")
  expect(screen.queryByRole("link", { name: "AnteikuNET" })).toBeNull()
  expect(screen.queryByTitle("Port 8443")).toBeNull()
})
