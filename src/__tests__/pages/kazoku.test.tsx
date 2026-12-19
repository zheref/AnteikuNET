import * as React from "react"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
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
