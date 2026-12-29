/** @jest-environment node */
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  SERVED_BY,
  parsePlistLaunch,
  servedDirectoryOf,
  servedPathForLabel,
  servedPaths,
  shortenHome,
} from "../../../ops/intranet/paths.mts"
import { link, removeDir, tempDir } from "./helpers"

const HOME = "/Users/owner"

function plist(body: string): string {
  return '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>\n' + body + "\n</dict></plist>\n"
}

function lanctlPlist(label: string, wd: string): string {
  return plist(
    "  <key>Label</key><string>" + label + "</string>\n" +
    "  <key>ProgramArguments</key><array><string>" + HOME + "/Code/Lan/bin/lanctl</string><string>run</string><string>x</string><string>web</string></array>\n" +
    "  <key>WorkingDirectory</key><string>" + wd + "</string>",
  )
}

describe("plist parsing", () => {
  it("reads WorkingDirectory and ProgramArguments from a lanctl plist", () => {
    const launch = parsePlistLaunch(lanctlPlist("com.zheref.lan.ztyle.web", HOME + "/Code/Lan/ztyle"))
    expect(launch.workingDirectory).toBe(HOME + "/Code/Lan/ztyle")
    expect(launch.programArguments).toEqual([HOME + "/Code/Lan/bin/lanctl", "run", "x", "web"])
  })

  it("decodes XML entities", () => {
    const launch = parsePlistLaunch(plist("<key>WorkingDirectory</key><string>/Users/owner/A &amp; B/&#x43;</string>"))
    expect(launch.workingDirectory).toBe("/Users/owner/A & B/C")
  })

  it("uses WorkingDirectory for lanctl agents", () => {
    const launch = parsePlistLaunch(lanctlPlist("l", HOME + "/Code/GatsbyJS/ztyle/.worktrees/integration"))
    expect(servedDirectoryOf(launch, HOME)).toBe(HOME + "/Code/GatsbyJS/ztyle/.worktrees/integration")
  })

  it("prefers a --root argument over WorkingDirectory, and resolves a relative root against it", () => {
    const rooted = parsePlistLaunch(plist(
      "<key>ProgramArguments</key><array><string>/usr/bin/node</string><string>/srv/serve.mts</string><string>--root</string><string>/srv/site/current</string></array>" +
      "<key>WorkingDirectory</key><string>/srv/site</string>",
    ))
    expect(servedDirectoryOf(rooted, HOME)).toBe("/srv/site/current")
    const relative = parsePlistLaunch(plist(
      "<key>ProgramArguments</key><array><string>node</string><string>--dir=public</string></array>" +
      "<key>WorkingDirectory</key><string>/srv/site</string>",
    ))
    expect(servedDirectoryOf(relative, HOME)).toBe("/srv/site/public")
  })

  it("falls back to the directory of an absolute script when nothing else is configured", () => {
    const launch = parsePlistLaunch(plist(
      "<key>ProgramArguments</key><array><string>/usr/bin/node</string><string>/opt/app/serve.ts</string></array>",
    ))
    expect(servedDirectoryOf(launch, HOME)).toBe("/opt/app")
    expect(servedDirectoryOf({ workingDirectory: null, programArguments: [], program: null }, HOME)).toBeNull()
  })

  it("expands a leading ~ in configured paths", () => {
    const launch = parsePlistLaunch(plist("<key>WorkingDirectory</key><string>~/Code/Lan/filo</string>"))
    expect(servedDirectoryOf(launch, HOME)).toBe(HOME + "/Code/Lan/filo")
  })
})

describe("home shortening", () => {
  it("replaces only the home directory prefix", () => {
    expect(shortenHome(HOME + "/Code/Lan/ztyle", HOME)).toBe("~/Code/Lan/ztyle")
    expect(shortenHome(HOME, HOME)).toBe("~")
    expect(shortenHome("/Users/ownership/x", HOME)).toBe("/Users/ownership/x")
    expect(shortenHome("/opt/site", HOME)).toBe("/opt/site")
  })
})

describe("live resolution from plist files", () => {
  let home: string
  let agents: string
  beforeEach(() => {
    home = tempDir("anteikunet-home-")
    agents = join(home, "Library", "LaunchAgents")
    mkdirSync(agents, { recursive: true })
  })
  afterEach(() => removeDir(home))

  it("resolves a current symlink to the real release directory", () => {
    const release = join(home, "Library", "AnteikuNET", "releases", "r1")
    mkdirSync(release, { recursive: true })
    link(join("releases", "r1"), join(home, "Library", "AnteikuNET", "current"))
    writeFileSync(join(agents, "com.example.site.plist"), plist(
      "<key>ProgramArguments</key><array><string>/usr/bin/node</string><string>--root</string><string>" +
      join(home, "Library", "AnteikuNET", "current") + "</string></array>",
    ))
    expect(servedPathForLabel("com.example.site", { home, systemDirs: [] })).toBe("~/Library/AnteikuNET/releases/r1")
  })

  it("resolves a symlinked worktree and shortens the home prefix", () => {
    const real = join(home, "Code", "GatsbyJS", "ztyle", ".worktrees", "integration")
    mkdirSync(real, { recursive: true })
    const alias = join(home, "Code", "Lan", "ztyle-expo")
    mkdirSync(join(home, "Code", "Lan"), { recursive: true })
    link(real, alias)
    writeFileSync(join(agents, "com.zheref.lan.ztyle-expo.expo.plist"), lanctlPlist("com.zheref.lan.ztyle-expo.expo", alias))
    expect(servedPathForLabel("com.zheref.lan.ztyle-expo.expo", { home, systemDirs: [] }))
      .toBe("~/Code/GatsbyJS/ztyle/.worktrees/integration")
  })

  it("keeps the configured path when the directory does not exist", () => {
    writeFileSync(join(agents, "com.zheref.lan.filo.web.plist"), lanctlPlist("com.zheref.lan.filo.web", join(home, "Code", "Lan", "filo")))
    expect(servedPathForLabel("com.zheref.lan.filo.web", { home, systemDirs: [] })).toBe("~/Code/Lan/filo")
  })

  it("finds a system daemon plist when there is no user agent", () => {
    const daemons = join(home, "LaunchDaemons")
    mkdirSync(daemons)
    mkdirSync(join(home, "site"))
    writeFileSync(join(daemons, "com.example.daemon.plist"), plist("<key>WorkingDirectory</key><string>" + join(home, "site") + "</string>"))
    expect(servedPathForLabel("com.example.daemon", { home, systemDirs: [daemons] })).toBe("~/site")
  })

  it("returns null for a missing plist, a binary plist, or an unsafe label", () => {
    expect(servedPathForLabel("com.zheref.lan.missing", { home, systemDirs: [] })).toBeNull()
    writeFileSync(join(agents, "com.example.binary.plist"), Buffer.from("bplist00binary"))
    expect(servedPathForLabel("com.example.binary", { home, systemDirs: [] })).toBeNull()
    expect(servedPathForLabel("../../etc/passwd", { home, systemDirs: [] })).toBeNull()
  })

  it("maps card ids to paths and leaves out services without a plist", () => {
    mkdirSync(join(home, "Code", "Lan", "ztyle"), { recursive: true })
    writeFileSync(join(agents, "com.zheref.lan.ztyle.web.plist"), lanctlPlist("z", join(home, "Code", "Lan", "ztyle")))
    const paths = servedPaths({ home, systemDirs: [] })
    expect(paths).toEqual({ ztyle: "~/Code/Lan/ztyle" })
    expect(Object.keys(SERVED_BY)).not.toContain("anteikutv")
  })
})
