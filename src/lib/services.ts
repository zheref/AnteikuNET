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
  /**
   * Full URL including port; may contain the {host} token. Null only for an
   * inactive entry that names no address.
   */
  address: string | null
  description: string
  descriptionEs?: string
  /**
   * Optional URL the card opens instead of its address, e.g. "exp://{host}:8083"
   * so Expo Go opens directly. May contain {host}. The address stays the HTTP
   * URL used for the port and the reachability check.
   */
  launch?: string
  /**
   * Optional http(s) URL the LAN status check asks instead of the address, for
   * a service whose own pages refuse requests from other sites. May contain
   * {host}. Never linked or shown.
   */
  health?: string
  wan?: string
  group?: string
  /**
   * The TCP port the service listens on: read from the address (80/443 when
   * it names none), or the data's own "port" for an entry with no address.
   * Null only for an entry that has no web service at all.
   */
  port: number | null
  /**
   * False for a catalog entry that is not served on the intranet yet: it is
   * listed, but never linked and never status-checked. Defaults to true.
   */
  active: boolean
}

export interface ServiceGroup {
  /** Unique across the collection; safe as a DOM id and a React key. */
  id: string
  name: string | null
  services: Service[]
}

export const HOST_TOKEN = "{host}"

const REQUIRED_FIELDS = ["name", "icon", "description"] as const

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

const LAUNCH_SCHEMES = ["exp:", "http:", "https:"]

/** True when a launch URL uses an allowed scheme and parses once {host} stands for a real host. */
export function isValidLaunch(launch: string): boolean {
  if (launch.trim() === "" || /\s/.test(launch)) return false
  if (!/^(exp|https?):\/\//i.test(launch)) return false
  try {
    const url = new URL(launch.split(HOST_TOKEN).join("example.invalid"))
    return LAUNCH_SCHEMES.includes(url.protocol.toLowerCase()) && url.hostname !== ""
  } catch {
    return false
  }
}

/** True when a health URL is http(s), has no whitespace or credentials, and parses once {host} stands for a real host. */
function isValidHealth(health: string): boolean {
  if (!/^https?:\/\//i.test(health) || !isValidAddress(health)) return false
  const url = new URL(health.split(HOST_TOKEN).join("example.invalid"))
  return url.username === "" && url.password === ""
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
    if (entry.active !== undefined && typeof entry.active !== "boolean") {
      throw new Error(`services[${index}].active must be true or false when present`)
    }
    if (entry.descriptionEs !== undefined && (typeof entry.descriptionEs !== "string" || !entry.descriptionEs.trim())) {
      throw new Error(`services[${index}].descriptionEs must be a non-empty string`)
    }
    if (entry.wan !== undefined) {
      const wan = entry.wan
      if (typeof wan !== "string" || !wan.startsWith("https://") || !isValidAddress(wan) ||
          wan.includes(HOST_TOKEN) || new URL(wan).username || new URL(wan).password) {
        throw new Error(`services[${index}].wan must be a public HTTPS URL`)
      }
    }
    let launch: string | undefined
    if (entry.launch !== undefined) {
      if (typeof entry.launch !== "string" || entry.launch.trim() === "") {
        throw new Error(`services[${index}].launch must be a non-empty string when present`)
      }
      launch = entry.launch
      if (/\s/.test(launch)) {
        throw new Error(`services[${index}].launch is not a valid URL`)
      }
      if (!/^(exp|https?):\/\//i.test(launch)) {
        throw new Error(`services[${index}].launch must start with exp://, http:// or https://`)
      }
      if (!isValidLaunch(launch)) {
        throw new Error(`services[${index}].launch is not a valid URL`)
      }
    }
    if (entry.health !== undefined && (typeof entry.health !== "string" || !isValidHealth(entry.health))) {
      throw new Error(`services[${index}].health must be an http(s) URL without credentials or whitespace when present`)
    }
    const active = entry.active !== false
    let address: string | null = null
    if (entry.address !== undefined || active) {
      if (typeof entry.address !== "string" || entry.address.trim() === "") {
        throw new Error(
          active
            ? `services[${index}].address must be a non-empty string`
            : `services[${index}].address must be a non-empty string when present`,
        )
      }
      address = entry.address.trim()
      if (!/^https?:\/\//i.test(address)) {
        throw new Error(`services[${index}].address must start with http:// or https://`)
      }
      if (!isValidAddress(address)) {
        throw new Error(`services[${index}].address is not a valid URL`)
      }
    }
    if (
      entry.port !== undefined &&
      (typeof entry.port !== "number" || !Number.isInteger(entry.port) || entry.port < 1 || entry.port > 65535)
    ) {
      throw new Error(`services[${index}].port must be an integer from 1 to 65535 when present`)
    }
    const declaredPort = entry.port as number | undefined
    const addressPort = address === null ? null : portOf(address)
    if (declaredPort !== undefined && addressPort !== null && declaredPort !== addressPort) {
      throw new Error(`services[${index}].port ${declaredPort} disagrees with its address port ${addressPort}`)
    }
    const port = addressPort ?? declaredPort ?? null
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
      ...(typeof entry.descriptionEs === "string" ? { descriptionEs: entry.descriptionEs.trim() } : {}),
      ...(typeof entry.wan === "string" ? { wan: entry.wan } : {}),
      ...(launch !== undefined ? { launch } : {}),
      ...(typeof entry.health === "string" ? { health: entry.health } : {}),
      ...(typeof entry.group === "string" ? { group: entry.group.trim() } : {}),
      port,
      active,
    }
  })
}

/**
 * The port an http(s) address points at: the explicit one, else the scheme's
 * default (80 or 443). The host may be the {host} token or an IPv6 literal,
 * and may follow userinfo ("user:pass@"), whose colon is not a port.
 */
export function portOf(address: string): number {
  const match = /^(https?):\/\/(?:[^/?#@]*@)?(?:\[[^\]]*\]|[^/:?#]*)(?::(\d+))?/i.exec(address)
  if (!match) throw new Error(`not an http(s) address: ${address}`)
  if (match[2] !== undefined) return Number(match[2])
  return match[1].toLowerCase() === "https" ? 443 : 80
}

/** The card's port label: "Port 4777", or "No web port" for an entry with none. */
export function portLabel(service: Pick<Service, "port">): string {
  return service.port === null ? "No web port" : `Port ${service.port}`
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

/** Cards and search share the same address, even before the host is known. */
export function shownAddress(service: Service, href: string | null): string | null {
  const address = service.active ? (href ?? service.address) : service.address
  return address ? displayAddress(address.split(HOST_TOKEN).join("…")) : null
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
