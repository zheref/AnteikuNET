import { randomUUID, timingSafeEqual } from "node:crypto"
import { closeSync, existsSync, lstatSync, mkdirSync, openSync } from "node:fs"
import { join } from "node:path"
import { CredentialError, derive, hashCredential, parseRecord, passwordProblem, SCRYPT, userProblem } from "./auth.mts"

export type Kind = "event" | "task" | "notice"
export interface Account { name: string; active: boolean; owner?: boolean }
export interface Counts { events: number; tasks: number; notices: number }
export type Audience = "private" | "busy" | "family" | "lan"
export interface Item {
  id: string
  mirrored?: boolean
  allDay?: boolean
  version: number
  kind: Kind | "shopping"
  title: string
  audience: Audience
  owner: string
  start: string
  end: string
  assignee: string
  repeat: "once" | "daily" | "weekly"
  done: number
}
export interface Board {
  user: string
  ownerSource?: "services" | "owner"
  members: string[]
  csrf: string
  items: Item[]
  zone: string
  synced?: string
  calendarStale?: boolean
  calendarExpired?: boolean
  now: string
  today: string
}
type Input = Record<string, unknown>
export class InvalidChange extends Error {}

export const CALENDAR_HOURS = [0, 1, 6, 12, 24, 48]
export const CALENDAR_FRESH_MS = 5 * 60_000
export function calendarWindow(hours: number) {
  return hours === 0 ? CALENDAR_FRESH_MS : hours * 3_600_000
}

function check(condition: unknown, field = ""): asserts condition {
  if (!condition) throw new InvalidChange(field)
}

// All dates use the Studio's wall clock, including on devices set to other time zones.
export function wallTime(date: Date) {
  return new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
function dateField(value: unknown, field: string, dateOnly = false): string {
  check(typeof value === "string" && (dateOnly ? /^20\d\d-\d\d-\d\d$/ : /^20\d\d-\d\d-\d\dT\d\d:\d\d$/).test(value), field)
  const local = dateOnly ? value + "T12:00" : value
  const parsed = new Date(local)
  check(Number.isFinite(+parsed) && wallTime(parsed) === local, field)
  return value
}

function fields(input: Input, members: string[], now: string) {
  const { title, kind } = input
  check(typeof title === "string" && title.trim() && title.length <= 240 && !title.includes("\0"), "title")
  check(kind === "event" || kind === "task" || kind === "notice" || kind === "shopping")
  const audience = input.audience ?? (kind === "event" ? "private" : "family")
  check(audience === "family" || (audience === "lan" && (kind === "event" || kind === "notice")) ||
    (kind === "event" && (audience === "private" || audience === "busy")))
  const start = kind === "notice" || kind === "shopping" ? "" : dateField(input.start, "start", kind === "task")
  const end = kind === "event" || (kind === "notice" && input.end) ? dateField(input.end, "end") : ""
  if (kind === "event") check(end > start, "end")
  if (kind === "notice" && end) check(end > now, "end")
  const assignee = kind === "task" ? input.assignee ?? "" : ""
  const repeat = kind === "task" ? input.repeat ?? "once" : "once"
  check(typeof assignee === "string" && (!assignee || members.includes(assignee)), "assignee")
  check(repeat === "once" || repeat === "daily" || repeat === "weekly")
  return { title: title.trim(), kind, audience, start, end, assignee, repeat }
}

// A space keeps this label outside the family username alphabet. Never publish the service login.
const OWNER_LABEL = "Home owner"

function openDatabase(base: string) {
  const dir = join(base, "kazoku")
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const path = join(dir, "family.sqlite")
  function secure(file: string, directory: boolean) {
    const stat = lstatSync(file)
    if (!(directory ? stat.isDirectory() : stat.isFile()) || stat.uid !== process.getuid?.() || (stat.mode & 0o077)) {
      throw new Error("Kazoku storage must be private to the Mac Studio owner.")
    }
  }
  secure(dir, true)
  if (!existsSync(path)) closeSync(openSync(path, "wx", 0o600))
  secure(path, false)
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite")
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA busy_timeout = 1500;
    CREATE TABLE IF NOT EXISTS members (name TEXT PRIMARY KEY, credential TEXT);
    CREATE TABLE IF NOT EXISTS owner_profile (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1),
      name TEXT NOT NULL REFERENCES members(name)
    );
    CREATE TABLE IF NOT EXISTS calendar_retention (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1),
      hours INTEGER NOT NULL, cutoff INTEGER NOT NULL
    );
    -- Enforce this at write time, including a CLI reset that began hashing before a link.
    CREATE TRIGGER IF NOT EXISTS protect_owner_profile BEFORE UPDATE OF credential ON members
      WHEN OLD.name IN (SELECT name FROM owner_profile)
      BEGIN SELECT RAISE(IGNORE); END;
    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY, version INTEGER NOT NULL DEFAULT 1, kind TEXT NOT NULL,
      owner TEXT NOT NULL REFERENCES members(name), title TEXT NOT NULL, audience TEXT NOT NULL,
      start TEXT NOT NULL, end TEXT NOT NULL, assignee TEXT NOT NULL, repeat TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0
    );
  `)
  return db
}

export class Household {
  private readonly db: ReturnType<typeof openDatabase>
  constructor(base: string) {
    this.db = openDatabase(base)
  }
  close() { this.db.close() }

  calendarRetention() {
    const row = this.db.prepare("SELECT hours, cutoff FROM calendar_retention").get()
    if (!row) return { hours: 24, cutoff: 0 }
    const { hours, cutoff } = row
    check(typeof hours === "number" && CALENDAR_HOURS.includes(hours) &&
      typeof cutoff === "number" && Number.isSafeInteger(cutoff) && cutoff >= 0)
    return { hours, cutoff }
  }

  setCalendarRetention(hours: number) {
    check(CALENDAR_HOURS.includes(hours))
    this.transaction(() => {
      const previous = this.calendarRetention()
      // A longer window must never bring back a copy that has already expired,
      // even when the server was offline or no browser fetched that copy.
      const cutoff = Math.max(previous.cutoff, Date.now() - calendarWindow(Math.min(previous.hours, hours)))
      this.db.prepare("INSERT OR REPLACE INTO calendar_retention VALUES (1, ?, ?)").run(hours, cutoff)
    })
  }

  revokeCalendarCopy() {
    this.transaction(() => {
      const { hours, cutoff } = this.calendarRetention()
      this.db.prepare("INSERT OR REPLACE INTO calendar_retention VALUES (1, ?, ?)").run(hours, Math.max(cutoff, Date.now() + 1))
    })
  }

  private transaction(work: () => void) {
    this.db.exec("BEGIN IMMEDIATE")
    try {
      work()
      this.db.exec("COMMIT")
    } catch (error) {
      this.db.exec("ROLLBACK")
      throw error
    }
  }

  // Only call after owner authentication. Existing family identities are never matched by name.
  ownerProfile() {
    const profile = this.db.prepare("SELECT name FROM owner_profile")
    const row = profile.get()
    if (!row) this.transaction(() => {
      if (profile.get()) return
      this.db.prepare("INSERT INTO members(name) VALUES (?)").run(OWNER_LABEL)
      this.db.prepare("INSERT INTO owner_profile VALUES (1,?)").run(OWNER_LABEL)
    })
    const name = String((row ?? profile.get()!).name)
    return { name, linked: name !== OWNER_LABEL }
  }

  // Recheck the exact credential verified by authenticate(), then retire it atomically
  // with the transfer. An old family session can never acquire the owner's private entries.
  linkOwner(name: string, verifiedCredential: string) {
    check(!userProblem(name) && !!verifiedCredential && !this.ownerProfile().linked)
    this.transaction(() => {
      check(this.db.prepare("UPDATE members SET credential=NULL WHERE name=? AND credential=?")
        .run(name, verifiedCredential).changes)
      check(this.db.prepare("UPDATE owner_profile SET name=? WHERE name=?").run(name, OWNER_LABEL).changes)
      this.moveEntries(OWNER_LABEL, name)
    })
  }

  private moveEntries(from: string, to: string) {
    this.db.prepare(`UPDATE items SET
      owner=CASE WHEN owner=? THEN ? ELSE owner END,
      assignee=CASE WHEN assignee=? THEN ? ELSE assignee END,
      version=version+1 WHERE owner=? OR assignee=?`)
      .run(from, to, from, to, from, from)
    this.db.prepare("DELETE FROM members WHERE name=?").run(from)
  }

  private requireFamilyMember(name: string) {
    check(this.db.prepare("SELECT 1 FROM members WHERE name=? AND name NOT IN (SELECT name FROM owner_profile)").get(name))
  }

  renameMember(name: string, newName: string) {
    check(!userProblem(newName), "name")
    this.transaction(() => {
      this.requireFamilyMember(name)
      const raw = this.credential(name)
      // The whole record is the session version. A round-trip rename must not revive an old session.
      const credential = raw === null ? null : JSON.stringify({ ...JSON.parse(raw), user: newName, revision: randomUUID() })
      check(this.db.prepare("INSERT OR IGNORE INTO members(name, credential) VALUES (?,?)").run(newName, credential).changes)
      this.moveEntries(name, newName)
    })
  }

  deleteMember(name: string) {
    this.transaction(() => {
      this.requireFamilyMember(name)
      this.db.prepare("DELETE FROM items WHERE owner=?").run(name)
      this.db.prepare("UPDATE items SET assignee='', version=version+1 WHERE assignee=?").run(name)
      this.db.prepare("DELETE FROM members WHERE name=?").run(name)
    })
  }

  accounts(): Account[] {
    return this.db.prepare(`SELECT name, credential IS NOT NULL AS active,
      name IN (SELECT name FROM owner_profile) AS owner FROM members ORDER BY name`)
      .all().map(row => row.owner
        ? { name: String(row.name), active: true, owner: true }
        : { name: String(row.name), active: !!row.active })
  }

  // The CLI upserts. Web actions are conditional so a stale form cannot overwrite another account.
  async setMember(name: string, password: string | null, action: "create" | "reset" | "restore" | "cli" = "cli") {
    const nameIssue = userProblem(name)
    const issue = nameIssue ?? (password === null ? null : passwordProblem(password, name))
    if (issue) {
      if (action !== "cli") throw new InvalidChange(nameIssue ? "name" : "password")
      throw new CredentialError(issue)
    }
    if (password === null) {
      const result = this.db.prepare("UPDATE members SET credential=NULL WHERE name=?").run(name)
      if (!result.changes) throw new CredentialError("Unknown household member")
      return
    }
    const record = await hashCredential(name, password)
    const encoded = JSON.stringify(record)
    if (action === "create") {
      check(this.db.prepare("INSERT OR IGNORE INTO members VALUES (?,?)").run(name, encoded).changes)
      return
    }
    if (action !== "cli") {
      const condition = action === "restore" ? "credential IS NULL" : "credential IS NOT NULL"
      check(this.db.prepare("UPDATE members SET credential=? WHERE name=? AND " + condition).run(encoded, name).changes)
      return
    }
    const result = this.db.prepare(`INSERT INTO members VALUES (?,?)
      ON CONFLICT(name) DO UPDATE SET credential=excluded.credential`).run(name, encoded)
    if (!result.changes) throw new CredentialError("The home owner uses the AnteikuNET login")
  }
  members() {
    return this.db.prepare(`SELECT name FROM members WHERE credential IS NOT NULL
      OR name IN (SELECT name FROM owner_profile) ORDER BY name`)
      .all().map(row => String(row.name))
  }
  credential(user: string) {
    const raw = this.db.prepare("SELECT credential FROM members WHERE name=?").get(user)?.credential
    return typeof raw === "string" ? raw : null
  }
  async authenticate(user: string, password: string) {
    const raw = this.credential(user)
    const state = parseRecord(raw && JSON.parse(raw))
    const key = await derive(password, state.ok ? state.salt : Buffer.alloc(16), state.ok ? state.record : SCRYPT)
    return state.ok && timingSafeEqual(key, state.key) && raw === this.credential(user) ? raw : null
  }

  counts(now: string): Counts {
    // Only totals for shared content leave this query, even for signed-in members.
    const row = this.db.prepare(`SELECT
      count(*) FILTER (WHERE kind='event' AND end>?) AS events,
      count(*) FILTER (WHERE kind='notice' AND (end='' OR end>?)) AS notices,
      count(*) FILTER (WHERE kind='task' AND done=0) AS tasks
      FROM items WHERE audience IN ('family','lan')`).get(now, now)!
    return { events: Number(row.events), notices: Number(row.notices), tasks: Number(row.tasks) }
  }

  items(user: string, now = wallTime(new Date())): Item[] {
    const rows = this.db.prepare(`SELECT * FROM items WHERE
      (audience='lan' OR owner=? OR (?<>'' AND audience IN ('family','busy')))
      AND (kind<>'notice' OR end='' OR end>?) ORDER BY start, rowid DESC`).all(user, user, now)
    return rows.map(row => {
      const item = row as unknown as Item
      // A visitor never receives member names. A busy interval never ships its title.
      if (!user) item.owner = ""
      if (item.audience === "busy" && item.owner !== user) item.title = ""
      return item
    })
  }

  change(user: string, input: Input, now = wallTime(new Date())) {
    const { action, id, version } = input
    const members = this.members()
    check(members.includes(user))
    if (action === "create") {
      const item = fields(input, members, now)
      this.db.prepare(`INSERT INTO items (id,owner,title,kind,audience,start,end,assignee,repeat)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(randomUUID(), user, item.title, item.kind, item.audience,
          item.start, item.end, item.assignee, item.repeat)
      return
    }
    check(typeof id === "string" && typeof version === "number")
    const item = this.db.prepare("SELECT * FROM items WHERE id=? AND version=?").get(id, version) as unknown as Item | undefined
    check(item)
    if (action === "delete" || action === "edit") {
      check(item.owner === user)
      if (action === "delete") {
        this.db.prepare("DELETE FROM items WHERE id=?").run(id)
        return
      }
      check(input.kind === item.kind)
      Object.assign(item, fields(input, members, now))
    } else if (item.kind === "shopping") {
      check(action === "toggle")
      item.done = item.done ? 0 : 1
    } else {
      check(item.kind === "task")
      if (action === "claim") {
        check(!item.done && !item.assignee)
        item.assignee = user
      } else {
        check(action === "toggle" && (!item.assignee || item.assignee === user || item.owner === user))
        if (!item.done && item.repeat !== "once") {
          const next = new Date(item.start + "T12:00")
          next.setDate(next.getDate() + (item.repeat === "weekly" ? 7 : 1))
          item.start = wallTime(next).slice(0, 10)
        } else item.done = item.done ? 0 : 1
      }
    }
    this.db.prepare(`UPDATE items SET version=version+1, title=?, audience=?, start=?, end=?,
      assignee=?, repeat=?, done=? WHERE id=?`).run(item.title, item.audience, item.start, item.end,
        item.assignee, item.repeat, item.done, id)
  }
}
