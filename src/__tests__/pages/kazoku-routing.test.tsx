import * as React from "react"
import { render, screen } from "@testing-library/react"
import KazokuBanner from "../../components/KazokuBanner"
import { localKazokuPreview } from "../../lib/kazokuPreview"

test.each([
  ["development", undefined, "https://192.168.1.81/kazoku/"],
  ["development", "0", "https://192.168.1.81/kazoku/"],
  ["production", "1", "/kazoku/"],
] as const)("the %s banner uses the installed dashboard with demo flag %s", (mode, flag, href) => {
  const old = process.env
  const fetch = globalThis.fetch
  try {
    process.env = { ...old, NODE_ENV: mode }
    if (flag === undefined) delete process.env.GATSBY_KAZOKU_DEMO
    else process.env.GATSBY_KAZOKU_DEMO = flag
    globalThis.fetch = jest.fn()
    expect(localKazokuPreview()).toBe(false)
    render(<KazokuBanner />)
    expect(screen.getByRole("link", { name: /Kazoku/ })).toHaveAttribute("href", href)
    expect(screen.queryByText(/Demo/)).toBeNull()
    expect(globalThis.fetch).not.toHaveBeenCalled()
  } finally {
    process.env = old
    globalThis.fetch = fetch
  }
})
