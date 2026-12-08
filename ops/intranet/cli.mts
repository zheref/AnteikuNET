/**
 * `pnpm intranet <command>` — the one-step install, update and removal of the
 * always-on intranet site (ANT#2).
 */
import { homedir, userInfo } from "node:os"
import { resolve } from "node:path"
import { DEFAULT_HOST, DEFAULT_KEEP, DEFAULT_LABEL, DEFAULT_PORT, defaultBase, defaultLogs, layoutFor } from "./layout.mts"
import { deploy as runDeploy, rollback as runRollback } from "./deploy.mts"
import type { DeployOptions, DeployResult } from "./deploy.mts"
import { install as runInstall, status as runStatus, uninstall as runUninstall } from "./service.mts"
import type { InstallResult, ServiceContext, Status, UninstallResult } from "./service.mts"
import type { Scope } from "./launchd.mts"

export const USAGE = `usage: pnpm intranet <command> [options]

  deploy <checkout> [--no-build] [--keep <n>]
      Build <checkout> (pnpm install first when it has no node_modules), copy its
      public/ into a new release and switch the live site to it atomically.
      The running service picks it up on the next request; nothing restarts.
  rollback [<release-id>]
      Switch the live site back to <release-id>, or to the release deployed before
      the live one. Atomic, like deploy; nothing is rebuilt or restarted.
  install [--source <checkout>] [--scope agent|daemon] [--port <n>] [--host <addr>]
      Deploy --source when given, copy the server into the deploy directory and
      load the launchd job. Safe to run again: it replaces the job, never adds one.
      agent (default): a LaunchAgent, no elevation, runs while the owner is logged in.
      daemon: a LaunchDaemon that starts at boot; prints the sudo lines to run.
  uninstall [--scope agent|daemon] [--purge]
      Stop the job and remove it from launchd; --purge also deletes the deploy
      directory and logs.
  status
      The job in both scopes, the live release and an HTTP probe of 127.0.0.1.

  common: --base <dir> (default ~/Library/Application Support/AnteikuNET)
          --logs <dir> (default ~/Library/Logs/AnteikuNET)  --label <label> (default ${DEFAULT_LABEL})
`

export class UsageError extends Error {}

export interface Parsed {
  command: "deploy" | "rollback" | "install" | "uninstall" | "status" | "help"
  source: string | null
  release: string | null
  build: boolean
  keep: number
  scope: Scope
  port: number
  host: string
  purge: boolean
  base: string | null
  logs: string | null
  label: string
}

const VALUE_FLAGS = new Set(["--keep", "--scope", "--port", "--host", "--base", "--logs", "--label", "--source"])
const ALLOWED: Record<Parsed["command"], readonly string[]> = {
  deploy: ["--no-build", "--keep", "--base", "--logs", "--label"],
  rollback: ["--base", "--logs"],
  install: ["--source", "--scope", "--port", "--host", "--keep", "--base", "--logs", "--label"],
  uninstall: ["--scope", "--purge", "--port", "--base", "--logs", "--label"],
  status: ["--port", "--base", "--logs", "--label"],
  help: [],
}

function integer(flag: string, value: string, min: number, max: number): number {
  const n = Number(value)
  if (!Number.isInteger(n) || n < min || n > max) throw new UsageError(`${flag}: expected an integer ${min}..${max}, got '${value}'`)
  return n
}

export function parseArgs(argv: readonly string[]): Parsed {
  const [command, ...rest] = argv
  const parsed: Parsed = {
    command: "help",
    source: null,
    release: null,
    build: true,
    keep: DEFAULT_KEEP,
    scope: "agent",
    port: DEFAULT_PORT,
    host: DEFAULT_HOST,
    purge: false,
    base: null,
    logs: null,
    label: DEFAULT_LABEL,
  }
  if (command === undefined || command === "help" || command === "--help" || command === "-h") return parsed
  if (!(command in ALLOWED) || command === "help") throw new UsageError(`unknown command '${command}'`)
  parsed.command = command as Parsed["command"]
  const positional: string[] = []
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]
    if (!arg.startsWith("--")) {
      positional.push(arg)
      continue
    }
    if (!ALLOWED[parsed.command].includes(arg)) throw new UsageError(`${command}: unknown option '${arg}'`)
    if (arg === "--no-build") parsed.build = false
    else if (arg === "--purge") parsed.purge = true
    else if (VALUE_FLAGS.has(arg)) {
      const value = rest[++i]
      if (value === undefined || value.startsWith("--")) throw new UsageError(`${arg} needs a value`)
      if (arg === "--keep") parsed.keep = integer(arg, value, 1, 100)
      else if (arg === "--port") parsed.port = integer(arg, value, 1, 65535)
      else if (arg === "--host") parsed.host = value
      else if (arg === "--base") parsed.base = value
      else if (arg === "--logs") parsed.logs = value
      else if (arg === "--label") parsed.label = value
      else if (arg === "--source") parsed.source = value
      else if (arg === "--scope") {
        if (value !== "agent" && value !== "daemon") throw new UsageError(`--scope: expected agent or daemon, got '${value}'`)
        parsed.scope = value
      }
    }
  }
  if (parsed.command === "deploy") {
    if (positional.length !== 1) throw new UsageError("deploy: expected exactly one <checkout> path")
    parsed.source = positional[0]
  } else if (parsed.command === "rollback") {
    if (positional.length > 1) throw new UsageError("rollback: expected at most one <release-id>")
    parsed.release = positional[0] ?? null
  } else if (positional.length > 0) {
    throw new UsageError(`${command}: unexpected argument '${positional[0]}'`)
  }
  return parsed
}

export interface Deps {
  runtimeSource: string
  cwd?: string
  home?: string
  uid?: number
  userName?: string
  node?: string
  out?: (line: string) => void
  deploy?: (options: DeployOptions) => Promise<DeployResult>
  install?: (ctx: ServiceContext) => Promise<InstallResult>
  uninstall?: (ctx: ServiceContext, options: { purge?: boolean }) => Promise<UninstallResult>
  status?: (ctx: ServiceContext) => Promise<Status>
  rollback?: typeof runRollback
}

function printOwnerCommands(out: (line: string) => void, commands: string[] | null): void {
  if (!commands) return
  out("")
  out("Run these yourself (root is needed for the system daemon; this tool never elevates):")
  for (const line of commands) out(`  ${line}`)
}

/** Returns the process exit code: 0 ok, 1 failed, 2 usage. */
export async function main(argv: readonly string[], deps: Deps): Promise<number> {
  const out = deps.out ?? ((line: string) => console.log(line))
  let parsed: Parsed
  try {
    parsed = parseArgs(argv)
  } catch (error) {
    out(`error: ${(error as Error).message}`)
    out(USAGE)
    return 2
  }
  if (parsed.command === "help") {
    out(USAGE)
    return 0
  }
  const cwd = deps.cwd ?? process.cwd()
  const home = deps.home ?? homedir()
  const layout = layoutFor(
    parsed.base ? resolve(cwd, parsed.base) : defaultBase(home),
    parsed.logs ? resolve(cwd, parsed.logs) : defaultLogs(home),
  )
  const info = deps.userName === undefined || deps.uid === undefined ? userInfo({ encoding: "utf8" }) : null
  const ctx: ServiceContext = {
    layout,
    label: parsed.label,
    scope: parsed.scope,
    home,
    uid: deps.uid ?? (info as { uid: number }).uid,
    userName: deps.userName ?? (info as { username: string }).username,
    groupName: "staff",
    node: deps.node ?? process.execPath,
    host: parsed.host,
    port: parsed.port,
    runtimeSource: deps.runtimeSource,
    log: out,
  }
  try {
    if (parsed.command === "deploy" || (parsed.command === "install" && parsed.source)) {
      const result = await (deps.deploy ?? runDeploy)({
        source: resolve(cwd, parsed.source as string),
        layout,
        build: parsed.build,
        keep: parsed.keep,
        node: ctx.node,
        log: out,
      })
      out(`deployed ${result.release} -> ${layout.current}`)
      if (result.pruned.length) out(`pruned ${result.pruned.join(", ")}`)
    }
    if (parsed.command === "rollback") {
      const result = await (deps.rollback ?? runRollback)(layout, parsed.release ?? undefined)
      out(`live: ${result.to} (was ${result.from ?? "none"})`)
    } else if (parsed.command === "install") {
      const result = await (deps.install ?? runInstall)(ctx)
      out(`installed ${parsed.scope} ${ctx.label} (${result.plist})`)
      printOwnerCommands(out, result.ownerCommands)
    } else if (parsed.command === "uninstall") {
      const result = await (deps.uninstall ?? runUninstall)(ctx, { purge: parsed.purge })
      out(result.removed.length ? `removed ${result.removed.join(", ")}` : "nothing to remove")
      printOwnerCommands(out, result.ownerCommands)
    } else if (parsed.command === "status") {
      const s = await (deps.status ?? runStatus)(ctx)
      for (const scope of ["agent", "daemon"] as const) {
        const row = s[scope]
        out(
          `${scope.padEnd(6)} plist=${row.plist ? "yes" : "no"} loaded=${row.loaded ? "yes" : "no"}` +
            (row.loaded ? ` state=${row.state ?? "?"} pid=${row.pid ?? "-"} runs=${row.runs ?? "?"}` : ""),
        )
      }
      out(`release ${s.release ?? "none"}`)
      out(`http    http://127.0.0.1:${ctx.port}/ -> ${s.http ?? "no answer"}`)
      return s.http !== null && s.http < 500 ? 0 : 1
    }
    return 0
  } catch (error) {
    out(`error: ${(error as Error).message}`)
    return 1
  }
}
