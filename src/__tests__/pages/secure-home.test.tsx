/**
 * @jest-environment jsdom
 * @jest-environment-options {"url":"https://studio.local:8443/"}
 */
import * as React from "react"
import { act, render, screen } from "@testing-library/react"
import ServiceCollection from "../../components/ServiceCollection"
import { services } from "../../pages/index"

test("the installed dashboard stays on HTTPS and checks HTTP apps without mixed content", async () => {
  const fetchImpl = jest.fn(async (url: string) => ({ status: url.startsWith("/api/reachability/") ? 204 : 200 }))
  render(<ServiceCollection services={services} fetchImpl={fetchImpl} />)
  await act(async () => {})
  const checked = fetchImpl.mock.calls.map(([url]) => url)
  expect(checked).toContain("https://studio.local:8443/")
  expect(checked).toContain("/api/reachability/filo")
  expect(checked).not.toContain("/api/reachability/anteikutv")
  expect(checked.some(url => url.startsWith("http:"))).toBe(false)
  expect(screen.getByRole("link", { name: "Filo" })).toHaveAttribute("href", "http://studio.local:3070/")
  expect(screen.getByRole("link", { name: "AnteikuNET" })).toHaveAttribute("href", "https://studio.local:8443/")
  expect(screen.getByText("Port 8443")).toBeInTheDocument()
})
