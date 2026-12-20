/**
 * `pnpm intranet <command>` — the one-step install, update and removal of the
 * always-on intranet site (ANT#2).
 */
import { homedir, userInfo } from "node:os"
import { join, resolve } from "node:path"
import { Household } from "./household.mts"
import { CREDENTIALS_FILE, CredentialError, writeCredentials } from "./auth.mts"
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
  set-member --user <name> [--password-stdin]
      Create or reset a local Kazoku member. Reusing a name restores its data.
  disable-member --user <name>
      Disable a Kazoku member and revoke access, retaining their data.
  set-password --user <name> [--password-stdin]
      Set the dashboard's own sign-in for service control (ANT#9). Prompts twice
      for the password with no echo (or reads one line from stdin), refuses one
      shorter than 12 characters or a placeholder, and stores only a salted
      scrypt hash in <base>/credentials.json, mode 600. The running server picks
      it up on the next request; nothing restarts.

  common: --base <dir> (default ~/Library/Application Support/AnteikuNET)
          --logs <dir> (default ~/Library/Logs/AnteikuNET)  --label <label> (default ${DEFAULT_LABEL})
`

export class UsageError extends Error {}

export interface Parsed {
  command: "deploy" | "rollback" | "install" | "uninstall" | "status" | "set-password" | "set-member" | "disable-member" | "help"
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
  user: string | null
  passwordStdin: boolean
}

const VALUE_FLAGS = new Set(["--keep", "--scope", "--port", "--host", "--base", "--logs", "--label", "--source", "--user"])
const ALLOWED: Record<Parsed["command"], readonly string[]> = {
  deploy: ["--no-build", "--keep", "--base", "--logs", "--label"],
  rollback: ["--base", "--logs"],
  install: ["--source", "--scope", "--port", "--host", "--keep", "--base", "--logs", "--label"],
  uninstall: ["--scope", "--purge", "--port", "--base", "--logs", "--label"],
  status: ["--port", "--base", "--logs", "--label"],
  "set-member": ["--user", "--password-stdin", "--base"],
  "disable-member": ["--user", "--base"],
  "set-password": ["--user", "--password-stdin", "--base"],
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
    user: null,
    passwordStdin: false,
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
    else if (arg === "--password-stdin") parsed.passwordStdin = true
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
      else if (arg === "--user") parsed.user = value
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
  if (["set-password", "set-member", "disable-member"].includes(command) && !parsed.user) throw new UsageError(command + ": --user <name> is required")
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
  /** Prompt for a secret with no echo; the default reads the terminal. */
  readSecret?: (prompt: string) => Promise<string>
  /** All of stdin, for --password-stdin. */
  readStdin?: () => Promise<string>
}

export interface SecretInput {
  isTTY?: boolean
  setRawMode?(mode: boolean): unknown
  setEncoding(encoding: BufferEncoding): unknown
  on(event: "data", listener: (chunk: string) => void): unknown
  off(event: "data", listener: (chunk: string) => void): unknown
  resume(): unknown
  pause(): unknown
}

/** Read one line from a terminal without echoing it. Ctrl-C cancels. */
export function promptHidden(
  prompt: string,
  io: { input: SecretInput; output: { write(text: string): unknown } } = { input: process.stdin, output: process.stdout },
): Promise<string> {
  const { input, output } = io
  if (!input.isTTY || !input.setRawMode) {
    return Promise.reject(new UsageError("no terminal to prompt on; pipe the password in with --password-stdin"))
  }
  return new Promise((resolvePrompt, rejectPrompt) => {
    let value = ""
    const finish = (error: Error | null) => {
      input.off("data", onData)
      input.setRawMode?.(false)
      input.pause()
      output.write("\n")
      if (error) rejectPrompt(error)
      else resolvePrompt(value)
    }
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n" || ch === "\u0004") return finish(null)
        if (ch === "\u0003") return finish(new Error("cancelled"))
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1)
        else value += ch
      }
    }
    output.write(prompt)
    input.setRawMode?.(true)
    input.setEncoding("utf8")
    input.on("data", onData)
    input.resume()
  })
}

export function readAll(input: NodeJS.ReadableStream = process.stdin): Promise<string> {
  return new Promise((resolveRead, rejectRead) => {
    let text = ""
    input.setEncoding("utf8")
    input.on("data", (chunk: string) => (text += chunk))
    input.once("end", () => resolveRead(text))
    input.once("error", rejectRead)
  })
}

async function setPassword(parsed: Parsed, deps: Deps, path: string, out: (line: string) => void): Promise<number> {
  const member = parsed.command !== "set-password"
  let password: string
  if (parsed.command === "disable-member") password = ""
  else if (parsed.passwordStdin) {
    password = (await (deps.readStdin ?? readAll)()).replace(/\r?\n$/, "")
    if (/[\r\n]/.test(password)) {
      out("error: --password-stdin takes exactly one line")
      return 2
    }
  } else {
    const ask = deps.readSecret ?? ((prompt: string) => promptHidden(prompt))
    password = await ask(member ? "New Kazoku password: " : "New dashboard password: ")
    const again = await ask("Type it again: ")
    if (again !== password) {
      out("error: the two passwords differ; nothing was changed")
      return 1
    }
  }
  try {
    if (member) {
      const db = new Household(path)
      try {
        await db.setMember(parsed.user!, parsed.command === "disable-member" ? null : password)
      } finally {
        db.close()
      }
      out("Kazoku membership updated for " + parsed.user)
      return 0
    }
    await writeCredentials(path, parsed.user as string, password)
  } catch (error) {
    if (error instanceof CredentialError) {
      out(`error: ${error.message}; nothing was changed`)
      return 1
    }
    throw error
  }
  out(`saved the dashboard sign-in for ${parsed.user} to ${path} (mode 600; only a salted hash is stored)`)
  return 0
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
    if (parsed.command === "set-member" || parsed.command === "disable-member") return await setPassword(parsed, deps, layout.base, out)
    if (parsed.command === "set-password") return await setPassword(parsed, deps, join(layout.base, CREDENTIALS_FILE), out)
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
