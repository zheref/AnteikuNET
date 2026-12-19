import { randomUUID, timingSafeEqual } from "node:crypto"
import { closeSync, existsSync, lstatSync, mkdirSync, openSync } from "node:fs"
import { join } from "node:path"
import { CredentialError, derive, hashCredential, parseRecord, passwordProblem, SCRYPT, userProblem } from "./auth.mts"

export type Kind = "event" | "task" | "notice"
export type Audience = "private" | "busy" | "family" | "lan"
export interface Item {
  id: string
  version: number
  kind: Kind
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
  members: string[]
  csrf: string
  items: Item[]
  zone: string
  today: string
}
type Input = Record<string, unknown>
export class InvalidChange extends Error {}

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
  check(kind === "event" || kind === "task" || kind === "notice")
  const audience = input.audience ?? (kind === "event" ? "private" : "family")
  check(audience === "family" || (audience === "lan" && kind !== "task") ||
    (kind === "event" && (audience === "private" || audience === "busy")))
  const start = kind === "notice" ? "" : dateField(input.start, "start", kind === "task")
  const end = kind === "event" || (kind === "notice" && input.end) ? dateField(input.end, "end") : ""
  if (kind === "event") check(end > start, "end")
  if (kind === "notice" && end) check(end > now, "end")
  const assignee = kind === "task" ? input.assignee ?? "" : ""
  const repeat = kind === "task" ? input.repeat ?? "once" : "once"
  check(typeof assignee === "string" && (!assignee || members.includes(assignee)), "assignee")
  check(repeat === "once" || repeat === "daily" || repeat === "weekly")
  return { title: title.trim(), kind, audience, start, end, assignee, repeat }
}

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

  // Only invoked from the local CLI. A reset preserves the member's existing identity.
  async setMember(name: string, password: string | null) {
    const issue = userProblem(name) ?? (password === null ? null : passwordProblem(password, name))
    if (issue) throw new CredentialError(issue)
    if (password === null) {
      const result = this.db.prepare("UPDATE members SET credential=NULL WHERE name=?").run(name)
      if (!result.changes) throw new CredentialError("Unknown household member")
      return
    }
    const record = await hashCredential(name, password)
    this.db.prepare(`INSERT INTO members VALUES (?,?)
      ON CONFLICT(name) DO UPDATE SET credential=excluded.credential`).run(name, JSON.stringify(record))
  }
  members() {
    return this.db.prepare("SELECT name FROM members WHERE credential IS NOT NULL ORDER BY name")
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
