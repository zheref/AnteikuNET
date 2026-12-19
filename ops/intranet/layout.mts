/**
 * Where the always-on intranet service keeps its state (ANT#2).
 *
 * Everything the running service reads lives OUTSIDE any checkout, so a
 * worktree can be deleted, switched or rebuilt without touching what port 80
 * serves:
 *
 *   <base>/releases/<id>/   one immutable copy of a build's public/ per deploy
 *   <base>/releases/<id>.json  where that copy came from (never served)
 *   <base>/current          symlink -> releases/<id>, swapped atomically
 *   <base>/runtime/         the server code launchd runs (server.mts, serve.mts)
 *   <base>/launchd/         a staged plist for the system-daemon scope
 *   <logs>/server.{out,err}.log
 */
import { homedir } from "node:os"
import { join } from "node:path"

export const DEFAULT_LABEL = "com.anteikunet.intranet"
export const DEFAULT_PORT = 80
export const DEFAULT_HOST = "0.0.0.0"
export const DEFAULT_KEEP = 5

export interface Layout {
  base: string
  releases: string
  current: string
  runtime: string
  staged: string
  logs: string
  stdout: string
  stderr: string
}

export function defaultBase(home: string = homedir()): string {
  return join(home, "Library", "Application Support", "AnteikuNET")
}

export function defaultLogs(home: string = homedir()): string {
  return join(home, "Library", "Logs", "AnteikuNET")
}

export function layoutFor(base: string, logs: string): Layout {
  return {
    base,
    releases: join(base, "releases"),
    current: join(base, "current"),
    runtime: join(base, "runtime"),
    staged: join(base, "launchd"),
    logs,
    stdout: join(logs, "server.out.log"),
    stderr: join(logs, "server.err.log"),
  }
}
