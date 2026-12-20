/** @jest-environment node */
import type { Server } from "node:http"
import { join } from "node:path"
import { createApi } from "../../../ops/intranet/api.mts"
import { Credentials } from "../../../ops/intranet/auth.mts"
import type { Controller } from "../../../ops/intranet/control.mts"
import { createStaticServer, listen } from "../../../ops/intranet/server.mts"
import { close, fetchRaw, removeDir, tempDir, writeTree } from "./helpers"

const controller: Controller = {
  ids: ["ztyle"],
  snapshot: async () => ({ available: true, reason: null, services: { ztyle: "running" } }),
  act: async (id, action) => ({ ok: true, id, action: action as "stop", state: "stopped" }),
}

let dir: string
let server: Server
let reads = 0

beforeEach(async () => {
  dir = tempDir()
  writeTree(dir, { "current/index.html": "<h1>site</h1>" })
  reads = 0
  const api = createApi({
    credentials: new Credentials(join(dir, "credentials.json")),
    controller,
    servedPaths: () => {
      reads++
      return { ztyle: "~/Code/Lan/ztyle", "ztyle-expo-go": "~/Code/GatsbyJS/ztyle/.worktrees/integration" }
    },
  })
  server = await listen(createStaticServer({ root: join(dir, "current"), api }), "127.0.0.1", 0)
})

afterEach(async () => {
  await close(server)
  removeDir(dir)
})

describe("GET /api/paths", () => {
  it("returns the served-path map without signing in, and never caches it", async () => {
    const reply = await fetchRaw(server, "/api/paths")
    expect(reply.status).toBe(200)
    expect(reply.headers["cache-control"]).toBe("no-store")
    expect(JSON.parse(reply.body)).toEqual({
      paths: { ztyle: "~/Code/Lan/ztyle", "ztyle-expo-go": "~/Code/GatsbyJS/ztyle/.worktrees/integration" },
    })
  })

  it("reads the paths live on every request", async () => {
    await fetchRaw(server, "/api/paths")
    await fetchRaw(server, "/api/paths")
    expect(reads).toBe(2)
  })

  it("refuses other methods and ignores anything after the path", async () => {
    expect((await fetchRaw(server, "/api/paths", { method: "POST" })).status).toBe(405)
    expect((await fetchRaw(server, "/api/paths/ztyle")).status).toBe(404)
    expect((await fetchRaw(server, "/api/paths?label=../../etc")).status).toBe(200)
  })

  it("refuses an unknown Host, like the rest of the API", async () => {
    expect((await fetchRaw(server, "/api/paths", { headers: { Host: "evil.example" } })).status).toBe(421)
  })
})
