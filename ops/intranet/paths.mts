/**
 * Where each dashboard service's files are actually served from (live, read
 * from launchd's own configuration on every request).
 *
 * Self-contained like the other runtime modules (Node built-ins only), because
 * the install step copies it into the service's runtime directory.
 *
 * Each card id maps to one fixed launchd label in SERVED_BY. Only those plists
 * are ever read: nothing a request carries names a file. For a label, the
 * served directory is, in order of preference:
 *   1. a served-root argument in ProgramArguments (--root, --dir, --directory,
 *      -d, or --root=...), as AnteikuNET's own daemon uses with
 *      "--root .../AnteikuNET/current";
 *   2. WorkingDirectory, which lanctl writes as the product's deployed worktree;
 *   3. the directory of the first absolute script argument.
 * A relative root is resolved against WorkingDirectory. The result is passed
 * through realpath, so a "current -> releases/..." symlink or a linked worktree
 * shows the real directory, and the home directory prefix becomes "~".
 */
import { readFileSync, realpathSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, isAbsolute, join, resolve } from "node:path"

/**
 * Card id (services.json name, slugified) -> launchd label. Almighty is served
 * by the Watchman LAN agent; AnteikuTV has no LAN service yet, so it is absent.
 */
export const SERVED_BY: Readonly<Record<string, string>> = Object.freeze({
  almighty: "dev.zheref.watchman.lan",
  gymkai: "com.zheref.lan.gymkai.web",
  "gymkai-expo-go": "com.zheref.lan.gymkai.expo",
  filo: "com.zheref.lan.filo.web",
  "kro-web": "com.zheref.lan.kro-pwa.web",
  ztyle: "com.zheref.lan.ztyle.web",
  "ztyle-expo-go": "com.zheref.lan.ztyle-expo.expo",
  swiftcheats: "com.zheref.lan.swift-cheatsheets.web",
})

const SAFE_LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const ROOT_FLAGS = new Set(["--root", "--dir", "--directory", "-d"])
const SCRIPT = /\.(m?[jt]s|cjs|py|sh|rb)$/

export interface PlistLaunch {
  workingDirectory: string | null
  programArguments: string[]
  program: string | null
}

function decodeXml(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** The <string> that directly follows <key>name</key>, or null. */
function stringForKey(xml: string, key: string): string | null {
  const match = new RegExp("<key>\\s*" + escapeRegExp(key) + "\\s*</key>\\s*<string>([\\s\\S]*?)</string>").exec(xml)
  return match ? decodeXml(match[1]) : null
}

/** Read the launch keys of an XML launchd plist. Binary plists yield nothing. */
export function parsePlistLaunch(xml: string): PlistLaunch {
  const argsBlock = /<key>\s*ProgramArguments\s*<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(xml)
  const programArguments = argsBlock
    ? [...argsBlock[1].matchAll(/<string>([\s\S]*?)<\/string>/g)].map((m) => decodeXml(m[1]))
    : []
  return {
    workingDirectory: stringForKey(xml, "WorkingDirectory"),
    programArguments,
    program: stringForKey(xml, "Program"),
  }
}

function expandHome(path: string, home: string): string {
  if (path === "~") return home
  if (path.startsWith("~/")) return join(home, path.slice(2))
  return path
}

/** The configured served directory before symlink resolution, or null. */
export function servedDirectoryOf(launch: PlistLaunch, home: string): string | null {
  const wd = launch.workingDirectory ? expandHome(launch.workingDirectory.trim(), home) : null
  const args = launch.programArguments.length ? launch.programArguments : launch.program ? [launch.program] : []
  let root: string | null = null
  for (let i = 0; i < args.length && root === null; i++) {
    const arg = args[i]
    if (ROOT_FLAGS.has(arg) && args[i + 1]) root = args[i + 1]
    else {
      const inline = /^(--root|--dir|--directory)=(.+)$/.exec(arg)
      if (inline) root = inline[2]
    }
  }
  if (root !== null) {
    root = expandHome(root.trim(), home)
    if (isAbsolute(root)) return root
    return wd && isAbsolute(wd) ? resolve(wd, root) : null
  }
  if (wd && isAbsolute(wd)) return wd
  const script = args.find((arg) => isAbsolute(arg) && SCRIPT.test(arg))
  return script ? dirname(script) : null
}

/** Replace the home directory prefix with "~". */
export function shortenHome(path: string, home: string): string {
  const base = home.replace(/\/+$/, "")
  if (path === base) return "~"
  if (base && path.startsWith(base + "/")) return "~" + path.slice(base.length)
  return path
}

function realDirectory(path: string): string {
  try {
    const real = realpathSync(path)
    return statSync(real).isDirectory() ? real : dirname(real)
  } catch {
    return path
  }
}

export interface PathsOptions {
  home?: string
  /** Extra directories to look for <label>.plist, after the user's LaunchAgents. */
  systemDirs?: readonly string[]
  table?: Readonly<Record<string, string>>
}

/** The live served path of one launchd label, "~"-shortened, or null when unknown. */
export function servedPathForLabel(label: string, options: PathsOptions = {}): string | null {
  if (!SAFE_LABEL.test(label)) return null
  const home = options.home ?? homedir()
  const dirs = [join(home, "Library", "LaunchAgents"), ...(options.systemDirs ?? ["/Library/LaunchAgents", "/Library/LaunchDaemons"])]
  for (const dir of dirs) {
    let xml: string
    try {
      xml = readFileSync(join(dir, label + ".plist"), "utf8")
    } catch {
      continue
    }
    if (!xml.includes("<plist")) return null
    const configured = servedDirectoryOf(parsePlistLaunch(xml), home)
    if (!configured) return null
    // macOS temp homes live under /var -> /private/var; compare real paths too.
    let realHome = home
    try {
      realHome = realpathSync(home)
    } catch {
      realHome = home
    }
    return shortenHome(shortenHome(realDirectory(configured), realHome), home)
  }
  return null
}

/** Card id -> live served path, for every listed service whose plist resolves. */
export function servedPaths(options: PathsOptions = {}): Record<string, string> {
  const table = options.table ?? SERVED_BY
  const paths: Record<string, string> = {}
  for (const [id, label] of Object.entries(table)) {
    const path = servedPathForLabel(label, options)
    if (path) paths[id] = path
  }
  return paths
}
