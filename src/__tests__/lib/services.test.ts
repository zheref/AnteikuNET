import servicesData from "../../data/services.json"
import {
  displayAddress,
  groupServices,
  isImageIcon,
  parseServices,
  portLabel,
  portOf,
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
      if (s.active) expect(s.address).toMatch(/^https?:\/\//)
    }
  })

  test("the repository data file lists the served catalog products as active, the rest as not served", () => {
    const services = parseServices(servicesData)
    const byName = Object.fromEntries(services.map(s => [s.name, s]))
    expect(services.some(s => /^Example /.test(s.name))).toBe(false)
    expect(byName.AnteikuNET).toBeUndefined()
    // watchman binds one LAN address only, so its entry names that address rather than {host}.
    expect(byName.Almighty).toMatchObject({ active: true, address: "https://192.168.1.81:4778/" })
    // Alfred runs on another machine, so its entry names that machine rather than {host}.
    expect(byName.Alfred).toMatchObject({
      active: true, address: "https://192.168.1.84:8443/", health: "https://192.168.1.84:8443/up", group: "Web",
    })
    expect(services.filter(s => s.health).map(s => s.name)).toEqual(["Alfred"])
    expect(byName["GymKai"]).toMatchObject({ active: true, address: "http://{host}:3048/" })
    expect(byName["GymKai (Expo Go)"]).toMatchObject({ active: true, address: "http://{host}:8082/" })
    expect(byName["Filo"]).toMatchObject({ active: true, address: "http://{host}:3070/" })
    expect(byName["Kro Web"]).toMatchObject({ active: true, address: "http://{host}:3080/" })
    expect(byName["Ztyle"]).toMatchObject({ active: true, address: "http://{host}:3110/" })
    expect(byName["Ztyle (Expo Go)"]).toMatchObject({ active: true, address: "http://{host}:8083/" })
    expect(byName["SwiftCheats"]).toMatchObject({ active: true, address: "http://{host}:3120/" })
    expect(byName["Friday"]).toMatchObject({ active: true, address: "https://{host}:3131/" })
    // AnteikuTV is a tvOS app: listed, with no web service to link or check.
    expect(byName["AnteikuTV"]).toMatchObject({ active: false, address: null, port: null })
    expect(services.filter(s => s.active)).toHaveLength(10)
    expect(services.filter(s => !s.active).map(s => s.name)).toEqual(["AnteikuTV"])
  })

  test("every entry in the repository data file carries the port the maintainer recorded", () => {
    const ports = Object.fromEntries(parseServices(servicesData).map(s => [s.name, s.port]))
    expect(ports).toEqual({
      Almighty: 4778,
      Alfred: 8443,
      GymKai: 3048,
      "GymKai (Expo Go)": 8082,
      Filo: 3070,
      "Kro Web": 3080,
      Ztyle: 3110,
      "Ztyle (Expo Go)": 8083,
      SwiftCheats: 3120,
      AnteikuTV: null,
      Friday: 3131,
    })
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
      port: 32400,
      active: true,
    })
    expect(services[1]).not.toHaveProperty("group")
  })

  test("active defaults to true and false marks an entry not served yet", () => {
    const [plex, kro, ztyle] = parseServices({
      services: [
        entry(),
        entry({ name: "Kro", address: undefined, active: false }),
        entry({ name: "Ztyle", address: " http://{host}:3080/ ", active: false }),
      ],
    })
    expect(plex.active).toBe(true)
    expect(kro).toMatchObject({ active: false, address: null })
    expect(ztyle).toMatchObject({ active: false, address: "http://{host}:3080/" })
  })

  test("the port comes from the address, else from the stated port, else none", () => {
    const [fromAddress, stated, matching, none] = parseServices({
      services: [
        entry(),
        entry({ name: "Kro", address: undefined, port: 3080, active: false }),
        entry({ name: "Same", address: "http://{host}:3070/", port: 3070 }),
        entry({ name: "TV", address: undefined, active: false }),
      ],
    })
    expect(fromAddress.port).toBe(32400)
    expect(stated.port).toBe(3080)
    expect(matching.port).toBe(3070)
    expect(none.port).toBeNull()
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
    [{ services: [entry({ address: "http://" })] }, /is not a valid URL/],
    [{ services: [entry({ address: "http://{host}:abc/" })] }, /is not a valid URL/],
    [{ services: [entry({ address: "http://{host}:3000/ x" })] }, /is not a valid URL/],
    [{ services: [entry({ address: undefined })] }, /services\[0\]\.address must be a non-empty string$/],
    [{ services: [entry({ active: "no" })] }, /services\[0\]\.active must be true or false/],
    [{ services: [entry({ active: false, address: "" })] }, /address must be a non-empty string when present/],
    [{ services: [entry({ active: false, address: "ftp://x" })] }, /must start with http/],
    [{ services: [entry({ port: "3070" })] }, /port must be an integer from 1 to 65535/],
    [{ services: [entry({ port: 0 })] }, /port must be an integer from 1 to 65535/],
    [{ services: [entry({ port: 70000 })] }, /port must be an integer from 1 to 65535/],
    [{ services: [entry({ port: 30.5 })] }, /port must be an integer from 1 to 65535/],
    [{ services: [entry({ port: 3070 })] }, /port 3070 disagrees with its address port 32400/],
    [{ services: [entry({ active: false, address: "http://" })] }, /is not a valid URL/],
  ])("refuses malformed data %#", (raw, message) => {
    expect(() => parseServices(raw)).toThrow(message)
  })
})

describe("health", () => {
  test("is optional", () => {
    expect(parseServices({ services: [entry()] })[0]).not.toHaveProperty("health")
  })

  test.each(["https://192.168.1.20:8443/up", "http://{host}:32400/identity"])("accepts %s, leaving the address and port alone", health => {
    expect(parseServices({ services: [entry({ health })] })[0]).toMatchObject({
      health, address: "http://{host}:32400/web", port: 32400,
    })
  })

  test.each([
    "", "   ", 8443, null, "/up", "192.168.1.20:8443/up", "ftp://x/up", "exp://{host}:8443", "javascript:alert(1)",
    "https://", "https://{host}:abc/up", "https://{host}/ up", " https://{host}/up", "https://{host}/up\n",
    "https://name:secret@{host}/up", "https://name@{host}/up",
  ])("refuses %j", health => {
    expect(() => parseServices({ services: [entry({ health })] })).toThrow(/services\[0\]\.health must be an http\(s\) URL/)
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

describe("ports", () => {
  test("portOf reads the explicit port or the scheme default", () => {
    expect(portOf("http://{host}:4777/")).toBe(4777)
    expect(portOf("http://192.168.1.81:4777/x?y=1")).toBe(4777)
    expect(portOf("http://{host}/")).toBe(80)
    expect(portOf("HTTPS://host/path")).toBe(443)
    expect(portOf("http://[fe80::1]:8080/")).toBe(8080)
    expect(portOf("http://[fe80::1]/")).toBe(80)
    expect(() => portOf("ftp://x")).toThrow(/not an http/)
  })

  test("portOf skips userinfo, whose colon is not a port", () => {
    expect(portOf("http://u:p@192.168.1.81:4777/")).toBe(4777)
    expect(portOf("http://user@{host}:3048/")).toBe(3048)
    expect(portOf("https://u:p@host/")).toBe(443)
    expect(
      parseServices({ services: [entry({ address: "http://u:p@192.168.1.81:4777/", port: 4777 })] })[0].port,
    ).toBe(4777)
  })

  test("portLabel states the port in words, or says when there is none", () => {
    expect(portLabel({ port: 4777 })).toBe("Port 4777")
    expect(portLabel({ port: null })).toBe("No web port")
  })
})

test("accepts an IPv6 literal and a path", () => {
  expect(parseServices({ services: [entry({ address: "http://[fe80::1]:8080/admin" })] })[0].address).toBe(
    "http://[fe80::1]:8080/admin",
  )
})

describe("displayAddress", () => {
  test("drops the http scheme and the trailing slash", () => {
    expect(displayAddress("http://192.168.1.20:8080/")).toBe("192.168.1.20:8080")
  })
  test("drops an https scheme and keeps the path", () => {
    expect(displayAddress("https://host/path")).toBe("host/path")
  })
  test("leaves an address with no trailing slash as it is, scheme aside", () => {
    expect(displayAddress("HTTP://host:3000")).toBe("host:3000")
  })
})

describe("groupServices", () => {
  const services = (...groups: Array<string | undefined>) =>
    parseServices({ services: groups.map((group, i) => entry({ name: `S${i}`, group })) })

  test("keeps first-seen order, interleaved entries included, and an ungrouped bucket", () => {
    const groups = groupServices(services("One", undefined, "One"))
    expect(groups.map(g => [g.name, g.services.map(s => s.name)])).toEqual([
      ["One", ["S0", "S2"]],
      [null, ["S1"]],
    ])
  })
  test("an all-ungrouped collection is one group with a stable id", () => {
    expect(groupServices(services(undefined, undefined)).map(g => [g.id, g.name, g.services.length])).toEqual([
      ["group-ungrouped", null, 2],
    ])
  })
  test("names that slugify alike still get unique ids", () => {
    const ids = groupServices(services("Media", "media", "☕", "🍿", "ungrouped", undefined)).map(g => g.id)
    expect(ids).toEqual([
      "group-media",
      "group-media-2",
      "group-unnamed",
      "group-unnamed-2",
      "group-ungrouped",
      "group-ungrouped-2",
    ])
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe("isImageIcon", () => {
  test("a site path is an image", () => {
    expect(isImageIcon("/icons/plex.svg")).toBe(true)
  })
  test("an absolute http(s) URL is an image", () => {
    expect(isImageIcon("https://x/y.png")).toBe(true)
  })
  test("an emoji or glyph is not", () => {
    expect(isImageIcon("🎬")).toBe(false)
    expect(isImageIcon("A")).toBe(false)
  })
})

describe("slugify", () => {
  test("lowercases and hyphenates words, dropping punctuation", () => {
    expect(slugify("Home Assistant!")).toBe("home-assistant")
  })
  test("drops accents instead of splitting on them", () => {
    expect(slugify("Résumé")).toBe("resume")
  })
  test("a name with no ASCII letters or digits slugifies to empty", () => {
    expect(slugify("☕")).toBe("")
  })
})

test("every icon in the repository data file is a local image under static/icons (UX-6)", () => {
  for (const s of parseServices(servicesData)) {
    expect(s.icon).toMatch(/^\/icons\/[\w-]+\.(svg|png)$/)
    expect(require("fs").existsSync(require("path").join(__dirname, "../../../static", s.icon))).toBe(true)
  }
})

test("the Friday card shows Friday's own mark, a self-contained full-bleed SVG; dashboard.svg stays", () => {
  const fs = require("fs")
  const path = require("path")
  const icons = path.join(__dirname, "../../../static/icons")
  const byName = Object.fromEntries(parseServices(servicesData).map(s => [s.name, s]))
  expect(byName["Friday"].icon).toBe("/icons/friday.svg")
  const svg: string = fs.readFileSync(path.join(icons, "friday.svg"), "utf8")
  expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 512 512"/)
  // Full bleed: the card's own radius rounds it, like the other product marks (filo.svg).
  expect(svg).toMatch(/<rect id="tile" width="512" height="512" fill=/)
  expect(svg).not.toMatch(/ rx="\d+"[^>]*id="tile"|id="tile"[^>]* rx=/)
  // Nothing fetched or run from inside the icon.
  expect(svg).not.toMatch(/<script|<image|<foreignObject|href=|@import|url\((?!#)/i)
  // The generic dashboard glyph is kept for any other card that wants it.
  expect(fs.existsSync(path.join(icons, "dashboard.svg"))).toBe(true)
})

test.each(["http://example.org", "https://{host}/", "https://name:secret@example.org", ""])(
  "rejects unsuitable WAN URLs (%s)", wan => {
    expect(() => parseServices({ services: [entry({ wan })] })).toThrow(/wan/)
  },
)
