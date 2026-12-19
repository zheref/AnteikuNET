import { constants, closeSync, fstatSync, openSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { wallTime, type Item } from "./household.mts"

export interface Mirror {
  updated: string
  items: Item[]
}

interface Entry { title: string; start: number; end: number; allDay: boolean }

// Only the companion on this Mac writes snapshots. Never accept a user-provided path or URL.
export function readMirror(base: string, now = Date.now()): Mirror | null {
  let fd
  try {
    fd = openSync(join(base, "kazoku", "calendar.json"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const info = fstatSync(fd)
    if (!info.isFile() || info.uid !== process.getuid?.() || info.mode & 0o077 || info.size > 2_000_000) return null
    const { timestamp, events } = JSON.parse(readFileSync(fd, "utf8"))
    if (!Number.isSafeInteger(timestamp) || timestamp > now || now - timestamp > 300_000 ||
        !Array.isArray(events) || events.length > 5000) return null
    const items = events.map(({ title, start, end, allDay }: Entry, index): Item => {
      if (typeof title !== "string" || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
          end < start || typeof allDay !== "boolean") throw new Error("Invalid snapshot")
      return {
        id: "apple-" + index, kind: "event", mirrored: true, allDay, title: title.slice(0, 480),
        start: wallTime(new Date(start)), end: wallTime(new Date(end)), owner: "", audience: "family",
        done: 0, version: 0, assignee: "", repeat: "once",
      }
    }).filter(i => i.end > wallTime(new Date(now)))
    return { updated: new Date(timestamp).toISOString(), items }
  } catch {
    return null
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}
