/**
 * The collection's data model (ANT#1 "Key entities": Service). Entries come
 * from src/data/services.json at build time; this module validates them so a
 * malformed entry fails the build instead of rendering a broken card.
 */
export interface Service {
  /** Stable id derived from the name, unique across the collection. */
  id: string
  name: string
  /**
   * A site path to an image (starts with "/", e.g. an SVG under static/icons/),
   * an absolute http(s) image URL, or, discouraged, an emoji or short glyph.
   */
  icon: string
  /** Full URL including port; may contain the {host} token. */
  address: string
  description: string
  group?: string
}

export interface ServiceGroup {
  /** Unique across the collection; safe as a DOM id and a React key. */
  id: string
  name: string | null
  services: Service[]
}

export const HOST_TOKEN = "{host}"

const REQUIRED_FIELDS = ["name", "icon", "address", "description"] as const

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** True when the address parses as a URL once {host} stands for a real host. */
function isValidAddress(address: string): boolean {
  try {
    const url = new URL(address.split(HOST_TOKEN).join("example.invalid"))
    return url.hostname !== "" && !/\s/.test(address)
  } catch {
    return false
  }
}

/** Validate the raw data file and return typed services, in file order. */
export function parseServices(raw: unknown): Service[] {
  if (!isRecord(raw) || !Array.isArray(raw.services)) {
    throw new Error('services data must be an object with a "services" array')
  }
  const seen = new Set<string>()
  return raw.services.map((entry: unknown, index: number) => {
    if (!isRecord(entry)) {
      throw new Error(`services[${index}] must be an object`)
    }
    for (const field of REQUIRED_FIELDS) {
      const value = entry[field]
      if (typeof value !== "string" || value.trim() === "") {
        throw new Error(`services[${index}].${field} must be a non-empty string`)
      }
    }
    if (entry.group !== undefined && (typeof entry.group !== "string" || entry.group.trim() === "")) {
      throw new Error(`services[${index}].group must be a non-empty string when present`)
    }
    const address = (entry.address as string).trim()
    if (!/^https?:\/\//i.test(address)) {
      throw new Error(`services[${index}].address must start with http:// or https://`)
    }
    if (!isValidAddress(address)) {
      throw new Error(`services[${index}].address is not a valid URL`)
    }
    const name = (entry.name as string).trim()
    let id = slugify(name) || `service-${index + 1}`
    for (let n = 2; seen.has(id); n++) id = `${slugify(name) || "service"}-${n}`
    seen.add(id)
    return {
      id,
      name,
      icon: (entry.icon as string).trim(),
      address,
      description: (entry.description as string).trim(),
      ...(typeof entry.group === "string" ? { group: entry.group.trim() } : {}),
    }
  })
}

/** Replace the {host} token with the host the page was opened on. */
export function resolveAddress(address: string, hostname: string | null): string | null {
  if (!address.includes(HOST_TOKEN)) return address
  if (!hostname) return null
  const host = hostname.includes(":") && !hostname.startsWith("[") ? `[${hostname}]` : hostname
  return address.split(HOST_TOKEN).join(host)
}

/** A readable form of the address: scheme dropped, trailing slash dropped. */
export function displayAddress(address: string): string {
  return address.replace(/^https?:\/\//i, "").replace(/\/$/, "")
}

/**
 * Group services by their optional group, keeping first-seen order. Each group
 * gets a unique id, de-duplicated the way parseServices de-duplicates service
 * ids, so names that slugify alike ("Media", "media", two emoji) never share one.
 */
export function groupServices(services: Service[]): ServiceGroup[] {
  const groups: ServiceGroup[] = []
  const byName = new Map<string | null, ServiceGroup>()
  const ids = new Set<string>()
  for (const service of services) {
    const key = service.group ?? null
    let group = byName.get(key)
    if (!group) {
      const stem = key === null ? "group-ungrouped" : `group-${slugify(key) || "unnamed"}`
      let id = stem
      for (let n = 2; ids.has(id); n++) id = `${stem}-${n}`
      ids.add(id)
      group = { id, name: key, services: [] }
      byName.set(key, group)
      groups.push(group)
    }
    group.services.push(service)
  }
  return groups
}

/** True when the icon names an image (a site path or an http(s) URL) rather than a glyph. */
export function isImageIcon(icon: string): boolean {
  return icon.startsWith("/") || /^https?:\/\//i.test(icon)
}
