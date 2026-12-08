import servicesData from "../../data/services.json"
import {
  displayAddress,
  groupServices,
  isImageIcon,
  parseServices,
  resolveAddress,
  slugify,
} from "../../lib/services"

const entry = (over: Record<string, unknown> = {}) => ({
  name: "Plex",
  icon: "🎬",
  address: "http://{host}:32400/web",
  description: "Media server",
  ...over,
})

describe("parseServices", () => {
  test("the repository data file parses (AC-6: the build reads it)", () => {
    const services = parseServices(servicesData)
    expect(services.length).toBeGreaterThan(0)
    for (const s of services) {
      expect(s.name).not.toBe("")
      expect(s.address).toMatch(/^https?:\/\//)
    }
  })

  test("returns typed entries in file order with trimmed fields and stable ids", () => {
    const services = parseServices({
      services: [entry({ name: "  Plex  ", group: " Media " }), entry({ name: "Home Assistant", group: undefined })],
    })
    expect(services.map(s => s.id)).toEqual(["plex", "home-assistant"])
    expect(services[0]).toEqual({
      id: "plex",
      name: "Plex",
      icon: "🎬",
      address: "http://{host}:32400/web",
      description: "Media server",
      group: "Media",
    })
    expect(services[1]).not.toHaveProperty("group")
  })

  test("a new entry becomes a new service with no code change (AC-6)", () => {
    const before = parseServices({ services: [entry()] })
    const after = parseServices({ services: [entry(), entry({ name: "Grafana", address: "http://{host}:3000" })] })
    expect(after).toHaveLength(before.length + 1)
    expect(after[1].name).toBe("Grafana")
  })

  test("de-duplicates ids for repeated or unsluggable names", () => {
    const services = parseServices({ services: [entry(), entry(), entry({ name: "☕" }), entry({ name: "☕" })] })
    expect(services.map(s => s.id)).toEqual(["plex", "plex-2", "service-3", "service-4"])
  })

  test.each([
    [null, /"services" array/],
    [{ services: "x" }, /"services" array/],
    [{ services: [42] }, /services\[0\] must be an object/],
    [{ services: [entry({ name: "" })] }, /services\[0\]\.name/],
    [{ services: [entry({ icon: 3 })] }, /services\[0\]\.icon/],
    [{ services: [entry({ description: "  " })] }, /services\[0\]\.description/],
    [{ services: [entry({ group: "" })] }, /services\[0\]\.group/],
    [{ services: [entry({ address: "ftp://x" })] }, /must start with http/],
  ])("refuses malformed data %#", (raw, message) => {
    expect(() => parseServices(raw)).toThrow(message)
  })
})

describe("resolveAddress", () => {
  test("leaves an absolute address alone", () => {
    expect(resolveAddress("http://192.168.1.20:8080/", null)).toBe("http://192.168.1.20:8080/")
  })
  test("waits for the host before resolving the token", () => {
    expect(resolveAddress("http://{host}:8080/", null)).toBeNull()
  })
  test("substitutes the page's host", () => {
    expect(resolveAddress("http://{host}:8080/", "192.168.1.20")).toBe("http://192.168.1.20:8080/")
  })
  test("brackets an IPv6 host", () => {
    expect(resolveAddress("http://{host}:8080/", "fe80::1")).toBe("http://[fe80::1]:8080/")
    expect(resolveAddress("http://{host}/", "[::1]")).toBe("http://[::1]/")
  })
})

test("displayAddress drops the scheme and the trailing slash", () => {
  expect(displayAddress("http://192.168.1.20:8080/")).toBe("192.168.1.20:8080")
  expect(displayAddress("https://host/path")).toBe("host/path")
})

test("groupServices keeps first-seen order and an ungrouped bucket", () => {
  const services = parseServices({
    services: [entry({ name: "A", group: "One" }), entry({ name: "B" }), entry({ name: "C", group: "One" })],
  })
  const groups = groupServices(services)
  expect(groups.map(g => [g.name, g.services.map(s => s.name)])).toEqual([
    ["One", ["A", "C"]],
    [null, ["B"]],
  ])
})

test("isImageIcon tells paths from glyphs", () => {
  expect(isImageIcon("/icons/plex.svg")).toBe(true)
  expect(isImageIcon("https://x/y.png")).toBe(true)
  expect(isImageIcon("🎬")).toBe(false)
})

test("slugify", () => {
  expect(slugify("Home Assistant!")).toBe("home-assistant")
  expect(slugify("☕")).toBe("")
})
