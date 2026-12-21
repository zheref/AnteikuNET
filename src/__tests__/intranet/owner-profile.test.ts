/** @jest-environment node */
import { randomUUID } from "node:crypto"
import { CredentialError } from "../../../ops/intranet/auth.mts"
import { Household, InvalidChange } from "../../../ops/intranet/household.mts"
import { removeDir, tempDir } from "./helpers"

let base: string
let db: Household
const password = randomUUID()
const event = { action: "create", kind: "event", title: "Private appointment", start: "2031-05-03T12:00", end: "2031-05-03T14:00" }
const task = { action: "create", kind: "task", title: "Call", start: "2031-05-03" }

beforeEach(async () => {
  base = tempDir()
  db = new Household(base)
  await db.setMember("Luz", password)
})

afterEach(() => {
  db.close()
  removeDir(base)
})

test("owner profile is lazy, passwordless and assignable without claiming an existing account", async () => {
  db.change("Luz", event)
  expect(db.members()).toEqual(["Luz"])
  const profile = db.ownerProfile()
  expect(profile).toEqual({ name: "Home owner", linked: false })
  const { name } = profile
  expect(db.items(name)).toEqual([])
  expect(db.members()).toEqual([name, "Luz"])
  expect(db.accounts()).toEqual([{ name, active: true, owner: true }, { name: "Luz", active: true }])
  await expect(db.setMember(name, password)).rejects.toThrow(CredentialError)
  expect(await db.authenticate(name, password)).toBeNull()
  db.change("Luz", { ...task, assignee: name })
  db.change(name, { ...db.items(name)[0], action: "toggle" })
  expect(db.items("Luz").find(i => i.kind === "task")?.done).toBe(1)
  db.close()
  db = new Household(base)
  expect(db.ownerProfile()).toEqual(profile)
  expect(db.credential(name)).toBeNull()
})

test("linking retires the family sign-in and transfers only the owner's entries and assignments", async () => {
  await db.setMember("Sam", password)
  const { name } = db.ownerProfile()
  db.change(name, event)
  db.change("Luz", { ...event, title: "Personal event" })
  db.change("Sam", { ...event, title: "Unrelated" })
  db.change("Sam", { ...task, assignee: name })
  db.change(name, { ...task, title: "Self", assignee: name })
  const before = db.items(name).find(item => item.title === "Self")!
  const verified = await db.authenticate("Luz", password)
  db.linkOwner("Luz", verified!)
  db.close()
  db = new Household(base)
  expect(db.ownerProfile()).toEqual({ name: "Luz", linked: true })
  expect(db.accounts()).toEqual([{ name: "Luz", active: true, owner: true }, { name: "Sam", active: true }])
  expect(db.members()).toEqual(["Luz", "Sam"])
  expect(db.credential("Luz")).toBeNull()
  expect(await db.authenticate("Luz", password)).toBeNull()
  expect(db.items("Luz")).toEqual(expect.arrayContaining([
    expect.objectContaining({ title: "Private appointment", owner: "Luz", version: 2 }),
    expect.objectContaining({ title: "Personal event", owner: "Luz", version: 1 }),
    expect.objectContaining({ title: "Call", owner: "Sam", assignee: "Luz", version: 2 }),
    expect.objectContaining({ title: "Self", owner: "Luz", assignee: "Luz", version: 2 }),
  ]))
  expect(db.items("Luz")).toHaveLength(4)
  expect(db.items("Sam").filter(i => i.kind === "event").map(i => i.title)).toEqual(["Unrelated"])
  expect(() => db.change("Luz", { ...before, action: "toggle" })).toThrow(InvalidChange)
  expect(() => db.change(name, task)).toThrow(InvalidChange)
  expect(() => db.linkOwner("Sam", db.credential("Sam")!)).toThrow(InvalidChange)
})

test("stale credentials and disabled accounts do not link or transfer data", async () => {
  const { name } = db.ownerProfile()
  db.change(name, event)
  const old = db.credential("Luz")!
  await db.setMember("Luz", randomUUID())
  expect(() => db.linkOwner("Luz", old)).toThrow(InvalidChange)
  expect(db.items("Luz")).toEqual([])
  expect(db.credential("Luz")).not.toBeNull()
  const fresh = db.credential("Luz")!
  await db.setMember("Luz", null)
  expect(() => db.linkOwner("Luz", fresh)).toThrow(InvalidChange)
  expect(db.ownerProfile()).toEqual({ name, linked: false })
  expect(db.items(name)).toHaveLength(1)
})

test("concurrent CLI reset and all membership updates fail for the linked owner", async () => {
  const cli = new Household(base)
  try {
    const pending = cli.setMember("Luz", randomUUID())
    db.linkOwner("Luz", db.credential("Luz")!)
    await expect(pending).rejects.toThrow(CredentialError)
    for (const action of ["create", "reset", "restore"] as const) {
      await expect(db.setMember("Luz", password, action)).rejects.toThrow(InvalidChange)
    }
    await expect(db.setMember("Luz", null)).rejects.toThrow(CredentialError)
    expect(cli.credential("Luz")).toBeNull()
    expect(cli.members()).toEqual(["Luz"])
  } finally {
    cli.close()
  }
})

test("deletion retires credentials and authored entries and reopens assignments for the household", async () => {
  const { name } = db.ownerProfile()
  await db.setMember("Sam", password)
  db.change("Sam", { ...task, assignee: "Luz" })
  db.change("Luz", event)
  db.change("Luz", { action: "create", kind: "shopping", title: "Bread" })
  db.change(name, { ...task, title: "Unchanged", assignee: "Sam" })
  const old = db.credential("Luz")
  db.deleteMember("Luz")
  expect(db.members()).toEqual([name, "Sam"])
  expect(db.credential("Luz")).toBeNull()
  expect(db.items("Sam")).toHaveLength(2)
  expect(db.items("Sam")).toEqual(expect.arrayContaining([
    expect.objectContaining({ title: "Call", assignee: "", version: 2 }),
    expect.objectContaining({ title: "Unchanged", assignee: "Sam", version: 1 }),
  ]))
  expect(() => db.deleteMember("Luz")).toThrow(InvalidChange)
  await db.setMember("Luz", password, "create")
  expect(db.credential("Luz")).not.toEqual(old)
  expect(db.items("Luz")).toHaveLength(2)
  await db.setMember("Luz", null)
  db.deleteMember("Luz")
  expect(db.accounts().some(account => account.name === "Luz")).toBe(false)
})

test("neither the initial owner nor the linked profile can be deleted", () => {
  const { name } = db.ownerProfile()
  db.change(name, event)
  expect(() => db.deleteMember(name)).toThrow(InvalidChange)
  db.linkOwner("Luz", db.credential("Luz")!)
  expect(() => db.deleteMember("Luz")).toThrow(InvalidChange)
  expect(db.items("Luz")).toHaveLength(1)
  expect(db.members()).toEqual(["Luz"])
})

test("rename keeps password, private history and assignments but never revives prior sessions", async () => {
  const { name } = db.ownerProfile()
  const version = db.credential("Luz")
  db.change("Luz", event)
  db.change(name, { ...task, assignee: "Luz" })
  db.renameMember("Luz", "Lisa")
  expect(await db.authenticate("Luz", password)).toBeNull()
  expect(await db.authenticate("Lisa", password)).toBeTruthy()
  expect(JSON.parse(db.credential("Lisa")!).user).toBe("Lisa")
  expect(db.items("Lisa")).toEqual(expect.arrayContaining([
    expect.objectContaining({ owner: "Lisa", title: event.title, version: 2 }),
    expect.objectContaining({ owner: name, assignee: "Lisa", version: 2 }),
  ]))
  expect(db.items("Luz")).toHaveLength(1)
  db.renameMember("Lisa", "Luz")
  expect(db.credential("Luz")).not.toBe(version)
  await db.setMember("Luz", null)
  db.renameMember("Luz", "Lisa")
  expect(db.credential("Lisa")).toBeNull()
  expect(db.accounts()).toContainEqual({ name: "Lisa", active: false })
})

test("rename rejects occupied, invalid and missing names and protects owner identity", async () => {
  const { name } = db.ownerProfile()
  expect(() => db.renameMember(name, "New")).toThrow(InvalidChange)
  expect(() => db.renameMember("Luz", name)).toThrow(InvalidChange)
  expect(() => db.renameMember("Missing", "New")).toThrow(InvalidChange)
  await db.setMember("Sam", password)
  expect(() => db.renameMember("Luz", "Sam")).toThrow(InvalidChange)
  db.linkOwner("Luz", db.credential("Luz")!)
  expect(() => db.renameMember("Luz", "New")).toThrow(InvalidChange)
  expect(() => db.renameMember("Sam", "Luz")).toThrow(InvalidChange)
  expect(db.members()).toEqual(["Luz", "Sam"])
})
