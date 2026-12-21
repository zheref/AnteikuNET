/**
 * Install, uninstall and inspect the launchd service (ANT#2 AC-1..AC-3, AC-5, AC-6).
 *
 * Everything runs as the owner. The agent scope is acted on directly; the
 * daemon scope needs root, so this module never elevates: it stages the plist
 * and returns the exact `sudo` lines for the owner to run.
 */
import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { request } from "node:http"
import { dirname, join } from "node:path"
import type { Layout } from "./layout.mts"
import { currentRelease } from "./deploy.mts"
import { domainTarget, plistPath, renderPlist, serviceTarget, shellQuote } from "./launchd.mts"
import type { Scope } from "./launchd.mts"

export class ServiceError extends Error {}

export interface ExecResult {
  code: number
  stdout: string
  stderr: string
}
export type Exec = (cmd: string, args: readonly string[]) => Promise<ExecResult>

export const execCommand: Exec = (cmd, args) =>
  new Promise((resolveExec) => {
    execFile(cmd, args, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === "number" ? error.code : 1) : 0
      resolveExec({ code, stdout: String(stdout), stderr: String(stderr) })
    })
  })

export type Probe = (url: string) => Promise<number | null>

export const httpProbe: Probe = (url) =>
  new Promise((resolveProbe) => {
    const req = request(url, { method: "HEAD", timeout: 3000 }, (res) => {
      res.resume()
      resolveProbe(res.statusCode ?? null)
    })
    req.once("timeout", () => req.destroy())
    req.once("error", () => resolveProbe(null))
    req.end()
  })

/** The files launchd runs, copied out of the checkout so no worktree is load-bearing. */
export const RUNTIME_FILES = ["server.mts", "serve.mts", "api.mts", "auth.mts", "control.mts", "household.mts", "kazoku.mts", "mirror.mts", "paths.mts"] as const

export interface ServiceContext {
  layout: Layout
  label: string
  scope: Scope
  home: string
  uid: number
  userName: string
  groupName?: string
  node: string
  host: string
  port: number
  /** Directory holding RUNTIME_FILES in the checkout running the CLI. */
  runtimeSource: string
  /** /Library/LaunchDaemons unless a test points elsewhere. */
  daemonDir?: string
  exec?: Exec
  probe?: Probe
  sleep?: (ms: number) => Promise<void>
  log?: (line: string) => void
}

export interface InstallResult {
  scope: Scope
  plist: string
  changed: boolean
  /** Lines the owner must run (daemon scope only); null when nothing is owed. */
  ownerCommands: string[] | null
}

function pathOf(ctx: ServiceContext, scope: Scope): string {
  return plistPath(scope, ctx.label, ctx.home, ctx.daemonDir)
}

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

async function writeAtomic(path: string, content: string): Promise<boolean> {
  const existing = existsSync(path) ? await readFile(path, "utf8") : null
  if (existing === content) return false
  await mkdir(dirname(path), { recursive: true })
  const temp = `${path}.tmp-${process.pid}`
  await writeFile(temp, content)
  await rename(temp, path)
  return true
}

export async function syncRuntime(ctx: ServiceContext): Promise<boolean> {
  let changed = false
  await mkdir(ctx.layout.runtime, { recursive: true })
  for (const file of RUNTIME_FILES) {
    const from = join(ctx.runtimeSource, file)
    if (!existsSync(from)) throw new ServiceError(`runtime file missing: ${from}`)
    changed = (await writeAtomic(join(ctx.layout.runtime, file), await readFile(from, "utf8"))) || changed
  }
  return changed
}

export function plistFor(ctx: ServiceContext): string {
  return renderPlist({
    label: ctx.label,
    scope: ctx.scope,
    node: ctx.node,
    serveScript: join(ctx.layout.runtime, "serve.mts"),
    root: ctx.layout.current,
    host: ctx.host,
    port: ctx.port,
    workingDirectory: ctx.layout.base,
    stdout: ctx.layout.stdout,
    stderr: ctx.layout.stderr,
    userName: ctx.scope === "daemon" ? ctx.userName : undefined,
    groupName: ctx.scope === "daemon" ? ctx.groupName : undefined,
  })
}

async function launchctl(ctx: ServiceContext, args: string[]): Promise<ExecResult> {
  return (ctx.exec ?? execCommand)("launchctl", args)
}

export async function isLoaded(ctx: ServiceContext, scope: Scope = ctx.scope): Promise<boolean> {
  return (await launchctl(ctx, ["print", serviceTarget(scope, ctx.uid, ctx.label)])).code === 0
}

export async function install(ctx: ServiceContext): Promise<InstallResult> {
  const log = ctx.log ?? (() => {})
  const other: Scope = ctx.scope === "agent" ? "daemon" : "agent"
  if (ctx.scope === "agent" && existsSync(pathOf(ctx, "daemon"))) {
    throw new ServiceError(
      `the system daemon ${ctx.label} is installed; it owns port 80. Uninstall it first (uninstall --scope daemon).`,
    )
  }
  if (!(await currentRelease(ctx.layout))) {
    throw new ServiceError(`nothing is deployed in ${ctx.layout.base}; run deploy <checkout> first`)
  }
  await mkdir(ctx.layout.logs, { recursive: true })
  const runtimeChanged = await syncRuntime(ctx)
  const plist = plistFor(ctx)

  if (ctx.scope === "agent") {
    const path = pathOf(ctx, "agent")
    const plistChanged = await writeAtomic(path, plist)
    const target = serviceTarget("agent", ctx.uid, ctx.label)
    if (await isLoaded(ctx)) {
      // Same label, same domain: replace the loaded job, never add a second one (AC-5).
      log(`replacing loaded ${target}`)
      await launchctl(ctx, ["bootout", target])
      for (let i = 0; i < 20 && (await isLoaded(ctx)); i++) await (ctx.sleep ?? delay)(250)
    }
    let boot = await launchctl(ctx, ["bootstrap", domainTarget("agent", ctx.uid), path])
    for (let i = 0; boot.code !== 0 && i < 5; i++) {
      await (ctx.sleep ?? delay)(500)
      boot = await launchctl(ctx, ["bootstrap", domainTarget("agent", ctx.uid), path])
    }
    if (boot.code !== 0) {
      throw new ServiceError(`launchctl bootstrap failed (${boot.code}): ${boot.stderr.trim() || boot.stdout.trim()}`)
    }
    // Without this the job runs now but stays disabled at the next login if it was ever disabled.
    const enable = await launchctl(ctx, ["enable", target])
    if (enable.code !== 0) {
      throw new ServiceError(`launchctl enable ${target} failed (${enable.code}): ${enable.stderr.trim()}`)
    }
    log(`loaded ${target} from ${path}`)
    return { scope: "agent", plist: path, changed: plistChanged || runtimeChanged, ownerCommands: null }
  }

  // Daemon: stage, never elevate.
  const staged = join(ctx.layout.staged, `${ctx.label}.plist`)
  const stagedChanged = await writeAtomic(staged, plist)
  const installed = pathOf(ctx, "daemon")
  const target = serviceTarget("daemon", ctx.uid, ctx.label)
  const commands: string[] = []
  if (existsSync(pathOf(ctx, other)) || (await isLoaded(ctx, other))) {
    commands.push(
      `launchctl bootout ${serviceTarget(other, ctx.uid, ctx.label)}`,
      `rm -f ${shellQuote(pathOf(ctx, other))}`,
    )
  }
  const current = existsSync(installed) ? await readFile(installed, "utf8").catch(() => null) : null
  if (current === plist && (await isLoaded(ctx, "daemon"))) {
    // The installed job is already this one: only the server code moved, so a restart loads it.
    if (runtimeChanged) commands.push(`sudo launchctl kickstart -k ${target}`)
    return {
      scope: "daemon",
      plist: staged,
      changed: stagedChanged || runtimeChanged,
      ownerCommands: commands.length ? commands : null,
    }
  }
  if (existsSync(installed)) commands.push(`sudo launchctl bootout ${target}`)
  commands.push(
    `sudo install -m 0644 -o root -g wheel ${shellQuote(staged)} ${shellQuote(installed)}`,
    `sudo launchctl bootstrap system ${shellQuote(installed)}`,
    `sudo launchctl enable ${target}`,
  )
  return { scope: "daemon", plist: staged, changed: stagedChanged || runtimeChanged, ownerCommands: commands }
}

export interface UninstallResult {
  scope: Scope
  removed: string[]
  ownerCommands: string[] | null
}

export async function uninstall(ctx: ServiceContext, options: { purge?: boolean } = {}): Promise<UninstallResult> {
  const removed: string[] = []
  let ownerCommands: string[] | null = null
  if (ctx.scope === "agent") {
    const target = serviceTarget("agent", ctx.uid, ctx.label)
    if (await isLoaded(ctx)) {
      const out = await launchctl(ctx, ["bootout", target])
      if (out.code !== 0 && (await isLoaded(ctx))) {
        throw new ServiceError(`launchctl bootout failed (${out.code}): ${out.stderr.trim()}`)
      }
      removed.push(target)
    }
    const path = pathOf(ctx, "agent")
    if (existsSync(path)) {
      await rm(path, { force: true })
      removed.push(path)
    }
  } else {
    const installed = pathOf(ctx, "daemon")
    ownerCommands = [`sudo launchctl bootout ${serviceTarget("daemon", ctx.uid, ctx.label)}`, `sudo rm -f ${shellQuote(installed)}`]
  }
  if (options.purge) {
    if (ownerCommands) {
      ownerCommands.push(`rm -rf ${shellQuote(ctx.layout.base)} ${shellQuote(ctx.layout.logs)}`)
    } else {
      await rm(ctx.layout.base, { recursive: true, force: true })
      await rm(ctx.layout.logs, { recursive: true, force: true })
      removed.push(ctx.layout.base, ctx.layout.logs)
    }
  }
  return { scope: ctx.scope, removed, ownerCommands }
}

export interface Status {
  agent: { plist: boolean; loaded: boolean; state: string | null; pid: number | null; runs: number | null }
  daemon: { plist: boolean; loaded: boolean; state: string | null; pid: number | null; runs: number | null }
  release: string | null
  http: number | null
}

export function parsePrint(output: string): { state: string | null; pid: number | null; runs: number | null } {
  const state = /^\s*state = (\S+)/m.exec(output)?.[1] ?? null
  const pid = /^\s*pid = (\d+)/m.exec(output)?.[1]
  const runs = /^\s*runs = (\d+)/m.exec(output)?.[1]
  return { state, pid: pid ? Number(pid) : null, runs: runs ? Number(runs) : null }
}

export async function status(ctx: ServiceContext): Promise<Status> {
  const read = async (scope: Scope) => {
    const out = await launchctl(ctx, ["print", serviceTarget(scope, ctx.uid, ctx.label)])
    const parsed = out.code === 0 ? parsePrint(out.stdout) : { state: null, pid: null, runs: null }
    return { plist: existsSync(pathOf(ctx, scope)), loaded: out.code === 0, ...parsed }
  }
  let release: string | null = null
  try {
    release = await currentRelease(ctx.layout)
  } catch {
    release = null
  }
  return {
    agent: await read("agent"),
    daemon: await read("daemon"),
    release,
    http: await (ctx.probe ?? httpProbe)(`http://127.0.0.1:${ctx.port}/`),
  }
}
