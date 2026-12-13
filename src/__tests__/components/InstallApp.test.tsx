import * as React from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import InstallApp from "../../components/InstallApp"
import { installSteps, listenForInstall } from "../../lib/install"

const media = new EventTarget() as MediaQueryList
const originalMatch = window.matchMedia
let dispose: () => void
beforeEach(() => {
  Object.defineProperty(media, "matches", { value: false, configurable: true })
  window.matchMedia = () => media
  dispose = listenForInstall()
})
afterEach(() => {
  cleanup()
  dispose()
  window.matchMedia = originalMatch
})

function offer(outcome: "accepted" | "dismissed" | "error") {
  const prompt = jest.fn(async () => { if (outcome === "error") throw new Error("Expired") })
  const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
    prompt, userChoice: Promise.resolve({ outcome }),
  })
  act(() => { window.dispatchEvent(event) })
  expect(event.defaultPrevented).toBe(true)
  return prompt
}

const button = () => screen.getByRole("button", { name: "Install app" })

test("Safari instructions address certificate warnings before adding the Home Screen icon", () => {
  const steps = installSteps("iPhone Safari", 1)
  expect(steps[0]).toContain("certificate warning")
  expect(steps[2]).toContain("coffee cup")
  expect(installSteps("Macintosh Safari", 5, "es")[0]).toContain("certificado")
})

test("captures a prompt before mount, opens it once on click and hides after acceptance", async () => {
  const prompt = offer("accepted")
  render(<InstallApp />)
  expect(prompt).not.toHaveBeenCalled()
  await act(async () => { fireEvent.click(button()) })
  expect(prompt).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole("button")).toBeNull()
})

test("dismissal consumes the prompt and leaves manual help available", async () => {
  render(<InstallApp />)
  const prompt = offer("dismissed")
  await act(async () => { fireEvent.click(button()) })
  expect(screen.queryByRole("dialog")).toBeNull()
  fireEvent.click(button())
  expect(screen.getByRole("dialog", { name: "Install AnteikuNET" })).toBeInTheDocument()
  expect(prompt).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByText("Got it"))
  expect(button()).toHaveFocus()
})

test("an expired prompt falls back to instructions and a new offer can be used there", async () => {
  render(<InstallApp />)
  offer("error")
  await act(async () => { fireEvent.click(button()) })
  expect(screen.getByRole("dialog")).toBeInTheDocument()
  const retry = offer("accepted")
  await act(async () => { fireEvent.click(screen.getByText("Install app", { selector: "dialog button" })) })
  expect(retry).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole("dialog")).toBeNull()
})

test("hides the action when installed from browser chrome or running standalone", () => {
  render(<InstallApp />)
  fireEvent.click(button())
  fireEvent.click(screen.getByRole("button", { name: "Close" }))
  expect(button()).toHaveFocus()
  act(() => { window.dispatchEvent(new Event("appinstalled")) })
  expect(screen.queryByRole("button")).toBeNull()
  cleanup()
  dispose()
  Object.defineProperty(media, "matches", { value: true })
  dispose = listenForInstall()
  render(<InstallApp />)
  expect(screen.queryByRole("button")).toBeNull()
})

test("switches to standalone when the display mode changes", () => {
  render(<InstallApp />)
  Object.defineProperty(media, "matches", { value: true })
  act(() => { media.dispatchEvent(new Event("change")) })
  expect(screen.queryByRole("button")).toBeNull()
})

test.each([
  ["iPhone Safari", 0, "Add to Home Screen"],
  ["Macintosh Safari", 5, "Open as Web App"],
  ["Macintosh Safari", 0, "Add to Dock"],
  ["Android Chrome/140", 1, "Add to Home screen"],
  ["Windows Edg/140", 0, "Install this site as an app"],
  ["Macintosh Chrome/140", 0, "address bar"],
])("shows instructions for %s with %i touch points", (ua, points, expected) => {
  expect(installSteps(ua, points).join(" ")).toContain(expected)
})
