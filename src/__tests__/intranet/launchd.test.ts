/** @jest-environment node */
import { execFileSync } from "node:child_process"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  THROTTLE_SECONDS,
  domainTarget,
  plistPath,
  renderPlist,
  serviceTarget,
  shellQuote,
  xmlEscape,
} from "../../../ops/intranet/launchd.mts"
import type { PlistSpec } from "../../../ops/intranet/launchd.mts"
import { removeDir, tempDir } from "./helpers"

const spec: PlistSpec = {
  label: "com.anteikunet.intranet",
  scope: "agent",
  node: "/Users/o/.nvm/versions/node/v24.16.0/bin/node",
  serveScript: "/Users/o/Library/Application Support/AnteikuNET/runtime/serve.mts",
  root: "/Users/o/Library/Application Support/AnteikuNET/current",
  host: "0.0.0.0",
  port: 80,
  workingDirectory: "/Users/o/Library/Application Support/AnteikuNET",
  stdout: "/Users/o/Library/Logs/AnteikuNET/server.out.log",
  stderr: "/Users/o/Library/Logs/AnteikuNET/server.err.log",
}

describe("renderPlist", () => {
  it("keeps the job alive, starts it at load and respawns within the AC-3 window", () => {
    const xml = renderPlist(spec)
    expect(xml).toContain("<key>RunAtLoad</key>\n  <true/>")
    expect(xml).toContain("<key>KeepAlive</key>\n  <true/>")
    expect(xml).toContain(`<integer>${THROTTLE_SECONDS}</integer>`)
    expect(THROTTLE_SECONDS).toBeLessThan(10)
    expect(xml).toContain("<string>/Users/o/Library/Application Support/AnteikuNET/current</string>")
    expect(xml).toContain("<string>80</string>")
    expect(xml).not.toContain("UserName")
  })

  it("runs the daemon as the owner, never as root", () => {
    const xml = renderPlist({ ...spec, scope: "daemon", userName: "owner", groupName: "staff" })
    expect(xml).toContain("<key>UserName</key>\n  <string>owner</string>")
    expect(xml).toContain("<key>GroupName</key>\n  <string>staff</string>")
    expect(() => renderPlist({ ...spec, scope: "daemon" })).toThrow("needs userName")
    expect(renderPlist({ ...spec, scope: "daemon", userName: "owner" })).not.toContain("GroupName")
  })

  it("escapes XML in every value", () => {
    expect(xmlEscape(`a&b<c>"d'`)).toBe("a&amp;b&lt;c&gt;&quot;d&apos;")
    const xml = renderPlist({ ...spec, root: "/tmp/R&D <site>" })
    expect(xml).toContain("<string>/tmp/R&amp;D &lt;site&gt;</string>")
  })

  const onMac = process.platform === "darwin" ? it : it.skip
  onMac("passes plutil -lint in both scopes", () => {
    const dir = tempDir()
    try {
      for (const scoped of [spec, { ...spec, scope: "daemon" as const, userName: "owner", groupName: "staff" }]) {
        const file = join(dir, `${scoped.scope}.plist`)
        writeFileSync(file, renderPlist(scoped))
        expect(execFileSync("plutil", ["-lint", file], { encoding: "utf8" })).toContain("OK")
      }
    } finally {
      removeDir(dir)
    }
  })
})

describe("paths and targets", () => {
  it("places each scope's plist and names its launchctl targets", () => {
    expect(plistPath("agent", "x.y", "/Users/o")).toBe("/Users/o/Library/LaunchAgents/x.y.plist")
    expect(plistPath("daemon", "x.y", "/Users/o")).toBe("/Library/LaunchDaemons/x.y.plist")
    expect(domainTarget("agent", 501)).toBe("gui/501")
    expect(domainTarget("daemon", 501)).toBe("system")
    expect(serviceTarget("agent", 501, "x.y")).toBe("gui/501/x.y")
    expect(serviceTarget("daemon", 501, "x.y")).toBe("system/x.y")
  })

  it("quotes shell arguments only when needed", () => {
    expect(shellQuote("/Library/LaunchDaemons/x.plist")).toBe("/Library/LaunchDaemons/x.plist")
    expect(shellQuote("/Users/o/Library/Application Support/x")).toBe("'/Users/o/Library/Application Support/x'")
    expect(shellQuote("it's")).toBe(`'it'\\''s'`)
  })
})
