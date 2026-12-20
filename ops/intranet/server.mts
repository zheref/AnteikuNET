/**
 * A small static file server for the built Gatsby site (ANT#2 AS-1).
 *
 * Self-contained on purpose: it imports only Node built-ins, because the
 * install step copies this file (and serve.mts) out of the checkout into the
 * service's runtime directory, where no node_modules exist.
 *
 * The served root is normally the `current` symlink. It is resolved once per
 * request, so a deploy that swaps the symlink takes effect on the next request
 * with no restart, and a request in flight keeps reading the release it
 * started on (AC-4, SC-2).
 *
 * Paths under /api/ go to the service-control API (ANT#9, api.mts) when one is
 * configured; runServe always configures it, so the live server answers them.
 */
import { X509Certificate } from "node:crypto"
import { createReadStream } from "node:fs"
import { readFile, readdir, realpath, stat } from "node:fs/promises"
import { createServer } from "node:http"
import { createServer as createSecureServer } from "node:https"
import { isIPv4 } from "node:net"
import { homedir } from "node:os"
import type { IncomingMessage, Server, ServerResponse } from "node:http"
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from "node:path"
import { allowedHost, createApi } from "./api.mts"
import type { ApiHandler } from "./api.mts"
import { CREDENTIALS_FILE, Credentials, LoginLimiter } from "./auth.mts"
import { createKazoku, homeConnection, homeRequest, kazokuResetCookies, STUDIO } from "./kazoku.mts"
import { createController } from "./control.mts"

export const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
}

export const IMMUTABLE = "public, max-age=31536000, immutable"
export const REVALIDATE = "no-cache"

export function contentTypeFor(filePath: string): string {
  return CONTENT_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream"
}

/**
 * Gatsby's caching guidance: everything under /static/ and the content-hashed
 * JS/CSS bundles never change; HTML, page-data and anything else must be
 * revalidated so a deploy is visible on the next load.
 */
export function cacheControlFor(urlPath: string): string {
  if (urlPath.startsWith("/static/")) return IMMUTABLE
  // app-<hash>.js, framework-<hash>.js, styles.<hash>.css: Gatsby joins the hash with "-" or ".".
  if (/[.-][0-9a-f]{20}\.(?:js|css)$/.test(urlPath)) return IMMUTABLE
  return REVALIDATE
}

export type Resolution =
  | { kind: "file"; path: string; status: 200 | 404 }
  | { kind: "redirect"; location: string }
  | { kind: "missing" }
  | { kind: "unavailable" }

function inside(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(root + sep)
}

async function fileWithin(root: string, relative: string): Promise<string | null> {
  const lexical = resolve(root, "." + (relative.startsWith("/") ? relative : "/" + relative))
  if (!inside(root, lexical)) return null
  let real: string
  try {
    real = await realpath(lexical)
  } catch {
    return null
  }
  // A symlink inside the release must not lead outside it.
  if (!inside(root, real)) return null
  try {
    const info = await stat(real)
    return info.isFile() ? real : null
  } catch {
    return null
  }
}

async function isDirectoryWithin(root: string, relative: string): Promise<boolean> {
  const lexical = resolve(root, "." + relative)
  if (!inside(root, lexical)) return false
  try {
    const real = await realpath(lexical)
    return inside(root, real) && (await stat(real)).isDirectory()
  } catch {
    return false
  }
}

async function fromOtherReleases(releaseRoot: string, pathname: string): Promise<string | null> {
  const releasesDir = dirname(releaseRoot)
  let siblings: string[]
  try {
    siblings = (await readdir(releasesDir, { withFileTypes: true }))
      .filter((e) => e.isDirectory() && !e.name.startsWith(".") && join(releasesDir, e.name) !== releaseRoot)
      .map((e) => e.name)
      .sort()
      .reverse()
  } catch {
    return null
  }
  for (const name of siblings) {
    const found = await fileWithin(join(releasesDir, name), pathname)
    if (found) return found
  }
  return null
}

/**
 * Map a decoded URL pathname onto a file of the release that `root` points at
 * right now. Never resolves outside that release, lexically or via a symlink.
 */
export async function resolveRequest(root: string, pathname: string): Promise<Resolution> {
  let releaseRoot: string
  try {
    releaseRoot = await realpath(root)
    if (!(await stat(releaseRoot)).isDirectory()) return { kind: "unavailable" }
  } catch {
    return { kind: "unavailable" }
  }
  if (pathname.includes("\0") || !pathname.startsWith("/")) return { kind: "missing" }

  if (pathname.endsWith("/")) {
    const index = await fileWithin(releaseRoot, pathname + "index.html")
    if (index) return { kind: "file", path: index, status: 200 }
  } else {
    const exact = await fileWithin(releaseRoot, pathname)
    if (exact) return { kind: "file", path: exact, status: 200 }
    if (
      (await isDirectoryWithin(releaseRoot, pathname)) &&
      (await fileWithin(releaseRoot, pathname + "/index.html"))
    ) {
      return { kind: "redirect", location: pathname + "/" }
    }
    const html = await fileWithin(releaseRoot, pathname + ".html")
    if (html) return { kind: "file", path: html, status: 200 }
  }

  // A page loaded from the previous release may still ask for that release's hashed bundles after
  // a deploy switched `current`. Content-hashed files never change, so serve them from any release
  // still kept beside this one, newest first, each lookup contained in its own release.
  if (cacheControlFor(pathname) === IMMUTABLE && basename(dirname(releaseRoot)) === "releases") {
    const older = await fromOtherReleases(releaseRoot, pathname)
    if (older) return { kind: "file", path: older, status: 200 }
  }

  const notFound = await fileWithin(releaseRoot, "/404.html")
  if (notFound) return { kind: "file", path: notFound, status: 404 }
  return { kind: "missing" }
}

function plain(res: ServerResponse, status: number, body: string, extra: Record<string, string> = {}): void {
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": String(Buffer.byteLength(body)),
    "Cache-Control": REVALIDATE,
    "X-Content-Type-Options": "nosniff",
    ...extra,
  })
  res.end(res.req?.method === "HEAD" ? undefined : body)
}

export interface HandlerOptions {
  root: string
  log?: (line: string) => void
  /** Answers every path under /api/; without one those paths are static like any other. */
  api?: ApiHandler
}

export function createHandler(options: HandlerOptions) {
  const log = options.log ?? (() => {})
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const method = req.method ?? "GET"
      if (options.api) {
        let apiPath: string | null = null
        try {
          apiPath = new URL(req.url ?? "/", "http://intranet.invalid").pathname
        } catch {
          apiPath = null
        }
        if (apiPath !== null && (apiPath === "/api" || apiPath.startsWith("/api/"))) {
          await options.api(req, res, apiPath)
          return
        }
      }
      if (method !== "GET" && method !== "HEAD") {
        plain(res, 405, "Method Not Allowed\n", { Allow: "GET, HEAD" })
        return
      }
      let url: URL
      let pathname: string
      try {
        url = new URL(req.url ?? "/", "http://intranet.invalid")
        pathname = decodeURIComponent(url.pathname)
      } catch {
        plain(res, 400, "Bad Request\n")
        return
      }

      const found = await resolveRequest(options.root, pathname)
      if (found.kind === "unavailable") {
        plain(res, 503, "No release is deployed yet.\n", { "Retry-After": "5" })
        return
      }
      if (found.kind === "missing") {
        plain(res, 404, "Not Found\n")
        return
      }
      if (found.kind === "redirect") {
        // The raw (still-encoded) path plus "/", with leading slashes collapsed so a
        // "//host" path can never become a protocol-relative redirect off the intranet.
        const location = "/" + url.pathname.replace(/^\/+/, "") + "/" + url.search
        res.writeHead(301, { Location: location, "Cache-Control": REVALIDATE })
        res.end()
        return
      }

      const info = await stat(found.path)
      const lastModified = new Date(Math.floor(info.mtimeMs / 1000) * 1000)
      const headers: Record<string, string> = {
        "Content-Type": contentTypeFor(found.path),
        "Cache-Control": found.status === 200 ? cacheControlFor(pathname) : REVALIDATE,
        "Last-Modified": lastModified.toUTCString(),
        "X-Content-Type-Options": "nosniff",
      }
      const since = req.headers["if-modified-since"]
      if (found.status === 200 && since) {
        const sinceMs = Date.parse(since)
        if (!Number.isNaN(sinceMs) && lastModified.getTime() <= sinceMs) {
          res.writeHead(304, headers)
          res.end()
          return
        }
      }
      headers["Content-Length"] = String(info.size)
      res.writeHead(found.status, headers)
      if (method === "HEAD") {
        res.end()
        return
      }
      const stream = createReadStream(found.path)
      stream.on("error", (error) => {
        log(`read failed ${found.path}: ${error.message}`)
        res.destroy(error)
      })
      stream.pipe(res)
    } catch (error) {
      log(`request failed ${req.url}: ${(error as Error).message}`)
      if (!res.headersSent) plain(res, 500, "Internal Server Error\n")
      else res.destroy()
    }
  }
}

export function createStaticServer(options: HandlerOptions): Server {
  const handle = createHandler(options)
  return createServer((req, res) => {
    void handle(req, res)
  })
}

/** The installed port 80 job can opt into TLS without replacing its system plist. */
export async function readLanHttps(root: string): Promise<{ ip: string; cert: string; key: string } | null> {
  let json: string
  try {
    json = await readFile(join(dirname(root), "https.json"), "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }
  const { ip, cert, key } = JSON.parse(json) ?? {}
  if (!isIPv4(ip) || typeof cert !== "string" || !isAbsolute(cert) || typeof key !== "string" || !isAbsolute(key)) {
    throw new Error("https.json requires an IPv4 address (ip) and absolute cert and key paths")
  }
  return { ip, cert, key }
}

const LAN_NAME = "anteiku.home"

// Only the dashboard's exact, certificate-backed name can be an additional origin.
export function matchesLanName(host: string | undefined, port: 80 | 443): boolean {
  const name = host?.toLowerCase()
  return name === LAN_NAME || name === `${LAN_NAME}:${port}`
}

export function createRedirectServer(ip: string, hasLanName = false): Server {
  if (!isIPv4(ip)) throw new Error("invalid HTTPS redirect address")
  return createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      plain(res, 405, "Use HTTPS\n", { Allow: "GET, HEAD" })
      return
    }
    // Only redirect to fixed destinations. Never echo Host or an absolute target.
    const origin = `https://${hasLanName && matchesLanName(req.headers.host, 80) ? LAN_NAME : ip}`
    const target = req.url ?? "/"
    if (!target.startsWith("/")) {
      plain(res, 400, "Bad Request\n")
      return
    }
    const url = new URL(origin + target)
    res.writeHead(307, { Location: origin + url.pathname + url.search, "Cache-Control": "no-store" })
    res.end()
  })
}

export interface ServeOptions {
  root: string
  host: string
  port: number
  /** The dashboard's credential file; defaults to credentials.json beside --root (the deploy directory). */
  credentials: string | null
  cert?: string
  key?: string
}

export function parseServeArgs(argv: readonly string[]): ServeOptions {
  const options: ServeOptions = { root: "", host: "0.0.0.0", port: 80, credentials: null }
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    const value = argv[i + 1]
    if (!["--root", "--host", "--port", "--credentials", "--cert", "--key"].includes(flag)) {
      throw new Error(`serve: unknown argument '${flag}'`)
    }
    if (!value || value.startsWith("--")) throw new Error(`serve: ${flag} needs a value`)
    i++
    if (flag === "--root") options.root = value
    else if (flag === "--cert") options.cert = value
    else if (flag === "--key") options.key = value
    else if (flag === "--credentials") options.credentials = value
    else if (flag === "--host") options.host = value
    else {
      const port = Number(value)
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`serve: invalid --port '${value}'`)
      options.port = port
    }
  }
  if (!options.root) throw new Error("serve: --root is required")
  if (Boolean(options.cert) !== Boolean(options.key)) throw new Error("serve: provide both --cert and --key")
  if (options.cert && !argv.includes("--port")) options.port = 443
  return options
}

export function listen(server: Server, host: string, port: number): Promise<Server> {
  return new Promise((resolveListen, rejectListen) => {
    const onError = (error: Error) => rejectListen(error)
    server.once("error", onError)
    server.listen(port, host, () => {
      server.off("error", onError)
      resolveListen(server)
    })
  })
}

// macOS permits this unprivileged job to bind low ports on the wildcard address.
// Discard non-home connections before TLS or HTTP. Only the redirect listener
// accepts a loopback connection for the local status command.
export function restrictStudio(server: Server, redirect = false): void {
  server.prependListener("connection", socket => {
    if (redirect && socket.localAddress === "127.0.0.1" && socket.remoteAddress === "127.0.0.1") return
    if (!homeConnection(socket)) socket.destroy()
  })
}

export interface Process {
  once(signal: "SIGTERM" | "SIGINT", handler: () => void): unknown
}

/** The service entry: parse argv, bind, and close cleanly when launchd stops the job. */
export async function runServe(
  argv: readonly string[],
  deps: { proc?: Process; log?: (line: string) => void; uid?: number; home?: string } = {},
): Promise<Server> {
  const log = deps.log ?? ((line: string) => console.log(`${new Date().toISOString()} ${line}`))
  const options = parseServeArgs(argv)
  const root = resolve(options.root)
  const lan = options.port === 80 && !options.cert && basename(root) === "current" ? await readLanHttps(root) : null
  const { cert, key } = lan ?? options
  const port = lan ? 443 : options.port
  const uid = deps.uid ?? process.getuid?.() ?? 0
  const credentials = new Credentials(options.credentials ? resolve(options.credentials) : join(dirname(root), CREDENTIALS_FILE), {
    uid,
    log,
  })
  if (key && inside(await realpath(root), await realpath(key))) {
    throw new Error("serve: keep the TLS private key outside the web root")
  }
  const certificate = cert && key ? await readFile(cert) : null
  const leaf = lan && certificate ? new X509Certificate(certificate) : null
  if (lan && leaf && !leaf.checkIP(lan.ip)) {
    throw new Error("https.json address does not match the TLS certificate")
  }
  const hasLanName = Boolean(leaf?.checkHost(LAN_NAME, { subject: "never", wildcards: false }))
  // Only the installed, certificate-verified Studio job can open household storage.
  const home = lan?.ip === STUDIO && (options.host === "0.0.0.0" || options.host === STUDIO)
  // All owner sign-in routes check the same credential. Limit attempts together.
  const ownerLimiter = new LoginLimiter()
  const control = createApi({
    credentials,
    limiter: ownerLimiter,
    resetCookies: home ? kazokuResetCookies() : undefined,
    controller: createController({ uid, home: deps.home ?? homedir() }),
    hostAllowed: host => allowedHost(host) || (hasLanName && matchesLanName(host, 443)),
    log,
  })
  const kazoku = home ? createKazoku(dirname(root), hasLanName, credentials, ownerLimiter, control.ownerSession) : null
  const api: ApiHandler = (req, res, path) => kazoku && path.startsWith("/api/kazoku")
    ? kazoku.handle(req, res, path) : control(req, res, path)
  const handle = createHandler({ root, log, api })
  const server = certificate && key
    ? createSecureServer({ cert: certificate, key: await readFile(key) }, (req, res) => {
        if (home && !homeRequest(req, hasLanName)) return plain(res, 403, "Home network only")
        res.setHeader("Content-Security-Policy", "frame-ancestors 'none'")
        void handle(req, res)
      })
    : createStaticServer({ root, log, api })
  if (kazoku) {
    restrictStudio(server)
    server.once("close", kazoku.close)
  }
  const host = options.host
  await listen(server, host, port)
  log(`serving ${root} on ${cert ? "https" : "http"}://${host}:${port}/`)
  if (lan) {
    const redirect = createRedirectServer(lan.ip, hasLanName)
    if (home) restrictStudio(redirect, true)
    try {
      await listen(redirect, options.host, options.port)
    } catch (error) {
      server.close()
      throw error
    }
    server.once("close", () => redirect.close())
    log(`redirecting HTTP to https://${lan.ip}/${hasLanName ? ` and https://${LAN_NAME}/` : ""}`)
  }
  // AC-6: say at start whether control can work, and why not, without any value.
  await credentials.current()
  const stop = () => {
    log("stopping")
    server.close()
    // launchd SIGKILLs after its exit timeout; drop lingering keep-alive sockets well before that.
    setTimeout(() => server.closeAllConnections(), 1000).unref()
  }
  deps.proc?.once("SIGTERM", stop)
  deps.proc?.once("SIGINT", stop)
  return server
}
