/** @jest-environment node */
import { join } from "node:path"
import servicesData from "../../data/services.json"
import { parseServices } from "../../lib/services"
import {
  ACTIONS,
  LAUNCHCTL,
  CONTROLLABLE,
  UNREACHABLE_REASON,
  createController,
  execCommand,
  isAction,
  labelFor,
  parseDomainServices,
} from "../../../ops/intranet/control.mts"
import type { Exec } from "../../../ops/intranet/control.mts"
import { removeDir, tempDir, writeTree } from "./helpers"

const TABLE = { svc: "com.example.lan.svc.web", other: "com.example.lan.other.web" }

/** A fake launchctl for one GUI domain: label -> pid (0 = loaded, not running). */
function fakeDomain(initial: Record<string, number>, options: { reachable?: boolean; fail?: string; neverRuns?: boolean } = {}) {
  const jobs = new Map(Object.entries(initial))
  const calls: string[][] = []
  const exec: Exec = async (cmd, args) => {
    calls.push([cmd, ...args])
    const [verb] = args
    if (verb === "print") {
      if (options.reachable === false) return { code: 113, stdout: "", stderr: "Could not find domain for port identifier" }
      const lines = [...jobs].map(([label, pid]) => `\t\t${pid === 0 ? "-" : pid}\t-15\t${label}`)
      return { code: 0, stdout: `gui/501 = {\n\tservices = {\n${lines.join("\n")}\n\t}\n\tother = 1\n}\n`, stderr: "" }
    }
    if (options.fail === verb) return { code: 5, stdout: "", stderr: `${verb} failed: 5: Input/output error\nmore` }
    const target = args[args.length - 1]
    if (verb === "bootout") jobs.delete(target.split("/").pop()!)
    if (verb === "bootstrap") jobs.set(target.split("/").pop()!.replace(/\.plist$/, ""), options.neverRuns ? 0 : 1000)
    if (verb === "kickstart") jobs.set(target.split("/").pop()!, 2000)
    return { code: 0, stdout: "", stderr: "" }
  }
  return { exec, jobs, calls }
}

let home: string
beforeEach(() => {
  home = tempDir()
  writeTree(join(home, "Library", "LaunchAgents"), { "com.example.lan.svc.web.plist": "<plist/>" })
})
afterEach(() => removeDir(home))

describe("the fixed list (AC-5)", () => {
  it("names only real catalog cards, and never Almighty or the intranet itself", () => {
    const ids = parseServices(servicesData).map((s) => s.id)
    for (const id of Object.keys(CONTROLLABLE)) expect(ids).toContain(id)
    expect(CONTROLLABLE).not.toHaveProperty("almighty")
    // Alfred runs on another machine, out of this launchd's reach.
    expect(CONTROLLABLE).not.toHaveProperty("alfred")
    expect(CONTROLLABLE).not.toHaveProperty("explore-almighty")
    expect(CONTROLLABLE).not.toHaveProperty("anteikunet")
    for (const label of Object.values(CONTROLLABLE)) expect(label).toMatch(/^com\.zheref\.lan\.[a-z-]+\.(web|expo)$/)
  })

  it("looks ids and actions up without trusting the prototype chain", () => {
    expect(labelFor("ztyle")).toBe("com.zheref.lan.ztyle.web")
    expect(labelFor("__proto__")).toBeNull()
    expect(labelFor("toString")).toBeNull()
    expect(ACTIONS).toEqual(["start", "stop", "restart"])
    expect(isAction("stop")).toBe(true)
    expect(isAction("status")).toBe(false)
    expect(isAction("rm -rf /")).toBe(false)
  })
})

describe("parseDomainServices", () => {
  it("reads pid per label from the services block only", () => {
    const pids = parseDomainServices(
      "gui/501 = {\n\tservices = {\n\t\t 24234    -15 \tcom.a.web\n\t\t       0      0 \tcom.b.web\n\t\t-\t(signal)\tcom.c.web\n\t}\n\t\t999 0 not.a.service\n}",
    )
    expect([...pids]).toEqual([
      ["com.a.web", 24234],
      ["com.b.web", 0],
      ["com.c.web", 0],
    ])
    expect(parseDomainServices("nothing here").size).toBe(0)
  })
})

describe("controller", () => {
  const make = (fake: ReturnType<typeof fakeDomain>, settleMs = 1000) =>
    createController({ uid: 501, home, exec: fake.exec, table: TABLE, sleep: async () => {}, settleMs })

  it("reports each listed service's state", async () => {
    const fake = fakeDomain({ "com.example.lan.svc.web": 77 })
    expect(await make(fake).snapshot()).toEqual({ available: true, reason: null, services: { svc: "running", other: "stopped" } })
  })

  it("says plainly when the owner's session cannot be reached (AC-7, OQ-4)", async () => {
    const fake = fakeDomain({}, { reachable: false })
    expect(await make(fake).snapshot()).toEqual({ available: false, reason: UNREACHABLE_REASON, services: {} })
    expect(await make(fake).act("svc", "stop")).toEqual({ ok: false, status: 503, error: UNREACHABLE_REASON })
    expect(fake.calls.every((c) => c[1] === "print")).toBe(true)
  })

  it("stops with bootout, as lanctl down does (AC-2)", async () => {
    const fake = fakeDomain({ "com.example.lan.svc.web": 77 })
    expect(await make(fake).act("svc", "stop")).toEqual({ ok: true, id: "svc", action: "stop", state: "stopped" })
    expect(fake.calls).toContainEqual([LAUNCHCTL, "bootout", "gui/501/com.example.lan.svc.web"])
  })

  it("starts an unloaded agent from its existing plist, with no build (AC-3, OQ-5)", async () => {
    const fake = fakeDomain({})
    expect(await make(fake).act("svc", "start")).toEqual({ ok: true, id: "svc", action: "start", state: "running" })
    expect(fake.calls).toContainEqual([
      LAUNCHCTL,
      "bootstrap",
      "gui/501",
      join(home, "Library", "LaunchAgents", "com.example.lan.svc.web.plist"),
    ])
    expect(fake.calls.flat().join(" ")).not.toMatch(/lanctl|pnpm|build/)
  })

  it("kicks a loaded but idle agent, and leaves a running one alone", async () => {
    const idle = fakeDomain({ "com.example.lan.svc.web": 0 })
    expect((await make(idle).act("svc", "start")).ok).toBe(true)
    expect(idle.calls).toContainEqual([LAUNCHCTL, "kickstart", "gui/501/com.example.lan.svc.web"])
    const running = fakeDomain({ "com.example.lan.svc.web": 5 })
    expect(await make(running).act("svc", "start")).toMatchObject({ ok: true, state: "running" })
    expect(running.calls.filter((c) => c[1] !== "print")).toEqual([])
  })

  it("restarts a loaded agent with kickstart -k, and starts an unloaded one (AC-4)", async () => {
    const loaded = fakeDomain({ "com.example.lan.svc.web": 5 })
    expect(await make(loaded).act("svc", "restart")).toMatchObject({ ok: true, state: "running" })
    expect(loaded.calls).toContainEqual([LAUNCHCTL, "kickstart", "-k", "gui/501/com.example.lan.svc.web"])
    const unloaded = fakeDomain({})
    expect(await make(unloaded).act("svc", "restart")).toMatchObject({ ok: true, state: "running" })
    expect(unloaded.calls.some((c) => c[1] === "bootstrap")).toBe(true)
  })

  it("stopping a stopped service is a no-op that still reports stopped", async () => {
    const fake = fakeDomain({})
    expect(await make(fake).act("svc", "stop")).toMatchObject({ ok: true, state: "stopped" })
    expect(fake.calls.filter((c) => c[1] !== "print")).toEqual([])
  })

  it("refuses an agent lanctl never installed", async () => {
    const fake = fakeDomain({})
    expect(await make(fake).act("other", "start")).toEqual({
      ok: false,
      status: 502,
      error: "this service is not installed on the Mac Studio (run lanctl up once to install it)",
    })
  })

  it("refuses anything off the list and runs nothing (AC-5)", async () => {
    const fake = fakeDomain({ "com.example.lan.svc.web": 5 })
    const controller = make(fake)
    for (const [id, action] of [
      ["nope", "stop"],
      ["svc", "status"],
      ["svc", "start; rm -rf /"],
      ["__proto__", "stop"],
    ]) {
      expect(await controller.act(id, action)).toEqual({ ok: false, status: 404, error: "No such service or action." })
    }
    expect(fake.calls).toEqual([])
  })

  it("reports launchctl's own failure, first line only", async () => {
    const fake = fakeDomain({ "com.example.lan.svc.web": 5 }, { fail: "bootout" })
    expect(await make(fake).act("svc", "stop")).toEqual({
      ok: false,
      status: 502,
      error: "launchctl bootout failed (exit 5): bootout failed: 5: Input/output error",
    })
  })

  it("waits for launchd to show the new state, then reports what it sees", async () => {
    const fake = fakeDomain({}, { neverRuns: true })
    const result = await make(fake, 500).act("svc", "start")
    expect(result).toEqual({ ok: true, id: "svc", action: "start", state: "stopped" })
    expect(fake.calls.filter((c) => c[1] === "print").length).toBe(4)
  })

  it("runs one action per service at a time", async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    const fake = fakeDomain({ "com.example.lan.svc.web": 5 })
    const exec: Exec = async (cmd, args) => {
      if (args[0] === "bootout") await gate
      return fake.exec(cmd, args)
    }
    const controller = createController({ uid: 501, home, exec, table: TABLE, sleep: async () => {} })
    const first = controller.act("svc", "stop")
    await new Promise((r) => setImmediate(r))
    expect(await controller.act("svc", "start")).toEqual({ ok: false, status: 409, error: "Another action on this service is still running." })
    release()
    expect((await first).ok).toBe(true)
    expect((await controller.act("svc", "start")).ok).toBe(true)
  })

  it("defaults to the real list and real execFile", async () => {
    const controller = createController({ uid: 501, home, exec: fakeDomain({}).exec })
    expect(controller.ids).toEqual(Object.keys(CONTROLLABLE))
    expect((await execCommand(process.execPath, ["-e", "process.exit(3)"])).code).toBe(3)
    expect((await execCommand("/nonexistent/launchctl", [])).code).not.toBe(0)
  })
})
