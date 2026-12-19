/**
 * Start, stop and restart the LAN services from the dashboard (ANT#9).
 *
 * Self-contained like server.mts (Node built-ins only), because the install
 * step copies it into the service's runtime directory.
 *
 * Only the services in CONTROLLABLE can be acted on, and only by the three
 * ACTIONS (AC-5). Each one is a per-user launchd agent that ~/Code/Lan/bin/lanctl
 * installed in the owner's GUI session (`gui/<uid>`). Every action runs one
 * fixed `launchctl` argv through execFile, with no shell, so nothing a request
 * carries is ever interpolated into a command.
 *
 * lanctl owns these agents: their labels, plists and builds. This module only
 * loads, kicks and unloads what lanctl installed, and differs from lanctl on
 * purpose in two ways. Start never rebuilds (ANT#9 OQ-5) and never runs
 * `lanctl up`, and restart is `kickstart -k` on the loaded job, whereas
 * `lanctl restart` boots the agent out, REWRITES its plist from the caller's
 * PATH and loads it again. The intranet server's PATH is launchd's minimal one,
 * so calling lanctl from here would write a broken PATH into the agent. Neither
 * action repeats lanctl's check that another process holds the service's port.
 *
 * When the owner is logged out, `gui/<uid>` does not exist, and every action is
 * refused with a reason the page shows (OQ-4). No helper daemon is involved.
 */
import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"

export type Action = "start" | "stop" | "restart"
export const ACTIONS: readonly Action[] = ["start", "stop", "restart"]

/** launchd's view of an agent: running (has a pid) or stopped (unloaded, or loaded with no pid). */
export type AgentState = "running" | "stopped"

/**
 * The fixed list (ANT#9 AC-5, "Key entities"): a card's id in the catalog
 * (src/data/services.json, its name slugified) mapped to the launchd label
 * `com.zheref.lan.<product>.<service>` that lanctl gives it. Almighty
 * and AnteikuNET itself are deliberately absent.
 */
export const CONTROLLABLE: Readonly<Record<string, string>> = Object.freeze({
  gymkai: "com.zheref.lan.gymkai.web",
  "gymkai-expo-go": "com.zheref.lan.gymkai.expo",
  filo: "com.zheref.lan.filo.web",
  "kro-web": "com.zheref.lan.kro-pwa.web",
  ztyle: "com.zheref.lan.ztyle.web",
  "ztyle-expo-go": "com.zheref.lan.ztyle-expo.expo",
  swiftcheats: "com.zheref.lan.swift-cheatsheets.web",
})

/** By absolute path, never looked up through PATH. */
export const LAUNCHCTL = "/bin/launchctl"

export const UNREACHABLE_REASON =
  "The owner is not logged in to the Mac Studio, or the intranet server cannot reach that login session, so services cannot be started or stopped right now."

export interface ExecResult {
  code: number
  stdout: string
  stderr: string
}
export type Exec = (cmd: string, args: readonly string[]) => Promise<ExecResult>

export const execCommand: Exec = (cmd, args) =>
  new Promise((resolveExec) => {
    execFile(cmd, args, { timeout: 15_000 }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === "number" ? error.code : 1) : 0
      resolveExec({ code, stdout: String(stdout), stderr: String(stderr) })
    })
  })

export function isAction(value: string): value is Action {
  return (ACTIONS as readonly string[]).includes(value)
}

export function labelFor(id: string, table: Readonly<Record<string, string>> = CONTROLLABLE): string | null {
  return Object.prototype.hasOwnProperty.call(table, id) ? table[id] : null
}

/**
 * The `services = { ... }` block of `launchctl print gui/<uid>`: one line per
 * loaded job, `<pid> <last exit> <label>`, where a pid of 0 or "-" means it is
 * loaded but not running. Returns label -> pid (0 when not running).
 */
export function parseDomainServices(output: string): Map<string, number> {
  const pids = new Map<string, number>()
  const lines = output.split("\n")
  const start = lines.findIndex((line) => /^\s*services = \{\s*$/.test(line))
  if (start < 0) return pids
  for (const line of lines.slice(start + 1)) {
    if (/^\s*\}\s*$/.test(line)) break
    const match = /^\s*(\d+|-)\s+(-?\d+|-|\(\w+\))\s+(\S+)\s*$/.exec(line)
    if (match) pids.set(match[3], match[1] === "-" ? 0 : Number(match[1]))
  }
  return pids
}

export interface Snapshot {
  available: boolean
  reason: string | null
  services: Record<string, AgentState>
}

export type ActResult =
  | { ok: true; id: string; action: Action; state: AgentState }
  | { ok: false; status: 404 | 409 | 502 | 503; error: string }

export interface ControllerOptions {
  uid: number
  home: string
  exec?: Exec
  table?: Readonly<Record<string, string>>
  sleep?: (ms: number) => Promise<void>
  /** How long to wait for launchd to show the requested state. */
  settleMs?: number
}

export interface Controller {
  readonly ids: readonly string[]
  snapshot(): Promise<Snapshot>
  act(id: string, action: string): Promise<ActResult>
}

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function firstLine(text: string): string {
  return (text.trim().split("\n")[0] ?? "").slice(0, 200)
}

export function createController(options: ControllerOptions): Controller {
  const exec = options.exec ?? execCommand
  const table = options.table ?? CONTROLLABLE
  const sleep = options.sleep ?? delay
  const settleMs = options.settleMs ?? 6000
  const domain = `gui/${options.uid}`
  const busy = new Set<string>()
  const ids = Object.freeze(Object.keys(table))

  async function read(): Promise<Map<string, number> | null> {
    const out = await exec(LAUNCHCTL, ["print", domain])
    return out.code === 0 ? parseDomainServices(out.stdout) : null
  }

  function stateOf(pids: Map<string, number>, label: string): AgentState {
    return (pids.get(label) ?? 0) > 0 ? "running" : "stopped"
  }

  async function snapshot(): Promise<Snapshot> {
    const pids = await read()
    if (!pids) return { available: false, reason: UNREACHABLE_REASON, services: {} }
    const services: Record<string, AgentState> = {}
    for (const id of ids) services[id] = stateOf(pids, table[id])
    return { available: true, reason: null, services }
  }

  async function run(args: string[]): Promise<string | null> {
    const out = await exec(LAUNCHCTL, args)
    if (out.code === 0) return null
    const detail = firstLine(out.stderr) || firstLine(out.stdout)
    return `launchctl ${args[0]} failed (exit ${out.code})${detail ? `: ${detail}` : ""}`
  }

  async function start(label: string, loaded: boolean, restart: boolean): Promise<string | null> {
    if (loaded) return run(restart ? ["kickstart", "-k", `${domain}/${label}`] : ["kickstart", `${domain}/${label}`])
    const plist = join(options.home, "Library", "LaunchAgents", `${label}.plist`)
    if (!existsSync(plist)) return `this service is not installed on the Mac Studio (run lanctl up once to install it)`
    return run(["bootstrap", domain, plist])
  }

  async function act(id: string, action: string): Promise<ActResult> {
    const label = labelFor(id, table)
    if (!label || !isAction(action)) return { ok: false, status: 404, error: "No such service or action." }
    if (busy.has(id)) return { ok: false, status: 409, error: "Another action on this service is still running." }
    busy.add(id)
    try {
      const pids = await read()
      if (!pids) return { ok: false, status: 503, error: UNREACHABLE_REASON }
      const loaded = pids.has(label)
      const running = stateOf(pids, label) === "running"
      let failure: string | null = null
      if (action === "stop") {
        if (loaded) failure = await run(["bootout", `${domain}/${label}`])
      } else if (action === "start") {
        if (!running) failure = await start(label, loaded, false)
      } else {
        failure = await start(label, loaded, true)
      }
      if (failure) return { ok: false, status: 502, error: failure }
      const want: AgentState = action === "stop" ? "stopped" : "running"
      let state: AgentState
      for (let waited = 0; ; waited += 250) {
        const now = await read()
        state = now ? stateOf(now, label) : "stopped"
        if (state === want || waited >= settleMs) break
        await sleep(250)
      }
      return { ok: true, id, action, state }
    } finally {
      busy.delete(id)
    }
  }

  return { ids, snapshot, act }
}
