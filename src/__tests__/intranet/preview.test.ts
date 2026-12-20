/** @jest-environment node */
import type { IncomingMessage, ServerResponse } from "node:http"
import { Readable } from "node:stream"
import { onCreateDevServer } from "../../../gatsby-node"
import { createPreview } from "../../../ops/preview/kazoku"

const host = "localhost:8000"
function client() {
  const handle = createPreview()
  return async (url = "/", body?: object, headers = {}, remoteAddress = "::1") => {
    const req = Object.assign(Readable.from(body ? [JSON.stringify(body)] : []), {
      method: body ? "POST" : "GET", url, socket: { remoteAddress },
      headers: { host, origin: body ? "http://" + host : undefined, "content-type": "application/json", ...headers },
    })
    const res = { writeHead: jest.fn(), end: jest.fn() }
    await handle(req as unknown as IncomingMessage, res as unknown as ServerResponse)
    const [status, sent] = res.writeHead.mock.calls[0]
    expect(sent["Cache-Control"]).toBe("no-store")
    return { status, data: JSON.parse(res.end.mock.calls[0][0]) }
  }
}

test("development redirects only Kazoku page requests and requires explicit opt-in to serve samples", () => {
  const app = { use: jest.fn(), get: jest.fn() }
  const register = onCreateDevServer as (args: { app: typeof app }) => void
  const original = process.env.NODE_ENV
  const previousDemo = process.env.GATSBY_KAZOKU_DEMO
  try {
    process.env.NODE_ENV = "production"
    process.env.GATSBY_KAZOKU_DEMO = "1"
    register({ app })
    expect(app.use).not.toHaveBeenCalled()
    expect(app.get).not.toHaveBeenCalled()
    process.env.NODE_ENV = "development"
    delete process.env.GATSBY_KAZOKU_DEMO
    register({ app })
    expect(app.use).not.toHaveBeenCalled()
    const [path, redirect] = app.get.mock.calls[0]
    expect("/kazoku/").toMatch(path)
    expect("/kazoku").toMatch(path)
    expect("/api/kazoku").not.toMatch(path)
    const res = { writeHead: jest.fn(), end: jest.fn() }
    redirect({ url: "/kazoku/?unused=value" }, res)
    expect(res.writeHead).toHaveBeenCalledWith(302, {
      Location: "https://192.168.1.81/kazoku/", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
    })
    expect(res.end).toHaveBeenCalled()
    process.env.GATSBY_KAZOKU_DEMO = "1"
    register({ app })
    expect(app.use).toHaveBeenCalledWith("/api/kazoku", expect.any(Function))
    expect(app.get).toHaveBeenCalledTimes(1)
  } finally {
    process.env.NODE_ENV = original
    if (previousDemo === undefined) delete process.env.GATSBY_KAZOKU_DEMO
    else process.env.GATSBY_KAZOKU_DEMO = previousDemo
  }
})

test("preview rejects external addresses, untrusted hosts, proxy headers and cross-site requests", async () => {
  const call = client()
  expect((await call("/", undefined, {}, "192.168.1.81")).status).toBe(403)
  expect((await call("/", undefined, { host: "localhost.example" })).status).toBe(403)
  expect((await call("/", undefined, { "x-forwarded-host": host })).status).toBe(403)
  expect((await call("/counts", undefined, { origin: "http://localhost:9000" })).status).toBe(403)
  expect((await call("/admin", { action: "preview" }, { origin: undefined })).status).toBe(403)
  expect((await call("/", undefined, { host: "127.0.0.1:8000" }, "127.0.0.1")).status).toBe(200)
  expect((await call("/", undefined, { host: "[::1]:8000" })).status).toBe(200)
})

test("development roster is read-only and has no password flow", async () => {
  const call = client()
  const roster = await call("/admin", { action: "preview" })
  expect(roster.data.preview).toBe(true)
  expect(roster.data.accounts).toEqual([{ name: "Luz", active: true }, { name: "Sam", active: true }])
  expect((await call("/admin", { action: "login", password: "" })).status).toBe(400)
  expect((await call("/admin", { action: "disable", name: "Sam" })).status).toBe(403)
  expect((await call("/admin", { action: "logout" })).status).toBe(200)
  expect((await call("/admin")).status).toBe(405)
  expect((await call("/unrelated")).status).toBe(404)
})

test("mock boards allow shopping, claims and edits with count updates until reset", async () => {
  const call = client()
  const { data } = await call()
  const headers = { "x-csrf-token": data.csrf }
  const change = (body: object) => call("/", body, headers)
  const counts = async () => (await call("/counts")).data
  expect(data).toMatchObject({ preview: true, user: "Luz" })
  expect(await counts()).toEqual({ preview: true, events: 2, tasks: 1, notices: 2 })
  expect((await call("/", { action: "logout" })).status).toBe(403)
  expect((await change({ action: "delete", id: "1", version: 1 })).status).toBe(409)
  const claimed = await change({ action: "claim", id: "3", version: 1 })
  expect(claimed.data.items[2].assignee).toBe("Luz")
  await change({ action: "toggle", id: "3", version: 2 })
  expect((await counts()).tasks).toBe(0)
  const renamed = await change({ action: "edit", id: "3", version: 3, kind: "task", title: "Get fruit", start: data.today })
  expect(renamed.data.items[2]).toMatchObject({ title: "Get fruit", done: 1, version: 4 })
  expect((await counts()).tasks).toBe(0)
  const added = await change({ action: "create", kind: "shopping", title: "Milk" })
  const milk = added.data.items.at(-1)
  const bought = await change({ action: "toggle", id: milk.id, version: 1 })
  expect(bought.data.items.at(-1).done).toBe(1)
  const edited = await change({ action: "edit", id: "7", version: 1, kind: "notice", title: "Hello" })
  expect(edited.data.items[6].title).toBe("Hello")
  await change({ action: "delete", id: "7", version: 2 })
  expect((await counts()).notices).toBe(1)
  expect((await client()()).data.items).toEqual(data.items)
  expect((await change({ action: "logout" })).data.items).toEqual(data.items)
})
