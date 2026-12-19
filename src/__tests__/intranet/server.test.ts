/** @jest-environment node */
import { spawn } from "node:child_process"
import { renameSync, symlinkSync, utimesSync } from "node:fs"
import type { Server } from "node:http"
import { join, resolve } from "node:path"
import {
  IMMUTABLE,
  REVALIDATE,
  cacheControlFor,
  contentTypeFor,
  createRedirectServer,
  createStaticServer,
  listen,
  matchesLanName,
  parseServeArgs,
  readLanHttps,
  resolveRequest,
  restrictStudio,
  runServe,
} from "../../../ops/intranet/server.mts"
import { close, fetchRaw, removeDir, tempDir, writeTree } from "./helpers"

const HASHED = "app-aafbdd34a7384baa88df.js"

let base: string
let server: Server

function release(name: string, marker: string): void {
  writeTree(join(base, "releases", name), {
    "index.html": `<h1>${marker}</h1>`,
    "about/index.html": `<h1>about ${marker}</h1>`,
    "404.html": `<h1>missing ${marker}</h1>`,
    "legacy.html": "legacy page",
    [HASHED]: "console.log(1)",
    "static/logo.svg": "<svg/>",
    "page-data/index/page-data.json": "{}",
    "data.bin": "binary",
  })
}

function pointCurrentAt(name: string): void {
  const temp = join(base, ".swap")
  symlinkSync(join("releases", name), temp)
  renameSync(temp, join(base, "current"))
}

beforeEach(async () => {
  base = tempDir()
  release("r1", "one")
  pointCurrentAt("r1")
  writeTree(base, { "secret.txt": "outside the release" })
  server = await listen(createStaticServer({ root: join(base, "current") }), "127.0.0.1", 0)
})

afterEach(async () => {
  await close(server)
  removeDir(base)
})

describe("static server", () => {
  it("serves index.html at / with revalidating cache and a content type", async () => {
    const res = await fetchRaw(server, "/")
    expect(res.status).toBe(200)
    expect(res.body).toBe("<h1>one</h1>")
    expect(res.headers["content-type"]).toBe("text/html; charset=utf-8")
    expect(res.headers["cache-control"]).toBe(REVALIDATE)
    expect(res.headers["x-content-type-options"]).toBe("nosniff")
    expect(res.headers["content-length"]).toBe(String("<h1>one</h1>".length))
  })

  it("redirects a directory without its trailing slash, keeping the query", async () => {
    const res = await fetchRaw(server, "/about?x=1")
    expect(res.status).toBe(301)
    expect(res.headers.location).toBe("/about/?x=1")
    expect((await fetchRaw(server, "/about/")).body).toBe("<h1>about one</h1>")
  })

  it("never issues a protocol-relative redirect", async () => {
    const res = await fetchRaw(server, "/.//about")
    expect(res.status).toBe(301)
    expect(res.headers.location).toBe("/about/")
  })

  it("serves name.html for an extensionless path", async () => {
    expect((await fetchRaw(server, "/legacy")).body).toBe("legacy page")
  })

  it("answers 404 with the site's 404 page for an unknown path", async () => {
    const res = await fetchRaw(server, "/nope")
    expect(res.status).toBe(404)
    expect(res.body).toBe("<h1>missing one</h1>")
    expect(res.headers["cache-control"]).toBe(REVALIDATE)
  })

  it("marks hashed bundles and /static/ immutable", async () => {
    expect((await fetchRaw(server, `/${HASHED}`)).headers["cache-control"]).toBe(IMMUTABLE)
    const svg = await fetchRaw(server, "/static/logo.svg")
    expect(svg.headers["cache-control"]).toBe(IMMUTABLE)
    expect(svg.headers["content-type"]).toBe("image/svg+xml")
    expect((await fetchRaw(server, "/page-data/index/page-data.json")).headers["cache-control"]).toBe(REVALIDATE)
    expect((await fetchRaw(server, "/data.bin")).headers["content-type"]).toBe("application/octet-stream")
  })

  it("refuses to leave the release, lexically or through a symlink", async () => {
    for (const path of ["/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt", "/%2e%2e%2f%2e%2e%2fsecret.txt"]) {
      const res = await fetchRaw(server, path)
      expect(res.body).not.toContain("outside the release")
    }
    symlinkSync(join(base, "secret.txt"), join(base, "releases", "r1", "escape.txt"))
    const res = await fetchRaw(server, "/escape.txt")
    expect(res.status).toBe(404)
    expect(res.body).not.toContain("outside the release")
  })

  it("rejects malformed encodings and null bytes", async () => {
    expect((await fetchRaw(server, "/%E0%A4%A")).status).toBe(400)
    expect((await fetchRaw(server, "/index.html%00.js")).status).toBe(404)
  })

  it("allows only GET and HEAD", async () => {
    const post = await fetchRaw(server, "/", { method: "POST" })
    expect(post.status).toBe(405)
    expect(post.headers.allow).toBe("GET, HEAD")
    const head = await fetchRaw(server, "/", { method: "HEAD" })
    expect(head.status).toBe(200)
    expect(head.body).toBe("")
    expect(head.headers["content-length"]).toBe(String("<h1>one</h1>".length))
    const del = await fetchRaw(server, "/", { method: "DELETE" })
    expect(del.body).toBe("Method Not Allowed\n")
  })

  it("answers 304 when the page has not changed since If-Modified-Since", async () => {
    const past = new Date("2026-01-01T00:00:00Z")
    utimesSync(join(base, "releases", "r1", "index.html"), past, past)
    const res = await fetchRaw(server, "/", { headers: { "If-Modified-Since": past.toUTCString() } })
    expect(res.status).toBe(304)
    const stale = await fetchRaw(server, "/", { headers: { "If-Modified-Since": "Wed, 31 Dec 2025 00:00:00 GMT" } })
    expect(stale.status).toBe(200)
    const junk = await fetchRaw(server, "/", { headers: { "If-Modified-Since": "not a date" } })
    expect(junk.status).toBe(200)
  })

  it("serves the new release on the next request after current is swapped (AC-4)", async () => {
    release("r2", "two")
    expect((await fetchRaw(server, "/")).body).toBe("<h1>one</h1>")
    pointCurrentAt("r2")
    expect((await fetchRaw(server, "/")).body).toBe("<h1>two</h1>")
  })

  it("serves a previous release's hashed bundle after a swap, but never its pages", async () => {
    writeTree(join(base, "releases", "r2"), { "index.html": "<h1>two</h1>", "404.html": "gone" })
    pointCurrentAt("r2")
    const bundle = await fetchRaw(server, `/${HASHED}`)
    expect(bundle.status).toBe(200)
    expect(bundle.body).toBe("console.log(1)")
    expect(bundle.headers["cache-control"]).toBe(IMMUTABLE)
    expect((await fetchRaw(server, "/static/logo.svg")).status).toBe(200)
    expect((await fetchRaw(server, "/legacy")).status).toBe(404)
    expect((await fetchRaw(server, "/static/none.svg")).body).toBe("gone")
  })

  it("does not look beside a root that is not inside a releases directory", async () => {
    writeTree(join(base, "plain"), { "index.html": "plain" })
    writeTree(join(base, "other"), { [HASHED]: "x" })
    const plain = await listen(createStaticServer({ root: join(base, "plain") }), "127.0.0.1", 0)
    try {
      expect((await fetchRaw(plain, `/${HASHED}`)).status).toBe(404)
    } finally {
      await close(plain)
    }
  })

  it("answers 503 while nothing is deployed, and a bare 404 when a release has no 404 page", async () => {
    removeDir(join(base, "current"))
    const res = await fetchRaw(server, "/")
    expect(res.status).toBe(503)
    expect(res.headers["retry-after"]).toBe("5")
    writeTree(join(base, "releases", "bare"), { "index.html": "bare" })
    pointCurrentAt("bare")
    const missing = await fetchRaw(server, "/nope")
    expect(missing.status).toBe(404)
    expect(missing.body).toBe("Not Found\n")
  })
})

describe("resolveRequest", () => {
  it("treats a root that is a file as unavailable and a relative pathname as missing", async () => {
    expect(await resolveRequest(join(base, "secret.txt"), "/")).toEqual({ kind: "unavailable" })
    expect(await resolveRequest(join(base, "current"), "index.html")).toEqual({ kind: "missing" })
  })
})

describe("helpers", () => {
  it("maps content types case-insensitively", () => {
    expect(contentTypeFor("A.CSS")).toBe("text/css; charset=utf-8")
    expect(cacheControlFor("/sw.js")).toBe(REVALIDATE)
    expect(cacheControlFor("/styles.12e0df95f48fa8f9fe17.css")).toBe(IMMUTABLE)
    expect(cacheControlFor("/webpack-runtime-472086244e02340a8bff.js")).toBe(IMMUTABLE)
    expect(cacheControlFor("/app-0b26cab626bbd40d0235.js.map")).toBe(REVALIDATE)
  })

  it("parses serve arguments and refuses bad ones", () => {
    expect(parseServeArgs(["--root", "/x"])).toEqual({ root: "/x", host: "0.0.0.0", port: 80, credentials: null })
    expect(parseServeArgs(["--root", "/x", "--host", "127.0.0.1", "--port", "8080", "--credentials", "/c.json"])).toEqual({
      root: "/x",
      host: "127.0.0.1",
      port: 8080,
      credentials: "/c.json",
    })
    expect(() => parseServeArgs([])).toThrow("--root is required")
    expect(() => parseServeArgs(["--root"])).toThrow("needs a value")
    expect(() => parseServeArgs(["--port", "99999", "--root", "/x"])).toThrow("invalid --port")
    expect(() => parseServeArgs(["--verbose"])).toThrow("unknown argument")
  })
})

describe("installed LAN HTTPS", () => {
  it("only defaults to HTTP when the optional configuration is absent", async () => {
    const root = join(base, "current")
    expect(await readLanHttps(root)).toBeNull()
    const config = { ip: "192.168.1.81", cert: "/tls/cert.pem", key: "/tls/key.pem" }
    for (const invalid of [{ ip: "example.org" }, { key: "" }, { cert: "relative" }]) {
      writeTree(base, { "https.json": JSON.stringify({ ...config, ...invalid }) })
      await expect(readLanHttps(root)).rejects.toThrow("https.json")
    }
    writeTree(base, { "https.json": JSON.stringify(config) })
    expect(await readLanHttps(root)).toEqual(config)
  })

  it("redirects navigation to the configured address and never forwards an insecure sign-in", async () => {
    const redirect = await listen(createRedirectServer("192.168.1.81"), "127.0.0.1", 0)
    try {
      const res = await fetchRaw(redirect, "/about/a%20b?q=1", { headers: { Host: "evil.example" } })
      expect(res.status).toBe(307)
      expect(res.headers.location).toBe("https://192.168.1.81/about/a%20b?q=1")
      expect(res.headers["cache-control"]).toBe("no-store")
      const alias = await fetchRaw(redirect, "/", { headers: { Host: "anteiku.home" } })
      expect(alias.headers.location).toBe("https://192.168.1.81/")
      const head = await fetchRaw(redirect, "//evil.example/path", { method: "HEAD" })
      expect(new URL(String(head.headers.location)).origin).toBe("https://192.168.1.81")
      expect((await fetchRaw(redirect, "http://evil.example/")).status).toBe(400)
      const login = await fetchRaw(redirect, "/api/session", { method: "POST" })
      expect(login.status).toBe(405)
      expect(login.headers.location).toBeUndefined()
    } finally {
      await close(redirect)
    }
  })

  it("preserves only the exact LAN name when the certificate supports it", async () => {
    expect(matchesLanName("ANTEIKU.home:443", 443)).toBe(true)
    for (const host of [undefined, "anteiku.home:80", "anteiku.home.example", "other.home", "anteiku.home@other"]) {
      expect(matchesLanName(host, 443)).toBe(false)
    }
    const redirect = await listen(createRedirectServer("192.168.1.81", true), "127.0.0.1", 0)
    try {
      const location = async (host: string) =>
        (await fetchRaw(redirect, "/?q=1", { headers: { Host: host } })).headers.location
      expect(await location("anteiku.home")).toBe("https://anteiku.home/?q=1")
      expect(await location("Anteiku.Home:80")).toBe("https://anteiku.home/?q=1")
      expect(await location("anteiku.home.example")).toBe("https://192.168.1.81/?q=1")
      expect(await location("192.168.1.81")).toBe("https://192.168.1.81/?q=1")
    } finally {
      await close(redirect)
    }
  })
})

describe("runServe", () => {
  it("only selects HTTPS with a certificate and key and rejects keys in the served directory", async () => {
    expect(() => parseServeArgs(["--root", base, "--cert", "cert.pem"])).toThrow("both --cert and --key")
    expect(() => parseServeArgs(["--root", base, "--key", "key.pem"])).toThrow("both --cert and --key")
    const args = ["--root", base, "--key", join(base, "secret.txt"), "--cert", "cert.pem"]
    expect(parseServeArgs(args).port).toBe(443)
    expect(parseServeArgs([...args, "--port", "8443"]).port).toBe(8443)
    await expect(runServe(args)).rejects.toThrow("outside the web root")
  })

  it("binds, logs, and closes on SIGTERM", async () => {
    const handlers: Record<string, () => void> = {}
    const lines: string[] = []
    const started = await runServe(["--root", join(base, "current"), "--host", "127.0.0.1", "--port", "0"], {
      proc: { once: (signal, handler) => (handlers[signal] = handler) },
      log: (line) => lines.push(line),
    })
    expect((await fetchRaw(started, "/")).status).toBe(200)
    expect(lines[0]).toMatch(/^serving .* on http:\/\/127\.0\.0\.1:0\/$/)
    const closed = new Promise((r) => started.once("close", r))
    handlers.SIGTERM()
    await closed
    expect(lines).toContain("stopping")
  })

  it("rejects when the port is taken", async () => {
    const port = (server.address() as { port: number }).port
    await expect(
      runServe(["--root", base, "--host", "127.0.0.1", "--port", String(port)], { log: () => {} }),
    ).rejects.toThrow(/EADDRINUSE/)
  })
})

describe("anteikunet.mts under the host's Node (pnpm intranet)", () => {
  function run(args: string[]): Promise<{ code: number | null; out: string }> {
    const entry = resolve(__dirname, "../../../ops/intranet/anteikunet.mts")
    return new Promise((resolveRun) => {
      const child = spawn(process.execPath, [entry, ...args], { stdio: ["ignore", "pipe", "pipe"] })
      let out = ""
      child.stdout.on("data", (chunk) => (out += chunk))
      child.stderr.on("data", (chunk) => (out += chunk))
      child.once("exit", (code) => resolveRun({ code, out }))
    })
  }

  it("prints usage and exits 0 for help, 2 for an unknown command", async () => {
    const help = await run(["help"])
    expect(help.code).toBe(0)
    expect(help.out).toContain("usage: pnpm intranet <command>")
    const bad = await run(["bogus"])
    expect(bad.code).toBe(2)
    expect(bad.out).toContain("error: unknown command 'bogus'")
  }, 20000)

  it("runs a real deploy and rollback against a scratch layout", async () => {
    const source = join(base, "checkout")
    writeTree(source, { "package.json": "{}", "gatsby-config.ts": "", "public/index.html": "scratch" })
    const args = ["--base", join(base, "scratch"), "--logs", join(base, "logs")]
    const deployed = await run(["deploy", source, "--no-build", ...args])
    expect(deployed.code).toBe(0)
    expect(deployed.out).toMatch(/deployed \d{8}T\d{9}Z/)
    const back = await run(["rollback", ...args])
    expect(back.code).toBe(1)
    expect(back.out).toContain("error: no earlier release to roll back to")
  }, 20000)
})

describe("serve.mts under the host's Node (the launchd entry)", () => {
  it("starts from the command line and serves the release", async () => {
    const entry = resolve(__dirname, "../../../ops/intranet/serve.mts")
    const child = spawn(process.execPath, [entry, "--root", join(base, "current"), "--host", "127.0.0.1", "--port", "0"], {
      stdio: ["ignore", "pipe", "pipe"],
    })
    try {
      const line = await new Promise<string>((resolveLine, rejectLine) => {
        let out = ""
        child.stdout.on("data", (chunk) => {
          out += chunk
          if (out.includes("\n")) resolveLine(out)
        })
        child.stderr.on("data", (chunk) => (out += chunk))
        child.once("exit", (code) => rejectLine(new Error(`serve.mts exited ${code}: ${out}`)))
      })
      expect(line).toMatch(/serving .*current on http:\/\/127\.0\.0\.1:0\//)
    } finally {
      const exited = new Promise((r) => child.once("exit", r))
      child.kill("SIGTERM")
      await exited
    }
  }, 20000)
})

test("Studio listeners drop loopback before serving content, except the HTTP status redirect", async () => {
  const site = createStaticServer({ root: base })
  const redirect = createRedirectServer("192.168.1.81")
  restrictStudio(site)
  restrictStudio(redirect, true)
  try {
    await listen(site, "127.0.0.1", 0)
    await listen(redirect, "127.0.0.1", 0)
    await expect(fetchRaw(site, "/kazoku/")).rejects.toMatchObject({ code: "ECONNRESET" })
    expect((await fetchRaw(redirect, "/")).status).toBe(307)
  } finally {
    await close(site)
    await close(redirect)
  }
})
