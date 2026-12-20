import { constants, closeSync, fstatSync, lstatSync, openSync, readFileSync } from "node:fs"
import { createConnection } from "node:net"
import { join } from "node:path"
import { CALENDAR_FRESH_MS, calendarWindow, wallTime, type Household, type Item } from "./household.mts"

export interface Mirror {
  updated: string
  items: Item[]
  stale: boolean
  expired: boolean
}

interface Entry { title: string; start: number; end: number; allDay: boolean }

function privateJSON(file: string, maxBytes: number) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = fstatSync(fd)
    if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o7777) !== 0o600 || info.size > maxBytes) {
      throw new Error("Invalid calendar file")
    }
    return JSON.parse(readFileSync(fd, "utf8"))
  } finally {
    closeSync(fd)
  }
}

// Only the companion on this Mac writes snapshots. Never accept a user-provided path or URL.
export function readMirror(base: string, retention: ReturnType<Household["calendarRetention"]>, now = Date.now()): Mirror | null {
  try {
    const dir = join(base, "kazoku")
    const folder = lstatSync(dir)
    if (!folder.isDirectory() || folder.uid !== process.getuid?.() || (folder.mode & 0o7777) !== 0o700) return null
    const { timestamp, events } = privateJSON(join(dir, "calendar.json"), 2_000_000)
    if (!Number.isSafeInteger(timestamp) || timestamp <= 0 || timestamp > now ||
        !Array.isArray(events) || events.length > 5000) return null
    const expired = timestamp < retention.cutoff || now - timestamp > calendarWindow(retention.hours)
    const stale = !expired && now - timestamp > CALENDAR_FRESH_MS
    const items = expired ? [] : events.map(({ title, start, end, allDay }: Entry, index): Item => {
      if (typeof title !== "string" || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
          end < start || typeof allDay !== "boolean") throw new Error("Invalid snapshot")
      return {
        id: "apple-" + index, kind: "event", mirrored: true, allDay, title: title.slice(0, 480),
        start: wallTime(new Date(start)), end: wallTime(new Date(end)), owner: "", audience: "family",
        done: 0, version: 0, assignee: "", repeat: "once",
      }
    }).filter(i => i.end > wallTime(new Date(now)))
    // The companion revokes this marker first. Check it last so a stop or a
    // change of selection during a read cannot authorize an older snapshot.
    const consent = privateJSON(join(dir, "calendar-share.json"), 256)
    if (consent.timestamp !== timestamp) return null
    return { updated: new Date(timestamp).toISOString(), items, stale, expired }
  } catch {
    return null
  }
}

export interface CalendarPickerState {
  revision: string
  calendars: { id: number; label: string; selected: boolean }[]
  missing: number
  sharing: boolean
  authorized: boolean
  synced: boolean
  cleanupPending?: boolean
}

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const MAX_CALENDARS = 500

// The browser refers only to positions in a specific picker revision. Never
// forward arbitrary fields (including credentials or native calendar IDs).
function command(body: Record<string, unknown>) {
  const { action, revision, ids } = body
  const fields = Object.keys(body).length
  if (action === "list" && fields === 1) return { action }
  if (typeof revision !== "string" || !UUID.test(revision)) return null
  if (action === "stop" && fields === 2) return { action, revision }
  if (action === "share" && fields === 3 && Array.isArray(ids) &&
      ids.length > 0 && ids.length <= MAX_CALENDARS && new Set(ids).size === ids.length &&
      ids.every(id => Number.isInteger(id) && id >= 0 && id < MAX_CALENDARS)) return { action, revision, ids }
  return null
}

const failed = { status: 503, body: { error: "failed" } }
const offline = { status: 503, body: { error: "offline" } }

function pickerReply(bytes: Buffer) {
  if (!bytes.length || bytes.indexOf(10) !== bytes.length - 1) return failed
  try {
    const { error, revision, calendars, missing, sharing, authorized, synced, cleanupPending } =
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
    if (error !== undefined) {
      if (error === "stale") return { status: 409, body: { error } }
      if (error === "invalid") return { status: 422, body: { error } }
      if (error === "permission" || error === "busy") return { status: 503, body: { error } }
      return failed
    }
    if (typeof revision !== "string" || !UUID.test(revision) || !Array.isArray(calendars) ||
        calendars.length > MAX_CALENDARS || !Number.isSafeInteger(missing) || missing < 0 ||
        (cleanupPending !== undefined && typeof cleanupPending !== "boolean") ||
        typeof sharing !== "boolean" || typeof authorized !== "boolean" || typeof synced !== "boolean") return failed
    const rows = calendars.map(({ id, label, selected }, index) => {
      if (id !== index || typeof label !== "string" || !label || label.length > 512 ||
          typeof selected !== "boolean") throw new Error("Invalid calendar")
      return { id, label, selected }
    })
    const body: CalendarPickerState = { revision, calendars: rows, missing, sharing, authorized, synced }
    if (cleanupPending !== undefined) body.cleanupPending = cleanupPending
    return { status: 200, body }
  } catch {
    return failed
  }
}

// One bounded exchange with the running Studio companion. Use lstat to reject
// symlinks and refuse paths that would be truncated by macOS sockaddr_un.
export async function calendarPicker(base: string, body: Record<string, unknown>) {
  const request = command(body)
  if (!request) return { status: 422, body: { error: "invalid" } }
  const dir = join(base, "kazoku")
  const path = join(dir, "calendar.sock")
  try {
    const folder = lstatSync(dir)
    const uid = process.getuid?.()
    if (!folder.isDirectory() || folder.uid !== uid || (folder.mode & 0o7777) !== 0o700 ||
        Buffer.byteLength(path) >= 104) return offline
    const endpoint = lstatSync(path)
    if (!endpoint.isSocket() || endpoint.uid !== uid || (endpoint.mode & 0o7777) !== 0o600) return offline

    const socket = createConnection({ path })
    const timer = setTimeout(() => socket.destroy(new Error("Calendar timeout")), 4000)
    try {
      socket.write(JSON.stringify(request) + "\n")
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of socket) {
        size += chunk.length
        if (size > 2_000_000) return failed
        chunks.push(chunk)
      }
      return pickerReply(Buffer.concat(chunks))
    } finally {
      clearTimeout(timer)
      socket.destroy()
    }
  } catch {
    return offline
  }
}
