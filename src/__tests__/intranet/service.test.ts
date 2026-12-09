/** @jest-environment node */
import { existsSync, readFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { join, resolve } from "node:path"
import { deploy } from "../../../ops/intranet/deploy.mts"
import { layoutFor } from "../../../ops/intranet/layout.mts"
import { shellQuote } from "../../../ops/intranet/launchd.mts"
import {
  RUNTIME_FILES,
  ServiceError,
  execCommand,
  httpProbe,
  install,
  parsePrint,
  status,
  syncRuntime,
  uninstall,
} from "../../../ops/intranet/service.mts"
import type { Exec, ServiceContext } from "../../../ops/intranet/service.mts"
import { close, removeDir, tempDir, writeTree } from "./helpers"

const LABEL = "test.anteikunet.intranet"
const RUNTIME_SOURCE = resolve(__dirname, "../../../ops/intranet")

/** A fake launchctl that tracks which targets are loaded. */
function fakeLaunchctl(options: { failBootstrap?: number; stickyBootout?: boolean; failEnable?: boolean } = {}) {
  const loaded = new Set<string>()
  const calls: string[] = []
  let bootstrapFailures = options.failBootstrap ?? 0
  const exec: Exec = async (cmd, args) => {
    calls.push(`${cmd} ${args.join(" ")}`)
    const [verb, target, path] = args
    if (verb === "print") {
      return loaded.has(target)
        ? { code: 0, stdout: `${target} = {\n\tstate = running\n\truns = 3\n\tpid = 4242\n}`, stderr: "" }
        : { code: 113, stdout: "", stderr: "Could not find service" }
    }
    if (verb === "bootout") {
      if (!options.stickyBootout) loaded.delete(target)
      return { code: options.stickyBootout ? 5 : 0, stdout: "", stderr: options.stickyBootout ? "Boot-out failed" : "" }
    }
    if (verb === "bootstrap") {
      if (bootstrapFailures > 0) {
        bootstrapFailures--
        return { code: 5, stdout: "", stderr: "Bootstrap failed: 5: Input/output error" }
      }
      const label = path.split("/").pop()!.replace(/\.plist$/, "")
      loaded.add(`${target}/${label}`)
      return { code: 0, stdout: "", stderr: "" }
    }
    if (verb === "enable" && options.failEnable) return { code: 1, stdout: "", stderr: "Could not enable service" }
    return { code: 0, stdout: "", stderr: "" }
  }
  return { exec, loaded, calls }
}

let root: string
let ctx: ServiceContext

async function deployed(): Promise<void> {
  const source = join(root, "checkout")
  writeTree(source, { "package.json": "{}", "gatsby-config.ts": "", "public/index.html": "site" })
  await deploy({ source, layout: ctx.layout, build: false, describe: async () => ({ commit: null, branch: null }) })
}

beforeEach(() => {
  root = tempDir()
  const home = join(root, "home")
  ctx = {
    layout: layoutFor(join(home, "Library", "Application Support", "AnteikuNET"), join(home, "Library", "Logs", "AnteikuNET")),
    label: LABEL,
    scope: "agent",
    home,
    uid: 501,
    userName: "owner",
    groupName: "staff",
    node: "/usr/local/bin/node",
    host: "0.0.0.0",
    port: 80,
    runtimeSource: RUNTIME_SOURCE,
    daemonDir: join(root, "LaunchDaemons"),
    sleep: async () => {},
    probe: async () => 200,
  }
})

afterEach(() => removeDir(root))

describe("install --scope agent", () => {
  it("refuses until something is deployed", async () => {
    const { exec } = fakeLaunchctl()
    await expect(install({ ...ctx, exec })).rejects.toThrow("nothing is deployed")
  })

  it("copies the runtime out of the checkout, writes the plist and loads the job (AC-1)", async () => {
    await deployed()
    const { exec, loaded, calls } = fakeLaunchctl()
    const result = await install({ ...ctx, exec })
    const plist = join(ctx.home, "Library", "LaunchAgents", `${LABEL}.plist`)
    expect(result).toEqual({ scope: "agent", plist, changed: true, ownerCommands: null })
    for (const file of RUNTIME_FILES) {
      expect(readFileSync(join(ctx.layout.runtime, file), "utf8")).toBe(readFileSync(join(RUNTIME_SOURCE, file), "utf8"))
    }
    const xml = readFileSync(plist, "utf8")
    expect(xml).toContain(`<string>${join(ctx.layout.runtime, "serve.mts")}</string>`)
    expect(xml).toContain(`<string>${ctx.layout.current}</string>`)
    expect(existsSync(ctx.layout.logs)).toBe(true)
    expect([...loaded]).toEqual([`gui/501/${LABEL}`])
    expect(calls).toEqual([
      `launchctl print gui/501/${LABEL}`,
      `launchctl bootstrap gui/501 ${plist}`,
      `launchctl enable gui/501/${LABEL}`,
    ])
  })

  it("replaces the loaded job on a second run, never duplicating it (AC-5)", async () => {
    await deployed()
    const fake = fakeLaunchctl()
    await install({ ...ctx, exec: fake.exec })
    fake.calls.length = 0
    const again = await install({ ...ctx, exec: fake.exec })
    expect(again.changed).toBe(false)
    expect([...fake.loaded]).toEqual([`gui/501/${LABEL}`])
    expect(fake.calls.filter((c) => c.includes("bootout"))).toEqual([`launchctl bootout gui/501/${LABEL}`])
    expect(fake.calls.filter((c) => c.includes("bootstrap"))).toHaveLength(1)
  })

  it("retries a bootstrap that races the previous bootout, then gives up loudly", async () => {
    await deployed()
    const flaky = fakeLaunchctl({ failBootstrap: 2 })
    await install({ ...ctx, exec: flaky.exec })
    expect(flaky.calls.filter((c) => c.includes("bootstrap"))).toHaveLength(3)
    const broken = fakeLaunchctl({ failBootstrap: 99 })
    await expect(install({ ...ctx, exec: broken.exec })).rejects.toThrow("launchctl bootstrap failed (5)")
  })

  it("fails loudly when launchd will not enable the job for later logins", async () => {
    await deployed()
    await expect(install({ ...ctx, exec: fakeLaunchctl({ failEnable: true }).exec })).rejects.toThrow(
      `launchctl enable gui/501/${LABEL} failed (1): Could not enable service`,
    )
  })

  it("refuses while the system daemon owns the label", async () => {
    await deployed()
    writeTree(ctx.daemonDir!, { [`${LABEL}.plist`]: "<plist/>" })
    await expect(install({ ...ctx, exec: fakeLaunchctl().exec })).rejects.toThrow(ServiceError)
  })

  it("refuses a runtime source missing a file", async () => {
    await deployed()
    await expect(syncRuntime({ ...ctx, runtimeSource: root })).rejects.toThrow("runtime file missing")
  })
})

describe("install --scope daemon", () => {
  it("stages the plist and hands the owner exact lines, elevating nothing (AC-2)", async () => {
    await deployed()
    const fake = fakeLaunchctl()
    await install({ ...ctx, exec: fake.exec })
    const result = await install({ ...ctx, scope: "daemon", exec: fake.exec })
    const staged = join(ctx.layout.staged, `${LABEL}.plist`)
    const installed = join(ctx.daemonDir!, `${LABEL}.plist`)
    expect(result.plist).toBe(staged)
    expect(readFileSync(staged, "utf8")).toContain("<key>UserName</key>\n  <string>owner</string>")
    expect(result.ownerCommands).toEqual([
      `launchctl bootout gui/501/${LABEL}`,
      `rm -f ${shellQuote(join(ctx.home, "Library", "LaunchAgents", `${LABEL}.plist`))}`,
      `sudo install -m 0644 -o root -g wheel ${shellQuote(staged)} ${shellQuote(installed)}`,
      `sudo launchctl bootstrap system ${shellQuote(installed)}`,
      `sudo launchctl enable system/${LABEL}`,
    ])
    // The agent keeps serving until the owner runs the lines.
    expect(fake.loaded.has(`gui/501/${LABEL}`)).toBe(true)
    expect(fake.calls.filter((c) => c.startsWith("launchctl bootstrap system"))).toEqual([])
  })

  it("re-installing over an installed daemon boots it out first", async () => {
    await deployed()
    writeTree(ctx.daemonDir!, { [`${LABEL}.plist`]: "<plist/>" })
    const result = await install({ ...ctx, scope: "daemon", exec: fakeLaunchctl().exec })
    expect(result.ownerCommands![0]).toBe(`sudo launchctl bootout system/${LABEL}`)
  })

  it("when only the server code moved, asks for one restart of the loaded daemon (ANT#9)", async () => {
    await deployed()
    const fake = fakeLaunchctl()
    const first = await install({ ...ctx, scope: "daemon", exec: fake.exec })
    // The owner ran the lines: the staged plist is installed and the job is loaded.
    writeTree(ctx.daemonDir!, { [`${LABEL}.plist`]: readFileSync(first.plist, "utf8") })
    fake.loaded.add(`system/${LABEL}`)
    const runtimeFile = join(ctx.layout.runtime, "control.mts")
    expect(existsSync(runtimeFile)).toBe(true)
    writeTree(ctx.layout.runtime, { "control.mts": "// an older copy" })
    const again = await install({ ...ctx, scope: "daemon", exec: fake.exec })
    expect(again.ownerCommands).toEqual([`sudo launchctl kickstart -k system/${LABEL}`])
    expect(again.changed).toBe(true)
    const unchanged = await install({ ...ctx, scope: "daemon", exec: fake.exec })
    expect(unchanged.ownerCommands).toBeNull()
    expect(unchanged.changed).toBe(false)
  })

  it("copies exactly the modules serve.mts reaches, and they import only Node built-ins (ANT#9)", () => {
    // Walk the relative imports from the launchd entry, as the runtime copy will resolve them.
    const reached = new Set<string>()
    const pending = ["serve.mts"]
    while (pending.length) {
      const file = pending.pop()!
      if (reached.has(file)) continue
      reached.add(file)
      const source = readFileSync(join(RUNTIME_SOURCE, file), "utf8")
      for (const [, spec] of source.matchAll(/^\s*(?:import|export)\b[^"']*?from\s+["']([^"']+)["']/gm)) {
        if (spec.startsWith("./")) pending.push(spec.slice(2))
        else expect(spec).toMatch(/^node:/)
      }
    }
    expect([...reached].sort()).toEqual([...RUNTIME_FILES].sort())
  })
})

describe("uninstall (AC-6)", () => {
  it("boots the agent out and removes its plist; a second run is a no-op", async () => {
    await deployed()
    const fake = fakeLaunchctl()
    await install({ ...ctx, exec: fake.exec })
    const result = await uninstall({ ...ctx, exec: fake.exec })
    const plist = join(ctx.home, "Library", "LaunchAgents", `${LABEL}.plist`)
    expect(result.removed).toEqual([`gui/501/${LABEL}`, plist])
    expect(existsSync(plist)).toBe(false)
    expect(fake.loaded.size).toBe(0)
    expect(existsSync(ctx.layout.current)).toBe(true)
    expect((await uninstall({ ...ctx, exec: fake.exec })).removed).toEqual([])
  })

  it("purges the deploy directory and logs when asked", async () => {
    await deployed()
    writeTree(ctx.layout.logs, { "server.out.log": "x" })
    const result = await uninstall({ ...ctx, exec: fakeLaunchctl().exec }, { purge: true })
    expect(result.removed).toEqual([ctx.layout.base, ctx.layout.logs])
    expect(existsSync(ctx.layout.base)).toBe(false)
  })

  it("throws when launchd will not let go", async () => {
    await deployed()
    const fake = fakeLaunchctl({ stickyBootout: true })
    await install({ ...ctx, exec: fake.exec }).catch(() => {})
    fake.loaded.add(`gui/501/${LABEL}`)
    await expect(uninstall({ ...ctx, exec: fake.exec })).rejects.toThrow("launchctl bootout failed (5)")
  })

  it("prints the root lines for the daemon, purge included", async () => {
    const result = await uninstall({ ...ctx, scope: "daemon", exec: fakeLaunchctl().exec }, { purge: true })
    expect(result.ownerCommands).toEqual([
      `sudo launchctl bootout system/${LABEL}`,
      `sudo rm -f ${shellQuote(join(ctx.daemonDir!, `${LABEL}.plist`))}`,
      `rm -rf ${shellQuote(ctx.layout.base)} ${shellQuote(ctx.layout.logs)}`,
    ])
    expect(result.removed).toEqual([])
  })
})

describe("status", () => {
  it("reports both scopes, the live release and the probe", async () => {
    await deployed()
    const fake = fakeLaunchctl()
    await install({ ...ctx, exec: fake.exec })
    const s = await status({ ...ctx, exec: fake.exec })
    expect(s.agent).toEqual({ plist: true, loaded: true, state: "running", pid: 4242, runs: 3 })
    expect(s.daemon).toEqual({ plist: false, loaded: false, state: null, pid: null, runs: null })
    expect(s.release).toMatch(/^\d{8}T\d{9}Z$/)
    expect(s.http).toBe(200)
  })

  it("survives a deploy directory that is not a symlink", async () => {
    writeTree(ctx.layout.current, { x: "" })
    expect((await status({ ...ctx, exec: fakeLaunchctl().exec })).release).toBeNull()
  })

  it("parses launchctl print output defensively", () => {
    expect(parsePrint("nothing useful")).toEqual({ state: null, pid: null, runs: null })
  })
})

describe("real exec and probe", () => {
  it("returns exit codes and output without throwing", async () => {
    const ok = await execCommand(process.execPath, ["-e", "process.stdout.write('hi')"])
    expect(ok).toEqual({ code: 0, stdout: "hi", stderr: "" })
    expect((await execCommand(process.execPath, ["-e", "process.exit(4)"])).code).toBe(4)
    expect((await execCommand(join(root, "nope"), [])).code).toBe(1)
  })

  it("probes an HTTP endpoint and reports silence as null", async () => {
    const server = createServer((_req, res) => res.writeHead(204).end())
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()))
    const { port } = server.address() as AddressInfo
    expect(await httpProbe(`http://127.0.0.1:${port}/`)).toBe(204)
    await close(server)
    expect(await httpProbe(`http://127.0.0.1:${port}/`)).toBeNull()
  })
})
