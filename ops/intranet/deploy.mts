/**
 * Land a checkout's build in the service's deploy directory (ANT#2 AC-1, AC-4).
 *
 * The update is atomic: the build is copied into a NEW release directory under
 * a hidden name, renamed into place, and only then does `current` move, by
 * renaming a fresh symlink over the old one (rename(2) replaces it in one
 * step). The server resolves `current` per request, so visitors see either the
 * old release or the new one, never a half-written copy, and nothing restarts.
 */
import { spawn, execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { cp, lstat, mkdir, readdir, readlink, rename, rm, symlink, writeFile } from "node:fs/promises"
import { basename, join, resolve } from "node:path"
import type { Layout } from "./layout.mts"

export class DeployError extends Error {}

export type Runner = (exe: string, args: readonly string[], cwd: string) => Promise<number>
export type Describer = (source: string) => Promise<{ commit: string | null; branch: string | null }>

export const spawnRunner: Runner = (exe, args, cwd) =>
  new Promise((resolveRun, rejectRun) => {
    const child = spawn(exe, args, { cwd, stdio: "inherit" })
    child.once("error", rejectRun)
    child.once("exit", (code, signal) => resolveRun(code ?? (signal ? 128 : 1)))
  })

function git(source: string, args: string[]): Promise<string | null> {
  return new Promise((resolveGit) => {
    execFile("git", ["-C", source, ...args], (error, stdout) => resolveGit(error ? null : stdout.trim() || null))
  })
}

export const gitDescriber: Describer = async (source) => ({
  commit: await git(source, ["rev-parse", "--short=12", "HEAD"]),
  branch: await git(source, ["branch", "--show-current"]),
})

export interface DeployOptions {
  source: string
  layout: Layout
  /** Build the checkout first (the default). Off: deploy its existing public/. */
  build?: boolean
  /** Releases to keep, the live one included. */
  keep?: number
  node?: string
  pnpm?: string
  run?: Runner
  describe?: Describer
  now?: () => Date
  log?: (line: string) => void
}

export interface DeployResult {
  release: string
  releaseDir: string
  previous: string | null
  pruned: string[]
}

export function releaseId(now: Date, commit: string | null): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(".", "")
  return commit ? `${stamp}-${commit.slice(0, 12)}` : stamp
}

export function assertCheckout(source: string): void {
  if (!existsSync(join(source, "package.json"))) {
    throw new DeployError(`${source} is not a checkout of the site: no package.json`)
  }
  if (!["gatsby-config.ts", "gatsby-config.js", "gatsby-config.mjs"].some((f) => existsSync(join(source, f)))) {
    throw new DeployError(`${source} is not a Gatsby checkout: no gatsby-config`)
  }
}

/** The release `current` points at, or null when nothing is deployed. Refuses a non-symlink. */
export async function currentRelease(layout: Layout): Promise<string | null> {
  let info
  try {
    info = await lstat(layout.current)
  } catch {
    return null
  }
  if (!info.isSymbolicLink()) {
    throw new DeployError(`${layout.current} exists and is not a symlink; refusing to replace it`)
  }
  return basename(await readlink(layout.current))
}

/** Point `current` at releases/<id> in one rename. */
export async function activate(layout: Layout, id: string): Promise<void> {
  const target = join(layout.releases, id)
  if (!existsSync(join(target, "index.html"))) throw new DeployError(`release ${id} has no index.html`)
  await currentRelease(layout) // refuses a real directory at `current`
  const temp = join(layout.base, `.current-${process.pid}-${Date.now()}`)
  await symlink(join("releases", id), temp)
  try {
    await rename(temp, layout.current)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
}

export async function listReleases(layout: Layout): Promise<string[]> {
  if (!existsSync(layout.releases)) return []
  const entries = await readdir(layout.releases, { withFileTypes: true })
  return entries
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort()
}

export async function prune(layout: Layout, keep: number, live: string): Promise<string[]> {
  const removed: string[] = []
  if (existsSync(layout.releases)) {
    for (const entry of await readdir(layout.releases)) {
      if (entry.startsWith(".incoming-")) {
        await rm(join(layout.releases, entry), { recursive: true, force: true })
      }
    }
  }
  const releases = await listReleases(layout)
  const excess = releases.filter((r) => r !== live).slice(0, Math.max(0, releases.length - Math.max(1, keep)))
  for (const id of excess) {
    await rm(join(layout.releases, id), { recursive: true, force: true })
    await rm(join(layout.releases, `${id}.json`), { force: true })
    removed.push(id)
  }
  return removed
}

export async function deploy(options: DeployOptions): Promise<DeployResult> {
  const log = options.log ?? (() => {})
  const run = options.run ?? spawnRunner
  const describe = options.describe ?? gitDescriber
  const source = resolve(options.source)
  const { layout } = options
  assertCheckout(source)
  const previous = await currentRelease(layout)

  if (options.build ?? true) {
    if (!existsSync(join(source, "node_modules", "gatsby", "cli.js"))) {
      log(`installing dependencies in ${source}`)
      const code = await run(options.pnpm ?? "pnpm", ["install", "--frozen-lockfile"], source)
      if (code !== 0) throw new DeployError(`pnpm install --frozen-lockfile failed with exit ${code}`)
    }
    log(`building ${source}`)
    const code = await run(options.node ?? process.execPath, ["node_modules/gatsby/cli.js", "build"], source)
    if (code !== 0) throw new DeployError(`gatsby build failed with exit ${code}; nothing was deployed`)
  }

  const publicDir = join(source, "public")
  if (!existsSync(join(publicDir, "index.html"))) {
    throw new DeployError(`${publicDir} has no index.html; build the checkout first`)
  }

  const meta = await describe(source)
  const now = (options.now ?? (() => new Date()))()
  const id = releaseId(now, meta.commit)
  const releaseDir = join(layout.releases, id)
  if (existsSync(releaseDir)) throw new DeployError(`release ${id} already exists`)
  await mkdir(layout.releases, { recursive: true })

  const incoming = join(layout.releases, `.incoming-${id}`)
  await rm(incoming, { recursive: true, force: true })
  log(`copying ${publicDir} -> ${releaseDir}`)
  await cp(publicDir, incoming, { recursive: true })
  await rename(incoming, releaseDir)
  await writeFile(
    join(layout.releases, `${id}.json`),
    JSON.stringify({ id, source, commit: meta.commit, branch: meta.branch, deployedAt: now.toISOString() }, null, 2) + "\n",
  )

  await activate(layout, id)
  log(`live: ${id}${previous ? ` (was ${previous})` : ""}`)
  const pruned = await prune(layout, options.keep ?? 5, id)
  return { release: id, releaseDir, previous, pruned }
}
