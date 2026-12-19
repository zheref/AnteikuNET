/** @jest-environment node */
import { readFileSync } from "node:fs"
import { join } from "node:path"

const asset = (path: string) => readFileSync(join(__dirname, "../../../static", path))

test("the install manifest opens the dashboard with correctly sized local icons", () => {
  const manifest = JSON.parse(asset("manifest.webmanifest").toString())
  expect(manifest).toMatchObject({ id: "/", scope: "/", start_url: "/", display: "standalone", name: "AnteikuNET" })
  expect(manifest.icons).toEqual(expect.arrayContaining([
    expect.objectContaining({ src: "/apple-touch-icon-180x180.png", sizes: "180x180", purpose: "any" }),
    expect.objectContaining({ sizes: "192x192" }),
    expect.objectContaining({ sizes: "512x512", purpose: "maskable" }),
  ]))
  for (const icon of [...manifest.icons, { src: "/apple-touch-icon.png", sizes: "180x180" }, { src: "/favicon.png", sizes: "32x32" }]) {
    const image = asset(icon.src)
    expect(image.toString("ascii", 1, 4)).toBe("PNG")
    expect(image.readUInt32BE(16) + "x" + image.readUInt32BE(20)).toBe(icon.sizes)
  }
})

test("the Safari icon and automatic root fallback are the same opaque PNG", () => {
  const icon = asset("apple-touch-icon-180x180.png")
  expect(icon.equals(asset("apple-touch-icon.png"))).toBe(true)
  expect(icon[25]).toBe(2) // PNG truecolour, no alpha channel
  expect(asset("offline.html").toString()).toContain('href="/apple-touch-icon-180x180.png"')
})
