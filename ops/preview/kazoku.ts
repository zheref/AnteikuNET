import { randomUUID } from "node:crypto"
import type { IncomingMessage, ServerResponse } from "node:http"
import type { Board, Item } from "../intranet/household.mts"

// One disposable demo per Gatsby process. No account files, cookies, calendar
// reads, production API calls or disk storage. Only import the wire types above.
const user = "Luz"
const members = [user, "Sam"]
const local = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"])
function allowed(req: IncomingMessage) {
  const { host, origin } = req.headers
  if (!local.has(req.socket.remoteAddress ?? "") || !host ||
      !/^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/.test(host)) return false
  if (Object.keys(req.headers).some(k => k.startsWith("x-forwarded-") || k === "forwarded" || k === "x-real-ip")) return false
  if (!origin) return req.method === "GET"
  return origin === "http://" + host || origin === "https://" + host
}

function wallTime(date: Date) {
  return new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

function sample(): Item[] {
  const now = new Date()
  const today = wallTime(now).slice(0, 10)
  now.setDate(now.getDate() + 1)
  const tomorrow = wallTime(now).slice(0, 10)
  const base = { version: 1, audience: "family", owner: user, start: "", end: "", repeat: "once", assignee: "", done: 0 } as const
  return [
    { ...base, id: "1", kind: "event", title: "Piano lesson", mirrored: true, owner: "", start: tomorrow + "T15:00", end: tomorrow + "T16:00" },
    { ...base, id: "2", kind: "event", title: "Family dinner", start: tomorrow + "T18:00", end: tomorrow + "T19:00" },
    { ...base, id: "3", kind: "task", title: "Pick up groceries", start: today },
    { ...base, id: "4", kind: "shopping", title: "Coffee beans" },
    { ...base, id: "5", kind: "shopping", title: "Oat milk", owner: "Sam" },
    { ...base, id: "6", kind: "notice", title: "Please put the recycling out tonight.", owner: "Sam" },
    { ...base, id: "7", kind: "notice", title: "Grandma is visiting on Sunday." },
  ]
}

type Input = Record<string, unknown>
async function read(req: IncomingMessage): Promise<Input> {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") throw new Error()
  let json = ""
  req.setEncoding("utf8")
  for await (const chunk of req) {
    json += chunk
    if (json.length > 8192) throw new Error()
  }
  const data = JSON.parse(json)
  if (!data || typeof data !== "object" || Array.isArray(data) || "password" in data) throw new Error()
  return data
}

// Keep only item fields. The preview never accepts identity or owner changes.
function change(items: Item[], input: Input, now: string): boolean {
  const { action, kind, title } = input
  const item = items.find(i => i.id === input.id && i.version === input.version)
  if (action !== "create" && (!item || item.mirrored)) return false
  if (action === "create" || action === "edit") {
    if (typeof title !== "string" || !title.trim() || title.length > 240 ||
        (kind !== "event" && kind !== "notice" && kind !== "task" && kind !== "shopping")) return false
    if (action === "edit" && (item?.owner !== user || item.kind !== kind)) return false
    if (action === "create" && items.length >= 200) return false
    const { start, end, repeat, assignee, audience } = input
    const entry: Item = {
      id: action === "create" ? randomUUID() : item!.id, version: action === "create" ? 1 : item!.version + 1,
      owner: user, title: title.trim(), kind, done: action === "create" ? 0 : item!.done,
      audience: audience === "private" || audience === "busy" || audience === "lan" ? audience : "family",
      start: typeof start === "string" ? start : "", end: typeof end === "string" ? end : "",
      repeat: repeat === "daily" || repeat === "weekly" ? repeat : "once",
      assignee: typeof assignee === "string" && members.includes(assignee) ? assignee : "",
    }
    if (kind === "event" && (!Number.isFinite(Date.parse(entry.start)) || !Number.isFinite(Date.parse(entry.end)) || entry.end <= entry.start)) return false
    if (kind === "task" && !Number.isFinite(Date.parse(entry.start))) return false
    if (kind === "notice" && entry.end && (!Number.isFinite(Date.parse(entry.end)) || entry.end <= now)) return false
    if (action === "create") items.push(entry)
    else Object.assign(item!, entry)
    return true
  }
  if (!item) return false
  if (action === "delete" && item.owner === user) items.splice(items.indexOf(item), 1)
  else if (action === "claim" && item.kind === "task" && !item.assignee) item.assignee = user
  else if (action === "toggle" && (item.kind === "shopping" || item.kind === "task")) {
    if (item.kind === "task" && item.repeat !== "once") {
      const next = new Date(item.start + "T12:00")
      next.setDate(next.getDate() + (item.repeat === "weekly" ? 7 : 1))
      item.start = wallTime(next).slice(0, 10)
    } else item.done = item.done ? 0 : 1
  } else return false
  item.version++
  return true
}

export function createPreview() {
  let items = sample()
  const csrf = randomUUID()
  return async (req: IncomingMessage, res: ServerResponse) => {
    const reply = (status: number, value: object = {}) => {
      res.writeHead(status, { "Cache-Control": "no-store", "Content-Type": "application/json" })
      res.end(JSON.stringify(value))
    }
    if (!allowed(req)) return reply(403)
    const now = wallTime(new Date())
    const path = req.url?.split("?")[0]
    items = items.filter(i => i.kind !== "notice" || !i.end || i.end > now)
    if (path === "/counts" && req.method === "GET") {
      return reply(200, {
        preview: true,
        notices: items.filter(i => i.kind === "notice").length,
        tasks: items.filter(i => i.kind === "task" && !i.done).length,
        events: items.filter(i => i.kind === "event" && i.end > now && (i.audience === "family" || i.audience === "lan")).length,
      })
    }
    if (path !== "/" && path !== "/admin") return reply(404)
    if (req.method === "POST") {
      const body = await read(req).catch(() => null)
      if (!body) return reply(400)
      if (path === "/admin") {
        if (body.action === "logout") return reply(200)
        if (body.action !== "preview") return reply(403)
        return reply(200, { preview: true, csrf, accounts: members.map(name => ({ name, active: true })), expires: Date.now() + 600000 })
      }
      if (req.headers["x-csrf-token"] !== csrf) return reply(403)
      if (body.action === "logout") items = sample()
      else if (!change(items, body, now)) return reply(409)
    } else if (req.method !== "GET" || path !== "/") return reply(405)
    const board: Board = { user, members, items, now, today: now.slice(0, 10), zone: Intl.DateTimeFormat().resolvedOptions().timeZone, csrf }
    reply(200, { ...board, preview: true })
  }
}
