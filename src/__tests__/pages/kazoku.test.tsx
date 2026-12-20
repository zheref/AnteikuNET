import * as React from "react"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import KazokuBanner from "../../components/KazokuBanner"
import Masthead from "../../components/Masthead"
import FamilyAdmin from "../../components/FamilyAdmin"
import { LanguageProvider } from "../../components/Language"
import Kazoku from "../../pages/kazoku"

const guest = { user: "", members: [], items: [], today: "2031-01-01", zone: "America/Bogota", csrf: "" }
const member = { ...guest, user: "Luz", members: ["Luz", "Sam"], csrf: "session-token" }
const task = { kind: "task", title: "Laundry", start: guest.today, id: "1", owner: "Luz",
  version: 3, assignee: "", repeat: "once", done: 0, audience: "family" }
const mock = jest.fn()
function reply(board: object, status = 200) {
  mock.mockResolvedValueOnce({ ok: status === 200, status, json: async () => board })
}
function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }))
}
function enter(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}
beforeEach(() => {
  localStorage.clear()
  globalThis.fetch = mock.mockReset()
})

test("家族 precedes Kazoku on the board and home link in both languages", () => {
  render(<LanguageProvider><Masthead kazoku /><KazokuBanner /></LanguageProvider>)
  const header = screen.getByRole("banner")
  const link = screen.getByRole("link", { name: /Kazoku/ })
  for (const [language, description] of [["English", "Family calendar"], ["Español", "Calendario familiar"]]) {
    click(language)
    expect(link).toHaveAccessibleName(new RegExp("家族 Kazoku " + description))
    for (const area of [header, link]) {
      const subtitle = within(area).getByText("家族")
      expect(subtitle).toHaveAttribute("lang", "ja")
      expect(subtitle.nextElementSibling).toHaveTextContent("Kazoku")
    }
  }
})

test("visitors can sign in and out, using local requests without saved board data", async () => {
  reply(guest)
  render(<Kazoku />)
  await screen.findByText("Sign in")
  expect(screen.queryByText("Tasks")).toBeNull()
  enter("Member", "Luz")
  enter("Password", "sample")
  reply(member)
  click("Sign in")
  await screen.findByText("Tasks")
  expect(mock).toHaveBeenLastCalledWith("/api/kazoku", expect.objectContaining({ method: "POST", cache: "no-store" }))
  reply(guest)
  click("Sign out")
  await screen.findByText("Sign in")
  expect(mock.mock.calls[2][1].headers["X-CSRF-Token"]).toBe(member.csrf)
  expect(JSON.stringify(localStorage)).not.toContain("Luz")
  click("Español")
  expect(screen.getByText("Calendario")).toBeVisible()
  expect(screen.getByText("Iniciar sesión")).toBeVisible()
})

test.each(["services", "owner"])("the %s owner can open the local calendar picker in either language", async ownerSource => {
  reply({ ...member, ownerSource })
  render(<Kazoku />)
  const calendar = await screen.findByRole("region", { name: "Calendar" })
  const picker = within(calendar).getByRole("link", { name: "Choose calendars" })
  expect(picker).toHaveAttribute("href", "anteikunet-kazoku://choose-calendars")
  expect(picker).toHaveAccessibleDescription(/Mac Studio.*on this device.*☕ Kazoku → Choose calendars….*menu bar/)
  click("Español")
  expect(picker).toHaveAccessibleName("Elegir calendarios")
  expect(picker).toHaveAccessibleDescription(/Mac Studio.*este dispositivo.*☕ Kazoku → Elegir calendarios….*barra de menús/)
  expect(mock).toHaveBeenCalledTimes(1)
})

test.each([guest, member])("the calendar picker is absent without an owner session ($user)", async board => {
  reply(board)
  render(<Kazoku />)
  const calendar = await screen.findByRole("region", { name: "Calendar" })
  expect(within(calendar).queryByRole("link", { name: "Choose calendars" })).toBeNull()
  expect(document.querySelector('a[href^="anteikunet-kazoku:"]')).toBeNull()
})

test("calendar defaults to private, explicit LAN sharing warns, busy events are readable", async () => {
  reply(member)
  render(<Kazoku />)
  await screen.findByText("Tasks")
  click("+ Add event")
  expect(screen.getByLabelText("Visible to")).toHaveValue("private")
  enter("Visible to", "lan")
  expect(screen.getByText(/Anyone on the home network/)).toBeVisible()
  enter("Visible to", "busy")
  enter("Title", "Doctor")
  enter("Starts", "2031-01-01T10:00")
  enter("Ends", "2031-01-01T11:00")
  reply({ ...member, items: [{ kind: "event", id: "2", title: "", owner: "Sam", audience: "busy",
    start: "2031-01-01T10:00", end: "2031-01-01T11:00" }] })
  click("Save")
  expect(await screen.findByText("Busy")).toBeVisible()
  expect(JSON.parse(mock.mock.calls[1][1].body)).toMatchObject({ audience: "busy", title: "Doctor", kind: "event" })
  expect(screen.queryByText("Edit")).toBeNull()
  click("+ Post notice")
  expect(screen.getByLabelText("Visible to")).toHaveValue("family")
  click("Cancel")
})

test("assign, claim, complete, reopen and remove tasks with version checks", async () => {
  reply(member)
  render(<Kazoku />)
  await screen.findByText("Tasks")
  click("+ Add task")
  enter("Title", "Laundry")
  enter("Repeat", "weekly")
  enter("Assigned to", "Sam")
  reply({ ...member, items: [task] })
  click("Save")
  await screen.findByText("Laundry")
  expect(JSON.parse(mock.mock.calls[1][1].body)).toMatchObject({ assignee: "Sam", repeat: "weekly", start: guest.today })
  reply({ ...member, items: [{ ...task, assignee: "Luz" }] })
  click("Claim")
  await screen.findByText("Luz", { selector: "li div" })
  expect(JSON.parse(mock.mock.calls[2][1].body)).toEqual({ action: "claim", id: task.id, version: 3 })
  reply({ ...member, items: [{ ...task, done: 1 }] })
  click("Done")
  await screen.findByText("Show history")
  click("Show history")
  reply({ ...member, items: [task] })
  click("Reopen")
  await screen.findByText("Claim")
  click("Edit")
  expect(screen.getByLabelText("Title")).toHaveValue("Laundry")
  const confirm = jest.spyOn(window, "confirm").mockReturnValue(true)
  reply(member)
  click("Delete")
  await screen.findByText("No tasks due.")
  confirm.mockRestore()
})

test("a visible tab keeps private drafts only for the original session even when a name is reused", async () => {
  reply(member)
  render(<Kazoku />)
  await screen.findByText("Tasks")
  click("+ Add event")
  enter("Title", "Private appointment")

  reply({ ...member, items: [task] })
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")) })
  expect(screen.getByText("Laundry")).toBeVisible()
  expect(screen.getByLabelText("Title")).toHaveValue("Private appointment")

  reply({ ...member, csrf: "different-session" })
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")) })
  expect(screen.getByText("Tasks")).toBeVisible()
  expect(screen.queryByDisplayValue("Private appointment")).toBeNull()
  expect(screen.getByText("+ Add event")).toBeVisible()
})

test("failed requests hide private content and retry uses the current identity", async () => {
  reply({ ...member, items: [task] })
  render(<Kazoku />)
  await screen.findByText("Laundry")
  reply({}, 409)
  click("Claim")
  expect(await screen.findByRole("alert")).toHaveTextContent("This item changed")
  reply({}, 401)
  click("Refresh")
  await screen.findByText(/Sign in again/)
  expect(screen.queryByText("Laundry")).toBeNull()
  reply(guest)
  click("Refresh")
  await screen.findByText("Sign in")
  expect(within(screen.getByRole("main")).queryByText("Tasks")).toBeNull()
  await act(async () => { window.dispatchEvent(new Event("pagehide")) })
  expect(screen.queryByText("Sign in")).toBeNull()
})


test("an inactive assignee stays visible and rejected fields carry inline guidance", async () => {
  reply({ ...member, items: [{ ...task, assignee: "Jo" }] })
  render(<Kazoku />)
  await screen.findByText("Laundry")
  click("Edit")
  expect(screen.getByLabelText("Assigned to")).toHaveValue("Jo")
  reply({ field: "assignee" }, 422)
  click("Save")
  expect(await screen.findByText(/Choose an active member/)).toBeVisible()
  expect(screen.getByRole("combobox", { name: /Assigned to/ })).toHaveAttribute("aria-invalid", "true")
})

test("the owner can add a member through the locked panel and close the isolated session", async () => {
  const changed = jest.fn()
  const admin = { csrf: "owner-token", expires: Date.now() + 600000, accounts: [] }
  const show = HTMLDialogElement.prototype.showModal
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  try {
    render(<FamilyAdmin changed={changed} />)
    reply({ signedIn: false, services: [] })
    click("Admin")
    await screen.findByLabelText("Owner")
    enter("Owner", " Studio ")
    enter("Owner password", " fixture ")
    reply(admin)
    click("Unlock")
    await screen.findByText("+ Add member")
    expect(JSON.parse(mock.mock.calls[1][1].body)).toEqual({ action: "login", user: "Studio", password: " fixture " })
    expect(changed).toHaveBeenCalledTimes(1)
    changed.mockClear()
    click("+ Add member")
    fireEvent.change(screen.getByLabelText(/^Member name/), { target: { value: "Sam" } })
    fireEvent.change(screen.getByLabelText(/^New password/), { target: { value: "fixture-only!" } })
    enter("Confirm password", "different")
    click("Save account")
    expect(screen.getByRole("alert")).toHaveTextContent("Passwords do not match")
    const confirm = screen.getByLabelText("Confirm password")
    expect(confirm).toHaveAttribute("aria-invalid", "true")
    expect(confirm).toHaveAccessibleDescription("Passwords do not match.")
    expect(mock).toHaveBeenCalledTimes(2)
    enter("Confirm password", "fixture-only!")
    expect(confirm).not.toHaveAttribute("aria-invalid")
    const name = screen.getByLabelText(/^Member name/)
    const password = screen.getByLabelText(/^New password/)
    for (const [status, field, input, explanation] of [
      [409, "name", name, /name is taken/],
      [422, "name", name, /different member name/],
      [422, "password", password, /stronger password/],
    ] as const) {
      reply({ field }, status)
      click("Save account")
      await screen.findByText(explanation)
      expect(input).toHaveAttribute("aria-invalid", "true")
      expect(input).toHaveAccessibleDescription(explanation)
      expect(changed).not.toHaveBeenCalled()
    }
    reply({ ...admin, accounts: [{ name: "Sam", active: true }] })
    click("Save account")
    await screen.findByText("Sam")
    expect(changed).toHaveBeenCalledTimes(1)
    expect(mock.mock.calls[5][0]).toBe("/api/kazoku/admin")
    expect(mock.mock.calls[5][1].headers["X-CSRF-Token"]).toBe(admin.csrf)
    expect(JSON.parse(mock.mock.calls[5][1].body)).toMatchObject({ action: "create", name: "Sam" })
    reply({}, 204)
    click("Lock & close")
    expect(JSON.parse(mock.mock.calls[6][1].body)).toEqual({ action: "logout" })
    reply({ signedIn: false, services: [] })
    click("Admin")
    expect(screen.queryByText("Sam")).toBeNull()
    expect(await screen.findByLabelText("Owner password")).toHaveValue("")
  } finally { HTMLDialogElement.prototype.showModal = show }
})

test("members see read-only Apple events and can add and check off groceries", async () => {
  const event = { kind: "event", id: "apple-0", mirrored: true, allDay: true, title: "Holiday",
    start: "2031-01-02T00:00", end: "2031-01-03T00:00", owner: "", audience: "family" }
  const board = { ...member, items: [event], synced: "2031-01-01T10:00:00Z" }
  const item = { ...task, kind: "shopping", owner: "Sam", title: "Milk" }
  reply(board)
  render(<Kazoku />)
  await screen.findByText("Holiday")
  expect(screen.getByText("All day")).toBeVisible()
  expect(screen.getByText(/Apple Calendar · Synced/)).toBeVisible()
  expect(screen.queryByText("Edit")).toBeNull()
  enter("What’s missing?", " Milk ")
  reply({ ...board, items: [event, item] })
  click("Add to shopping list")
  await screen.findByText("Milk")
  expect(JSON.parse(mock.mock.calls[1][1].body)).toEqual({ action: "create", kind: "shopping", title: "Milk" })
  expect(screen.getByLabelText("What’s missing?")).toHaveValue("")
  reply({ ...board, items: [event, { ...item, done: 1 }] })
  fireEvent.click(screen.getByLabelText("Milk"))
  await screen.findByText("Purchased · 1")
  expect(JSON.parse(mock.mock.calls[2][1].body)).toEqual({ action: "toggle", version: 3, id: "1" })
  click("Purchased · 1")
  expect(screen.getByLabelText("Milk")).toBeChecked()
})

test("a long calendar starts with five entries and expands on demand", async () => {
  reply({ ...member, items: Array.from({ length: 6 }, (_, index) => ({
    kind: "event", id: "apple-" + index, mirrored: true, title: "Meeting " + index,
    start: "2031-01-02T10:00", end: "2031-01-02T12:00", owner: "", audience: "family",
  })) })
  render(<Kazoku />)
  await screen.findByText("Meeting 4")
  expect(screen.queryByText("Meeting 5")).toBeNull()
  click("Show all events · 6")
  expect(screen.getByText("Meeting 5")).toBeVisible()
  click("Show fewer events")
  expect(screen.queryByText("Meeting 5")).toBeNull()
})

test("events that finished today leave room for the next appointment in Studio time", async () => {
  const morning = Array.from({ length: 5 }, (_, index) => ({
    kind: "event", id: String(index), title: "Morning " + index,
    start: "2031-01-01T10:00", end: "2031-01-01T12:00", owner: "Sam", audience: "family",
  }))
  const next = { ...morning[0], id: "5", title: "Lunch", start: "2031-01-01T13:00", end: "2031-01-01T14:00" }
  reply({ ...member, now: "2031-01-01T12:00", items: [...morning, next] })
  render(<Kazoku />)
  expect(await screen.findByText("Lunch")).toBeVisible()
  expect(screen.queryByText("Morning 0")).toBeNull()
  expect(screen.queryByText(/Show all events/)).toBeNull()
  click("Show history")
  expect(screen.getByText("Morning 0")).toBeVisible()
})

describe("owner access and local preview", () => {
  const show = HTMLDialogElement.prototype.showModal
  beforeEach(() => { HTMLDialogElement.prototype.showModal = function () { this.open = true } })
  afterEach(() => { HTMLDialogElement.prototype.showModal = show })

  test("Admin exchanges only the active service session and uses the separate token to close", async () => {
    const changed = jest.fn()
    render(<FamilyAdmin changed={changed} ownerActive />)
    expect(mock).not.toHaveBeenCalled()
    reply({ signedIn: true, csrf: "service-token", services: [] })
    reply({ csrf: "panel-token", expires: Date.now() + 60000, accounts: [] })
    click("Admin")
    expect(await screen.findByText("+ Add member")).toBeVisible()
    expect(screen.getByText(/Closing this panel keeps you signed in/)).toBeVisible()
    expect(screen.queryByLabelText("Owner password")).toBeNull()
    expect(mock.mock.calls[0]).toEqual(["/api/control", expect.objectContaining({
      cache: "no-store", credentials: "same-origin",
    })])
    expect(mock.mock.calls[1][0]).toBe("/api/kazoku/admin")
    expect(mock.mock.calls[1][1].headers["X-CSRF-Token"]).toBe("service-token")
    expect(JSON.parse(mock.mock.calls[1][1].body)).toEqual({ action: "unlock" })
    reply({}, 204)
    click("Close")
    expect(mock.mock.calls[2][1].headers["X-CSRF-Token"]).toBe("panel-token")
    expect(JSON.parse(mock.mock.calls[2][1].body)).toEqual({ action: "logout" })
    expect(changed).not.toHaveBeenCalled()
  })

  test("the service-backed owner sees the board immediately and can explicitly sign out of both", async () => {
    reply({ ...member, user: "Home owner", ownerSource: "services" })
    render(<Kazoku />)
    expect(await screen.findByText("Tasks")).toBeVisible()
    expect(screen.getByText("Owner")).toBeVisible()
    expect(screen.queryByLabelText("Password")).toBeNull()
    expect(mock).toHaveBeenCalledTimes(1)
    reply(guest)
    click("Sign out of Kazoku & Services")
    expect(await screen.findByLabelText("Member")).toBeVisible()
    expect(JSON.parse(mock.mock.calls[1][1].body)).toEqual({ action: "logout" })
    expect(mock.mock.calls[1][1].headers["X-CSRF-Token"]).toBe(member.csrf)
  })

  test("direct Admin login and one-time linking refresh identity without closing the dialog or carrying drafts", async () => {
    const owner = { ...member, user: "Home owner", ownerSource: "owner" }
    const panel = { csrf: "panel-token", expires: Date.now() + 600000, ownerLinked: false, accounts: [
      { name: "Home owner", active: true, owner: true }, { name: "Luz", active: true }, { name: "Sam", active: false },
    ] }
    reply(member)
    render(<Kazoku />)
    await screen.findByText("Tasks")
    click("+ Add task")
    enter("Title", "Previous user draft")
    reply({ signedIn: false, services: [] })
    click("Admin")
    await screen.findByLabelText("Owner")
    enter("Owner", "Studio")
    enter("Owner password", "sample")
    reply(panel)
    reply(owner)
    click("Unlock")
    const dialog = screen.getByRole("dialog")
    const account = within(document.querySelector(".k-account") as HTMLElement)
    await screen.findByText("Home owner", { selector: ".k-account > div > strong" })
    expect(screen.queryByDisplayValue("Previous user draft")).toBeNull()
    expect(dialog).toBeVisible()
    const ownerRow = within(dialog).getByText("Home owner").closest("li")!
    expect(within(ownerRow).queryByText("Disable")).toBeNull()
    expect(within(ownerRow).queryByText("Reset password")).toBeNull()
    click("Link existing profile")
    expect(screen.getByText(/permanent link ends/)).toBeVisible()
    const select = screen.getByRole("combobox", { name: "Family profile" })
    expect(within(select).queryByText("Sam")).toBeNull()
    expect(within(select).queryByText("Home owner")).toBeNull()
    expect(select).toHaveValue("")
    fireEvent.change(select, { target: { value: "Luz" } })
    enter("Family password", "bad")
    reply({ field: "password" }, 422)
    click("Link profile permanently")
    expect(await screen.findByRole("alert")).toHaveTextContent("Check the selected profile")
    expect(screen.getByLabelText("Family password")).toHaveValue("")
    enter("Family password", "old password")
    reply({ ...panel, ownerLinked: true, accounts: [{ name: "Luz", active: true, owner: true }] })
    reply({ ...owner, user: "Luz" })
    click("Link profile permanently")
    await account.findByText("Luz", { selector: ".k-account > div > strong" })
    expect(dialog).toBeVisible()
    expect(within(dialog).getByText(/Profile linked/)).toBeVisible()
    expect(screen.queryByText("Link existing profile")).toBeNull()
    expect(JSON.parse(mock.mock.calls[5][1].body)).toEqual({ action: "linkOwner", name: "Luz", password: "old password" })
    expect(mock.mock.calls[5][1].headers["X-CSRF-Token"]).toBe("panel-token")
    reply({}, 204)
    click("Lock & close")
    expect(screen.getByText("Tasks")).toBeVisible()
    expect(screen.getByText("Sign out")).toBeVisible()
    expect(JSON.stringify(localStorage)).not.toContain("old password")
  })

  test.each([
    ["en", "Admin", "Rename", /keeps their entries.*stays disabled.*Restore.*new password/],
    ["es", "Administrar", "Cambiar nombre", /conserva sus entradas.*seguirá inactiva.*Reactivar.*contraseña nueva/],
  ] as const)("renaming a disabled account explains how to restore access in %s", async (lang, admin, rename, guidance) => {
    localStorage.setItem("anteiku.language", lang)
    render(<LanguageProvider><FamilyAdmin changed={jest.fn()} ownerActive /></LanguageProvider>)
    reply({ signedIn: true, csrf: "service-token", services: [] })
    reply({ csrf: "panel-token", expires: Date.now() + 600000, accounts: [{ name: "Sam", active: false }] })
    click(admin)
    await screen.findByText("Sam")
    click(rename)
    expect(screen.getByText(guidance)).toBeVisible()
  })

  test("only members can be renamed or permanently deleted after exact confirmation", async () => {
    const changed = jest.fn()
    const owner = { name: "Home owner", active: true, owner: true }
    const panel = { csrf: "panel-token", expires: Date.now() + 600000, ownerLinked: false }
    render(<FamilyAdmin changed={changed} ownerActive />)
    reply({ signedIn: true, csrf: "service-token", services: [] })
    reply({ ...panel, accounts: [owner, { name: "Sam", active: true }] })
    click("Admin")
    expect(await screen.findByText("+ Add member")).toBeVisible()
    expect(screen.getByText("Manage accounts")).toBeVisible()
    click("Rename")
    expect(screen.getByText(/keeps their password and entries/)).toBeVisible()
    enter("New member name", "Home owner")
    reply({}, 409)
    click("Save name")
    expect(await screen.findByRole("alert")).toHaveTextContent("That name is taken")
    enter("New member name", "Jo")
    reply({ ...panel, accounts: [owner, { name: "Jo", active: true }] })
    click("Save name")
    expect(await screen.findByText("Jo")).toBeVisible()
    expect(JSON.parse(mock.mock.calls[3][1].body)).toEqual({ action: "rename", name: "Sam", newName: "Jo" })
    expect(mock.mock.calls[3][1].headers["X-CSRF-Token"]).toBe("panel-token")
    click("Delete account")
    expect(screen.getByText(/To keep their data/)).toBeVisible()
    enter("Confirm member name", "jo")
    click("Delete permanently")
    expect(screen.getByRole("alert")).toHaveTextContent("Type the exact member name")
    expect(mock).toHaveBeenCalledTimes(4)
    enter("Confirm member name", "Jo")
    reply({ ...panel, accounts: [owner] })
    click("Delete permanently")
    expect(await screen.findByText("Account deleted.")).toBeVisible()
    expect(JSON.parse(mock.mock.calls[4][1].body)).toEqual({ action: "delete", name: "Jo", confirmName: "Jo" })
    expect(mock.mock.calls[4][1].headers["X-CSRF-Token"]).toBe("panel-token")
    expect(screen.queryByText("Rename")).toBeNull()
    expect(screen.queryByText("Delete account")).toBeNull()
    expect(screen.queryByText("Link existing profile")).toBeNull()
    expect(changed).toHaveBeenCalledTimes(2)
  })

  test("expired services sign-in falls back to the owner form with specific credential help", async () => {
    render(<FamilyAdmin changed={jest.fn()} />)
    reply({ signedIn: true, csrf: "old-token", services: [] })
    reply({}, 403)
    click("Admin")
    expect(await screen.findByRole("alert")).toHaveTextContent("service session expired")
    expect(screen.getByText(/start and stop services/)).toBeVisible()
    enter("Owner", "Sam")
    enter("Owner password", "example")
    reply({}, 401)
    click("Unlock")
    expect(await screen.findByText(/Family accounts cannot unlock/)).toBeVisible()
    expect(screen.getByLabelText("Owner")).toHaveValue("Sam")
    expect(screen.getByLabelText("Owner password")).toHaveValue("")
    expect(mock.mock.calls[2][1].headers["X-CSRF-Token"]).toBe("")
    expect(screen.queryByText("+ Add member")).toBeNull()
  })

  test.each([true, false])("only the read-only demo keeps its roster past expiry (preview=%s)", async preview => {
    jest.useFakeTimers()
    try {
      render(<FamilyAdmin preview={preview} changed={jest.fn()} />)
      if (!preview) reply({ signedIn: true, csrf: "service-token", services: [] })
      reply({ csrf: "panel-token", expires: Date.now() + 600000, accounts: [{ name: "Sample", active: true }] })
      await act(async () => { click("Admin") })
      expect(screen.getByText("Sample")).toBeVisible()
      act(() => { jest.advanceTimersByTime(600001) })
      if (preview) {
        expect(screen.getByText("Sample")).toBeVisible()
        act(() => { window.dispatchEvent(new Event("pagehide")) })
      } else {
        expect(screen.getByLabelText("Owner password")).toBeVisible()
      }
      expect(screen.queryByText("Sample")).toBeNull()
    } finally { jest.useRealTimers() }
  })

  test("the development board labels synthetic counts and has a read-only roster without credential fields", async () => {
    const previous = process.env.NODE_ENV
    const previousDemo = process.env.GATSBY_KAZOKU_DEMO
    try {
      Object.assign(process.env, { NODE_ENV: "development", GATSBY_KAZOKU_DEMO: "1" })
      reply({ ...member, preview: true })
      reply({ preview: true, notices: 2, tasks: 1, events: 3 })
      render(<><Kazoku /><KazokuBanner /></>)
      expect(await screen.findByText(/Local demo · Example data/)).toBeVisible()
      expect(await screen.findByText("Kazoku · Demo")).toBeVisible()
      expect(screen.getByRole("button", { name: "Reset demo" })).toBeVisible()
      reply({ csrf: "demo", expires: Date.now() + 60000, accounts: [{ name: "Sample", active: true }] })
      click("Admin")
      expect(await screen.findByText("Sample")).toBeVisible()
      expect(screen.queryByText("+ Add member")).toBeNull()
      expect(screen.queryByText("Reset password")).toBeNull()
      expect(document.querySelector("input[type=password]")).toBeNull()
      expect(mock.mock.calls.map(c => c[0])).toEqual(["/api/kazoku", "/api/kazoku/counts", "/api/kazoku/admin"])
      expect(JSON.parse(mock.mock.calls[2][1].body)).toEqual({ action: "preview" })
    } finally {
      Object.assign(process.env, { NODE_ENV: previous })
      if (previousDemo === undefined) delete process.env.GATSBY_KAZOKU_DEMO
      else process.env.GATSBY_KAZOKU_DEMO = previousDemo
    }
  })
})
