/** @jest-environment node */
import { existsSync, mkdirSync, readFileSync, readlinkSync, readdirSync, utimesSync } from "node:fs"
import { join } from "node:path"
import {
  DeployError,
  activate,
  assertCheckout,
  currentRelease,
  deploy,
  gitDescriber,
  listReleases,
  prune,
  releaseId,
  rollback,
  spawnRunner,
} from "../../../ops/intranet/deploy.mts"
import type { Runner } from "../../../ops/intranet/deploy.mts"
import { layoutFor } from "../../../ops/intranet/layout.mts"
import type { Layout } from "../../../ops/intranet/layout.mts"
import { removeDir, tempDir, writeTree } from "./helpers"

let root: string
let source: string
let layout: Layout
let clock: number

const describe0 = async () => ({ commit: "abc123def4567890", branch: "main" })
const now = () => new Date(Date.UTC(2026, 11, 8, 12, 0, 0, clock++))

beforeEach(() => {
  root = tempDir()
  source = join(root, "checkout")
  writeTree(source, {
    "package.json": "{}",
    "gatsby-config.ts": "export default {}",
    "public/index.html": "<h1>v1</h1>",
    "public/static/a.js": "a",
  })
  layout = layoutFor(join(root, "deploy"), join(root, "logs"))
  clock = 0
})

afterEach(() => removeDir(root))

describe("deploy", () => {
  it("copies public/ into a new release and points current at it (AC-1)", async () => {
    const result = await deploy({ source, layout, build: false, describe: describe0, now })
    expect(result.release).toBe("20261208T120000000Z-abc123def456")
    expect(result.previous).toBeNull()
    expect(readlinkSync(layout.current)).toBe(join("releases", result.release))
    expect(readFileSync(join(layout.current, "index.html"), "utf8")).toBe("<h1>v1</h1>")
    expect(readFileSync(join(layout.current, "static", "a.js"), "utf8")).toBe("a")
    const meta = JSON.parse(readFileSync(join(layout.releases, `${result.release}.json`), "utf8"))
    expect(meta).toMatchObject({ commit: "abc123def4567890", branch: "main", source })
    // The metadata sits beside the release, never inside the served tree.
    expect(existsSync(join(layout.current, `${result.release}.json`))).toBe(false)
  })

  it("switches to the newer build and keeps the old one for rollback (AC-4)", async () => {
    const first = await deploy({ source, layout, build: false, describe: describe0, now })
    writeTree(source, { "public/index.html": "<h1>v2</h1>" })
    const second = await deploy({ source, layout, build: false, describe: describe0, now })
    expect(second.previous).toBe(first.release)
    expect(readFileSync(join(layout.current, "index.html"), "utf8")).toBe("<h1>v2</h1>")
    expect(readFileSync(join(layout.releases, first.release, "index.html"), "utf8")).toBe("<h1>v1</h1>")
    await activate(layout, first.release)
    expect(await currentRelease(layout)).toBe(first.release)
  })

  it("prunes beyond --keep, never the live release, and clears only abandoned incoming copies", async () => {
    mkdirSync(join(layout.releases, ".incoming-stale"), { recursive: true })
    mkdirSync(join(layout.releases, ".incoming-concurrent"), { recursive: true })
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000)
    utimesSync(join(layout.releases, ".incoming-stale"), old, old)
    const ids: string[] = []
    for (let i = 0; i < 4; i++) ids.push((await deploy({ source, layout, build: false, keep: 2, describe: describe0, now })).release)
    expect(await listReleases(layout)).toEqual(ids.slice(2))
    // A younger copy may be another deploy still copying: left alone.
    expect(readdirSync(layout.releases).filter((n) => n.startsWith("."))).toEqual([".incoming-concurrent"])
    expect(existsSync(join(layout.releases, `${ids[0]}.json`))).toBe(false)
    // Rolled back to the oldest kept release: prune keeps it and removes the newer one.
    await activate(layout, ids[2])
    writeTree(join(layout.releases, "29990101T000000000Z"), { "index.html": "x" })
    expect(await prune(layout, 2, ids[2])).toEqual([ids[3]])
    // Never fewer than two: the release just replaced stays on disk through the switch.
    expect(await prune(layout, 1, ids[2])).toEqual([])
    expect(await listReleases(layout)).toEqual([ids[2], "29990101T000000000Z"])
  })

  it("rolls back to the release before the live one, or to a named one (AC-4)", async () => {
    await expect(rollback(layout)).rejects.toThrow("no earlier release")
    const first = await deploy({ source, layout, build: false, describe: describe0, now })
    await expect(rollback(layout)).rejects.toThrow("no earlier release")
    writeTree(source, { "public/index.html": "<h1>v2</h1>" })
    const second = await deploy({ source, layout, build: false, describe: describe0, now })
    expect(await rollback(layout)).toEqual({ from: second.release, to: first.release })
    expect(readFileSync(join(layout.current, "index.html"), "utf8")).toBe("<h1>v1</h1>")
    expect(await rollback(layout, second.release)).toEqual({ from: first.release, to: second.release })
    await expect(rollback(layout, "../../etc")).rejects.toThrow("invalid release id")
    await expect(rollback(layout, "missing")).rejects.toThrow("has no index.html")
  })

  it("installs dependencies when missing, then builds, through the runner", async () => {
    const calls: string[] = []
    const run: Runner = async (exe, args, cwd) => {
      calls.push(`${exe} ${args.join(" ")} @${cwd}`)
      return 0
    }
    await deploy({ source, layout, run, node: "/n/node", pnpm: "/p/pnpm", describe: describe0, now })
    expect(calls).toEqual([
      `/p/pnpm install --frozen-lockfile @${source}`,
      `/n/node node_modules/gatsby/cli.js build @${source}`,
    ])
    calls.length = 0
    writeTree(source, { "node_modules/gatsby/cli.js": "" })
    await deploy({ source, layout, run, node: "/n/node", describe: describe0, now })
    expect(calls).toEqual([`/n/node node_modules/gatsby/cli.js build @${source}`])
  })

  it("leaves the live release untouched when the build or install fails", async () => {
    const first = await deploy({ source, layout, build: false, describe: describe0, now })
    await expect(deploy({ source, layout, run: async () => 3, describe: describe0, now })).rejects.toThrow(
      "pnpm install --frozen-lockfile failed with exit 3",
    )
    writeTree(source, { "node_modules/gatsby/cli.js": "" })
    await expect(deploy({ source, layout, run: async () => 1, describe: describe0, now })).rejects.toThrow(
      "gatsby build failed with exit 1",
    )
    expect(await currentRelease(layout)).toBe(first.release)
  })

  it("refuses a directory that is not a site checkout, or has no build", async () => {
    await expect(deploy({ source: root, layout, build: false })).rejects.toThrow("no package.json")
    writeTree(root, { "package.json": "{}" })
    expect(() => assertCheckout(root)).toThrow(DeployError)
    expect(() => assertCheckout(root)).toThrow("no gatsby-config")
    removeDir(join(source, "public"))
    await expect(deploy({ source, layout, build: false, describe: describe0 })).rejects.toThrow("has no index.html")
  })

  it("refuses to replace a real directory at current, and a duplicate release id", async () => {
    mkdirSync(layout.current, { recursive: true })
    await expect(deploy({ source, layout, build: false, describe: describe0, now })).rejects.toThrow("is not a symlink")
    removeDir(layout.current)
    const fixed = () => new Date(Date.UTC(2026, 0, 1))
    await deploy({ source, layout, build: false, describe: describe0, now: fixed })
    await expect(deploy({ source, layout, build: false, describe: describe0, now: fixed })).rejects.toThrow("already exists")
  })

  it("refuses to activate a release with no index.html", async () => {
    mkdirSync(join(layout.releases, "empty"), { recursive: true })
    await expect(activate(layout, "empty")).rejects.toThrow("has no index.html")
    expect(await listReleases(layoutFor(join(root, "none"), root))).toEqual([])
  })
})

describe("releaseId", () => {
  it("is sortable and carries the commit when known", () => {
    const at = new Date(Date.UTC(2026, 11, 8, 9, 5, 7, 42))
    expect(releaseId(at, null)).toBe("20261208T090507042Z")
    expect(releaseId(at, "0123456789abcdef")).toBe("20261208T090507042Z-0123456789ab")
  })
})

describe("real runner and describer", () => {
  it("reports a spawned process's exit code", async () => {
    expect(await spawnRunner(process.execPath, ["-e", "process.exit(7)"], root)).toBe(7)
    await expect(spawnRunner(join(root, "missing-binary"), [], root)).rejects.toThrow()
  })

  it("reads nothing from a directory that is not a git checkout", async () => {
    expect(await gitDescriber(root)).toEqual({ commit: null, branch: null })
  })
})
