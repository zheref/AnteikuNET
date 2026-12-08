/** @jest-environment node */
import { join } from "node:path"
import { USAGE, main, parseArgs } from "../../../ops/intranet/cli.mts"
import type { Deps } from "../../../ops/intranet/cli.mts"
import type { DeployOptions } from "../../../ops/intranet/deploy.mts"
import type { ServiceContext, Status } from "../../../ops/intranet/service.mts"

describe("parseArgs", () => {
  it("defaults to help", () => {
    expect(parseArgs([]).command).toBe("help")
    expect(parseArgs(["--help"]).command).toBe("help")
    expect(parseArgs(["-h"]).command).toBe("help")
  })

  it("parses deploy with its options", () => {
    expect(parseArgs(["deploy", "../site", "--no-build", "--keep", "3"])).toMatchObject({
      command: "deploy",
      source: "../site",
      build: false,
      keep: 3,
    })
  })

  it("parses install and uninstall options", () => {
    expect(
      parseArgs(["install", "--source", ".", "--scope", "daemon", "--port", "8080", "--host", "127.0.0.1", "--label", "a.b"]),
    ).toMatchObject({ command: "install", source: ".", scope: "daemon", port: 8080, host: "127.0.0.1", label: "a.b" })
    expect(parseArgs(["uninstall", "--purge", "--base", "/b", "--logs", "/l"])).toMatchObject({
      command: "uninstall",
      purge: true,
      base: "/b",
      logs: "/l",
    })
  })

  it("parses rollback with an optional release id", () => {
    expect(parseArgs(["rollback"])).toMatchObject({ command: "rollback", release: null })
    expect(parseArgs(["rollback", "r1", "--base", "/b"])).toMatchObject({ command: "rollback", release: "r1", base: "/b" })
    expect(() => parseArgs(["rollback", "a", "b"])).toThrow("at most one <release-id>")
    expect(() => parseArgs(["rollback", "--purge"])).toThrow("unknown option '--purge'")
  })

  it("refuses what it does not understand", () => {
    expect(() => parseArgs(["launch"])).toThrow("unknown command 'launch'")
    expect(() => parseArgs(["deploy"])).toThrow("exactly one <checkout>")
    expect(() => parseArgs(["deploy", "a", "b"])).toThrow("exactly one <checkout>")
    expect(() => parseArgs(["status", "extra"])).toThrow("unexpected argument 'extra'")
    expect(() => parseArgs(["status", "--purge"])).toThrow("unknown option '--purge'")
    expect(() => parseArgs(["install", "--scope", "root"])).toThrow("expected agent or daemon")
    expect(() => parseArgs(["install", "--port", "0"])).toThrow("--port: expected an integer 1..65535")
    expect(() => parseArgs(["deploy", "x", "--keep"])).toThrow("--keep needs a value")
    expect(() => parseArgs(["deploy", "x", "--keep", "--no-build"])).toThrow("--keep needs a value")
  })
})

function harness(overrides: Partial<Deps> = {}) {
  const lines: string[] = []
  const seen: { deploy?: DeployOptions; ctx?: ServiceContext; purge?: boolean } = {}
  const status: Status = {
    agent: { plist: true, loaded: true, state: "running", pid: 7, runs: 1 },
    daemon: { plist: false, loaded: false, state: null, pid: null, runs: null },
    release: "r1",
    http: 200,
  }
  const deps: Deps = {
    runtimeSource: "/repo/ops/intranet",
    cwd: "/work",
    home: "/Users/o",
    uid: 501,
    userName: "o",
    node: "/bin/node",
    out: (line) => lines.push(line),
    deploy: async (options) => {
      seen.deploy = options
      return { release: "r2", releaseDir: "/x/r2", previous: "r1", pruned: ["r0"] }
    },
    install: async (ctx) => {
      seen.ctx = ctx
      return { scope: ctx.scope, plist: "/p.plist", changed: true, ownerCommands: ctx.scope === "daemon" ? ["sudo x"] : null }
    },
    uninstall: async (ctx, options) => {
      seen.ctx = ctx
      seen.purge = options.purge
      return { scope: ctx.scope, removed: options.purge ? ["/b"] : [], ownerCommands: null }
    },
    status: async (ctx) => {
      seen.ctx = ctx
      return status
    },
    ...overrides,
  }
  return { deps, lines, seen, status }
}

describe("main", () => {
  it("prints usage for help and exits 2 on a usage error", async () => {
    const h = harness()
    expect(await main([], h.deps)).toBe(0)
    expect(h.lines).toEqual([USAGE])
    expect(await main(["bogus"], h.deps)).toBe(2)
    expect(h.lines[1]).toBe("error: unknown command 'bogus'")
  })

  it("deploys a checkout relative to the working directory into the default layout", async () => {
    const h = harness()
    expect(await main(["deploy", "../site", "--no-build"], h.deps)).toBe(0)
    expect(h.seen.deploy).toMatchObject({ source: "/site", build: false, keep: 5, node: "/bin/node" })
    expect(h.seen.deploy!.layout.base).toBe("/Users/o/Library/Application Support/AnteikuNET")
    expect(h.lines).toContain("deployed r2 -> /Users/o/Library/Application Support/AnteikuNET/current")
    expect(h.lines).toContain("pruned r0")
  })

  it("installs, deploying first when --source is given", async () => {
    const h = harness()
    expect(await main(["install", "--source", "."], h.deps)).toBe(0)
    expect(h.seen.deploy!.source).toBe("/work")
    expect(h.seen.ctx).toMatchObject({ scope: "agent", uid: 501, userName: "o", groupName: "staff", port: 80, host: "0.0.0.0" })
    expect(h.lines).toContain("installed agent com.anteikunet.intranet (/p.plist)")
  })

  it("prints the owner's root lines for the daemon scope", async () => {
    const h = harness()
    expect(await main(["install", "--scope", "daemon", "--base", "b", "--logs", "l"], h.deps)).toBe(0)
    expect(h.seen.deploy).toBeUndefined()
    expect(h.seen.ctx!.layout.base).toBe(join("/work", "b"))
    expect(h.seen.ctx!.layout.logs).toBe(join("/work", "l"))
    expect(h.lines.slice(-2)).toEqual([expect.stringContaining("never elevates"), "  sudo x"])
  })

  it("uninstalls, reporting what it removed", async () => {
    const h = harness()
    expect(await main(["uninstall"], h.deps)).toBe(0)
    expect(h.lines).toContain("nothing to remove")
    expect(await main(["uninstall", "--purge"], h.deps)).toBe(0)
    expect(h.seen.purge).toBe(true)
    expect(h.lines).toContain("removed /b")
  })

  it("reports status and exits non-zero when nothing answers", async () => {
    const h = harness()
    expect(await main(["status"], h.deps)).toBe(0)
    expect(h.lines).toEqual([
      "agent  plist=yes loaded=yes state=running pid=7 runs=1",
      "daemon plist=no loaded=no",
      "release r1",
      "http    http://127.0.0.1:80/ -> 200",
    ])
    h.status.http = null
    h.status.release = null
    h.status.agent = { plist: false, loaded: true, state: null, pid: null, runs: null }
    expect(await main(["status"], h.deps)).toBe(1)
    expect(h.lines.slice(-4)).toEqual([
      "agent  plist=no loaded=yes state=? pid=- runs=?",
      "daemon plist=no loaded=no",
      "release none",
      "http    http://127.0.0.1:80/ -> no answer",
    ])
  })

  it("rolls back through the deploy module", async () => {
    const calls: (string | undefined)[] = []
    const h = harness({
      rollback: async (_layout, id) => {
        calls.push(id)
        return { from: "r2", to: id ?? "r1" }
      },
    })
    expect(await main(["rollback"], h.deps)).toBe(0)
    expect(await main(["rollback", "r0"], h.deps)).toBe(0)
    expect(calls).toEqual([undefined, "r0"])
    expect(h.lines).toEqual(["live: r1 (was r2)", "live: r0 (was r2)"])
    const none = harness({ rollback: async () => ({ from: null, to: "r1" }) })
    await main(["rollback", "r1"], none.deps)
    expect(none.lines).toEqual(["live: r1 (was none)"])
  })

  it("turns a failure into exit 1 with the reason", async () => {
    const h = harness({
      deploy: async () => {
        throw new Error("gatsby build failed with exit 1")
      },
    })
    expect(await main(["deploy", "."], h.deps)).toBe(1)
    expect(h.lines).toEqual(["error: gatsby build failed with exit 1"])
  })

  it("resolves the owner from the OS when not injected", async () => {
    const h = harness({ uid: undefined, userName: undefined })
    expect(await main(["status"], h.deps)).toBe(0)
    expect(typeof h.seen.ctx!.uid).toBe("number")
    expect(h.seen.ctx!.userName.length).toBeGreaterThan(0)
  })
})
