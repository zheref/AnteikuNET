import * as React from "react"
import { act, fireEvent, render, screen } from "@testing-library/react"
import Kazoku from "../../pages/kazoku"

const owner = { user: "Luz", ownerSource: "owner", members: ["Luz"], items: [], today: "2031-01-01", zone: "America/Bogota", csrf: "session-token" }
const list = {
  revision: "38824b2f-2056-4055-8420-96d789585595", missing: 0, sharing: true, synced: true, authorized: true,
  calendars: [{ id: 0, label: "Cloud · Home", selected: true }, { id: 1, label: "Studio · Music", selected: false }],
}
const mock = jest.fn()
function reply(body: object, status = 200) {
  mock.mockResolvedValueOnce({ ok: status === 200, status, json: async () => body })
}
function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }))
}
function sent(body: object) {
  expect(mock).toHaveBeenLastCalledWith("/api/kazoku/calendars", expect.objectContaining({
    method: "POST", credentials: "same-origin", cache: "no-store",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": owner.csrf },
    body: JSON.stringify(body),
  }))
}
const { showModal, close } = HTMLDialogElement.prototype
beforeEach(() => {
  localStorage.clear()
  globalThis.fetch = mock.mockReset()
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event("close")) }
})
afterEach(() => { Object.assign(HTMLDialogElement.prototype, { showModal, close }) })

async function open(body = list) {
  reply(owner)
  render(<Kazoku />)
  await screen.findByRole("button", { name: "Choose calendars" })
  reply(body)
  await act(async () => click("Choose calendars"))
}

test.each(["owner", "services"])("%s session lists calendars only on demand and can cancel in Spanish", async ownerSource => {
  reply({ ...owner, ownerSource })
  render(<Kazoku />)
  await screen.findByRole("button", { name: "Choose calendars" })
  click("Español")
  expect(mock).toHaveBeenCalledTimes(1)
  reply(list)
  click("Elegir calendarios")
  expect(await screen.findByLabelText("Cloud · Home")).toBeChecked()
  sent({ action: "list" })
  expect(screen.getByRole("dialog", { name: "Elegir calendarios" })).toBeVisible()
  expect(screen.getByText(/90 días.*eventos privados/)).toBeVisible()
  fireEvent.click(screen.getByText("Configurar el Mac Studio"))
  expect(screen.getByRole("link", { name: /solo en este Mac Studio/ })).toHaveAttribute("href", "anteikunet-kazoku://choose-calendars")
  fireEvent.click(screen.getByLabelText("Studio · Music"))
  click("Cancelar")
  expect(screen.queryByText("Cloud · Home")).toBeNull()
  expect(mock).toHaveBeenCalledTimes(2)
  expect(JSON.stringify(localStorage)).not.toContain("Cloud")
})

test("share sends only selected IDs and revision, then refreshes the board and clears labels", async () => {
  await open()
  expect(screen.getByText(/90 days.*private events/)).toBeVisible()
  expect(screen.getByLabelText("Studio · Music")).not.toBeChecked()
  fireEvent.click(screen.getByLabelText("Studio · Music"))
  reply(list)
  reply(owner)
  click("Share selected · 2")
  sent({ action: "share", revision: list.revision, ids: [0, 1] })
  expect(await screen.findByText("Calendars shared and synced.")).toBeVisible()
  expect(mock).toHaveBeenLastCalledWith("/api/kazoku", expect.objectContaining({ method: "GET" }))
  expect(screen.queryByText("Cloud · Home")).toBeNull()
})

test("the sharing confirmation follows language changes without another request", async () => {
  await open()
  reply(list)
  reply(owner)
  click("Share selected · 1")
  const status = await screen.findByText("Calendars shared and synced.")
  click("Español")
  expect(status).toHaveTextContent("Calendarios compartidos y sincronizados.")
  click("English")
  expect(status).toHaveTextContent("Calendars shared and synced.")
  expect(mock).toHaveBeenCalledTimes(4)
})

test("an empty draft never stops a saved paused selection without explicit confirmation", async () => {
  await open({ ...list, synced: false, sharing: false })
  expect(screen.getByText("Sharing paused")).toBeVisible()
  fireEvent.click(screen.getByLabelText("Cloud · Home"))
  expect(screen.getByRole("button", { name: "Share selected · 0" })).toBeDisabled()
  click("Stop sharing")
  click("Back")
  click("Stop sharing")
  expect(mock).toHaveBeenCalledTimes(2)
  reply({ ...list, sharing: false, synced: false })
  reply(owner)
  click("Confirm stop")
  sent({ action: "stop", revision: list.revision })
  expect(await screen.findByText("Calendar sharing stopped.")).toBeVisible()
  expect(mock).toHaveBeenLastCalledWith("/api/kazoku", expect.objectContaining({ method: "GET" }))
})

test.each(["en", "es"])("a failed stop can retry cleanup after reload even with no saved calendars in %s", async lang => {
  const es = lang === "es"
  const stop = es ? "Dejar de compartir" : "Stop sharing"
  const confirm = es ? "Confirmar y dejar de compartir" : "Confirm stop"
  const pending = { ...list, revision: "65bc41b0-0233-4c1e-aac8-b31dcb546fff",
    sharing: false, synced: false, calendars: [], cleanupPending: true }
  const cleared = { ...pending, cleanupPending: false }
  localStorage.setItem("anteiku.language", lang)
  reply(owner)
  render(<Kazoku />)
  const choose = await screen.findByRole("button", { name: es ? "Elegir calendarios" : "Choose calendars" })
  reply(list)
  fireEvent.click(choose)
  fireEvent.click(await screen.findByRole("button", { name: stop }))
  reply({ error: "failed" }, 503)
  await act(async () => click(confirm))
  expect(await screen.findByRole("alert")).toHaveTextContent(es ? /Recarga.*seguir visibles/ : /Reload.*still be visible/)
  expect(screen.queryByText("Cloud · Home")).toBeNull()
  reply(pending)
  await act(async () => click(es ? "Recargar calendarios" : "Reload calendars"))
  expect(screen.getByRole("alert")).toHaveTextContent(es ? /seguir visibles.*Dejar de compartir/ : /still be visible.*Stop sharing/)
  click(stop)
  reply(cleared)
  reply(owner)
  click(confirm)
  sent({ action: "stop", revision: pending.revision })
  expect(await screen.findByText(es ? "Dejaste de compartir calendarios." : "Calendar sharing stopped.")).toBeVisible()
  reply(cleared)
  await act(async () => { fireEvent.click(choose) })
  expect(screen.queryByRole("alert")).toBeNull()
  expect(screen.queryByRole("button", { name: stop })).toBeNull()
})

test.each([
  [409, "stale", /list changed/], [422, "invalid", /list changed/],
  [503, "offline", /menu bar app/], [503, "permission", /full access/], [503, "busy", /is busy/], [503, "failed", /confirm sharing/],
] as const)("a %i %s error discards the draft and requires a fresh list", async (status, error, message) => {
  await open()
  fireEvent.click(screen.getByLabelText("Studio · Music"))
  reply({ error }, status)
  click("Share selected · 2")
  expect(await screen.findByRole("alert")).toHaveTextContent(message)
  expect(screen.queryByText("Studio · Music")).toBeNull()
  reply(list)
  click("Reload calendars")
  sent({ action: "list" })
  expect(await screen.findByLabelText("Studio · Music")).not.toBeChecked()
})

test("revoked Calendar permission still offers Stop and a Mac fallback", async () => {
  await open({ ...list, authorized: false, sharing: false, missing: 1, calendars: [] })
  expect(screen.getByRole("alert")).toHaveTextContent(/full access/)
  expect(screen.getByText("Stop sharing")).toBeVisible()
  fireEvent.click(screen.getByText("Mac Studio setup"))
  expect(screen.getByRole("link", { name: /Mac Studio only/ })).toBeVisible()
  expect(screen.queryByRole("checkbox")).toBeNull()
})

test("lost owner access clears calendar labels and can refresh the board", async () => {
  await open()
  reply({}, 403)
  click("Share selected · 1")
  expect(await screen.findByRole("alert")).toHaveTextContent(/sign in as the owner/)
  expect(screen.queryByText("Cloud · Home")).toBeNull()
  reply({ ...owner, ownerSource: undefined })
  await act(async () => click("Refresh Kazoku"))
  expect(screen.queryByText("Choose calendars")).toBeNull()
})

test("a session change or pagehide clears private labels", async () => {
  await open()
  reply({ ...owner, csrf: "another-session" })
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")) })
  expect(screen.queryByText("Cloud · Home")).toBeNull()
  reply(list)
  click("Choose calendars")
  await screen.findByText("Cloud · Home")
  await act(async () => { window.dispatchEvent(new Event("pagehide")) })
  expect(screen.queryByText("Cloud · Home")).toBeNull()
})

test("late responses cannot restore labels after cancel", async () => {
  reply(owner)
  render(<Kazoku />)
  await screen.findByRole("button", { name: "Choose calendars" })
  let complete!: () => void
  mock.mockReturnValueOnce(new Promise(resolve => { complete = () => resolve({ ok: true, json: async () => list }) }))
  click("Choose calendars")
  click("Cancel")
  expect(mock.mock.calls[1][1].signal.aborted).toBe(true)
  await act(async () => complete())
  expect(screen.queryByText("Cloud · Home")).toBeNull()
})

test("hiding the phone tab dismisses the dialog and clears labels without fetching", async () => {
  await open()
  const hidden = jest.spyOn(document, "hidden", "get").mockReturnValue(true)
  try {
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")) })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.queryByText("Cloud · Home")).toBeNull()
    expect(mock).toHaveBeenCalledTimes(2)
  } finally { hidden.mockRestore() }
})

test("missing calendars warn before replacement, and failed sync is distinguished from a saved choice", async () => {
  await open({ ...list, missing: 1, synced: false })
  expect(screen.getByText("Sharing · Sync pending")).toBeVisible()
  expect(screen.getByRole("alert")).toHaveTextContent(/only those checked/)
  reply({ ...list, synced: false })
  reply(owner)
  click("Share selected · 1")
  expect(await screen.findByText(/Selection saved. Sync pending/)).toBeVisible()
})

test("an empty catalog offers setup and reload without a Share or Stop button", async () => {
  await open({ ...list, sharing: false, synced: false, calendars: [] })
  expect(screen.getByText(/No calendars found/)).toBeVisible()
  expect(screen.queryByRole("button", { name: /Share selected|Stop sharing/ })).toBeNull()
  expect(screen.getByText("Reload calendars")).toBeVisible()
  expect(screen.getByText("Mac Studio setup")).toBeVisible()
})

test("family sees the age of a saved copy, then expiry and automatic recovery on refresh", async () => {
  const signedIn = { ...owner, ownerSource: undefined }
  const synced = new Date(Date.now() - 7200000).toISOString()
  reply({ ...signedIn, synced, calendarStale: true })
  render(<Kazoku />)
  expect(await screen.findByText("Last synced 2 hours ago")).toHaveAttribute("datetime", synced)
  expect(screen.getByText(/Showing a saved copy/)).toBeVisible()
  expect(screen.queryByText("Choose calendars")).toBeNull()
  click("Español")
  expect(screen.getByText("Última sincronización hace 2 horas")).toBeVisible()
  expect(screen.getByText(/Ves una copia guardada/)).toBeVisible()
  reply({ ...signedIn, synced, calendarExpired: true })
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")) })
  expect(screen.getByText(/La copia guardada caducó/)).toBeVisible()
  click("English")
  expect(screen.getByText(/Apple events are hidden/)).toBeVisible()
  expect(screen.queryByText("No upcoming events.")).toBeNull()
  reply({ ...signedIn, synced: new Date().toISOString() })
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")) })
  expect(screen.getByText(/Apple Calendar · Synced/)).toBeVisible()
  expect(screen.queryByText(/Last synced/)).toBeNull()
})

test("guests do not see sync metadata or offline controls", async () => {
  reply({ ...owner, user: "", ownerSource: undefined, csrf: "", synced: new Date().toISOString(), calendarStale: true })
  render(<Kazoku />)
  expect(await screen.findByText("Sign in")).toBeVisible()
  expect(screen.queryByText(/Apple Calendar|Last synced|Offline calendar/)).toBeNull()
})

async function openRetention() {
  reply({ ...owner, ownerSource: "services" })
  render(<Kazoku />)
  await screen.findByText("Tasks")
  reply({ signedIn: true, csrf: "service-token", services: [] })
  reply({ csrf: "admin-token", accounts: [], expires: Date.now() + 600000 })
  await act(async () => click("Admin"))
  expect(mock).toHaveBeenCalledTimes(3)
  reply({ hours: 24 })
  await act(async () => click("Offline calendar"))
  sent({ action: "retention" })
  return screen.getByRole("combobox", { name: /Show events after last sync/ })
}

test("Admin can shorten visibility without listing calendars and refreshes with the board token", async () => {
  const select = await openRetention()
  expect(select).toHaveValue("24")
  expect(screen.getByRole("button", { name: "Save time limit" })).toBeDisabled()
  expect(screen.getAllByRole("option").map(o => o.textContent)).toEqual(["5 minutes only", "1 hour", "6 hours", "12 hours", "24 hours", "48 hours"])
  fireEvent.change(select, { target: { value: "0" } })
  reply({ hours: 0 })
  reply({ ...owner, calendarExpired: true, synced: new Date(Date.now() - 3600000).toISOString() })
  click("Save time limit")
  sent({ action: "retention", hours: 0 })
  expect(await screen.findByText("Time limit saved.")).toBeVisible()
  expect(await screen.findByText(/Last synced 1 hour ago/)).toBeVisible()
  expect(mock).toHaveBeenLastCalledWith("/api/kazoku", expect.objectContaining({ method: "GET" }))
})

test("failed changes do not claim success and can reload an authoritative time limit", async () => {
  const select = await openRetention()
  fireEvent.change(select, { target: { value: "6" } })
  reply({}, 503)
  await act(async () => click("Save time limit"))
  expect(screen.getByRole("alert")).toHaveTextContent(/Reload to check/)
  expect(screen.queryByText("Time limit saved.")).toBeNull()
  reply({ hours: 1 })
  await act(async () => click("Reload time limit"))
  const reloaded = screen.getByRole("combobox", { name: /Show events after last sync/ })
  expect(reloaded).toHaveValue("1")
  fireEvent.change(reloaded, { target: { value: "48" } })
  reply({}, 403)
  await act(async () => click("Save time limit"))
  expect(screen.getByRole("alert")).toHaveTextContent(/sign in as the owner/)
  expect(screen.queryByText("Save time limit")).toBeNull()
})
