/**
 * The launchd job for the intranet server (ANT#2 AC-2, AC-3).
 *
 * Two scopes, one plist shape:
 * - agent:  ~/Library/LaunchAgents, domain gui/<uid>. No elevation; runs while
 *           the owner is logged in (macOS 10.14+ lets a non-root process bind
 *           port 80, verified on the Mac Studio).
 * - daemon: /Library/LaunchDaemons, domain system, still running as the owner
 *           (UserName). Starts at boot with nobody logged in, so it is what
 *           AC-2 asks for; installing it needs root once.
 */
import { join } from "node:path"

export type Scope = "agent" | "daemon"

export const AGENT_DIR_PARTS = ["Library", "LaunchAgents"] as const
export const DAEMON_DIR = "/Library/LaunchDaemons"

/** launchd respawns a crashed job no sooner than this many seconds after it last started (AC-3: within 10s). */
export const THROTTLE_SECONDS = 2

export interface PlistSpec {
  label: string
  scope: Scope
  node: string
  serveScript: string
  root: string
  host: string
  port: number
  workingDirectory: string
  stdout: string
  stderr: string
  userName?: string
  groupName?: string
}

export function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

function str(value: string): string {
  return `<string>${xmlEscape(value)}</string>`
}

export function renderPlist(spec: PlistSpec): string {
  if (spec.scope === "daemon" && !spec.userName) {
    throw new Error("a daemon plist needs userName so the server never runs as root")
  }
  const args = [spec.node, spec.serveScript, "--root", spec.root, "--host", spec.host, "--port", String(spec.port)]
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`,
    `<plist version="1.0">`,
    `<dict>`,
    `  <key>Label</key>`,
    `  ${str(spec.label)}`,
    `  <key>ProgramArguments</key>`,
    `  <array>`,
    ...args.map((a) => `    ${str(a)}`),
    `  </array>`,
    `  <key>WorkingDirectory</key>`,
    `  ${str(spec.workingDirectory)}`,
    `  <key>RunAtLoad</key>`,
    `  <true/>`,
    `  <key>KeepAlive</key>`,
    `  <true/>`,
    `  <key>ThrottleInterval</key>`,
    `  <integer>${THROTTLE_SECONDS}</integer>`,
    `  <key>ProcessType</key>`,
    `  <string>Standard</string>`,
    `  <key>StandardOutPath</key>`,
    `  ${str(spec.stdout)}`,
    `  <key>StandardErrorPath</key>`,
    `  ${str(spec.stderr)}`,
    `  <key>EnvironmentVariables</key>`,
    `  <dict>`,
    `    <key>NODE_ENV</key>`,
    `    <string>production</string>`,
    `  </dict>`,
  ]
  if (spec.scope === "daemon") {
    lines.push(`  <key>UserName</key>`, `  ${str(spec.userName as string)}`)
    if (spec.groupName) lines.push(`  <key>GroupName</key>`, `  ${str(spec.groupName)}`)
  }
  lines.push(`</dict>`, `</plist>`, ``)
  return lines.join("\n")
}

export function plistPath(scope: Scope, label: string, home: string, daemonDir: string = DAEMON_DIR): string {
  return scope === "agent" ? join(home, ...AGENT_DIR_PARTS, `${label}.plist`) : join(daemonDir, `${label}.plist`)
}

export function domainTarget(scope: Scope, uid: number): string {
  return scope === "agent" ? `gui/${uid}` : "system"
}

export function serviceTarget(scope: Scope, uid: number, label: string): string {
  return `${domainTarget(scope, uid)}/${label}`
}

/** Quote one argument for a POSIX shell line the owner will paste. */
export function shellQuote(value: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`
}
