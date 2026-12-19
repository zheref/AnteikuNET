import servicesData from "../../data/services.json"
import { isValidLaunch, parseServices, resolveAddress } from "../../lib/services"

const entry = (extra: Record<string, unknown> = {}) => ({
  name: "Ztyle (Expo Go)",
  icon: "/icons/ztyle.svg",
  address: "http://{host}:8083/",
  description: "Open in Expo Go on your phone",
  ...extra,
})

describe("launch links", () => {
  test("the Expo Go cards launch exp:// on their own ports and keep their HTTP addresses", () => {
    const byName = Object.fromEntries(parseServices(servicesData).map(s => [s.name, s]))
    expect(byName["Ztyle (Expo Go)"]).toMatchObject({ launch: "exp://{host}:8083", address: "http://{host}:8083/", port: 8083 })
    expect(byName["GymKai (Expo Go)"]).toMatchObject({ launch: "exp://{host}:8082", address: "http://{host}:8082/", port: 8082 })
    for (const s of parseServices(servicesData)) {
      if (!/Expo Go/.test(s.name)) expect(s.launch).toBeUndefined()
    }
  })

  test.each(["exp://{host}:8083", "exp://192.168.1.81:8082", "http://{host}:8083/", "https://example.com/app"])(
    "accepts %s",
    launch => {
      expect(isValidLaunch(launch)).toBe(true)
      expect(parseServices({ services: [entry({ launch })] })[0].launch).toBe(launch)
    },
  )

  test.each([
    ["", /non-empty string/],
    ["   ", /non-empty string/],
    ["javascript:alert(1)", /must start with exp:\/\/, http:\/\/ or https:\/\//],
    ["ftp://{host}:8083", /must start with/],
    ["exp:{host}:8083", /must start with/],
    ["exp://{host}:80 83", /not a valid URL/],
    [" exp://{host}:8083", /not a valid URL/],
    ["exp://", /not a valid URL/],
  ])("rejects %j", (launch, message) => {
    expect(() => parseServices({ services: [entry({ launch })] })).toThrow(message)
  })

  test("rejects a non-string launch", () => {
    expect(() => parseServices({ services: [entry({ launch: 8083 })] })).toThrow(/non-empty string/)
  })

  test("resolves {host} in a launch URL against the active host", () => {
    expect(resolveAddress("exp://{host}:8083", "192.168.1.81")).toBe("exp://192.168.1.81:8083")
    expect(resolveAddress("exp://{host}:8082", "anteiku.home")).toBe("exp://anteiku.home:8082")
    expect(resolveAddress("exp://{host}:8082", null)).toBeNull()
  })
})
