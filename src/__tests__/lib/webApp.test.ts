/** @jest-environment node */
import { readFileSync } from "node:fs"
import { join } from "node:path"

const asset = (path: string) => readFileSync(join(__dirname, "../../../static", path))

test("the install manifest opens the dashboard with correctly sized local icons", () => {
  const manifest = JSON.parse(asset("manifest.webmanifest").toString())
  expect(manifest).toMatchObject({ id: "/", scope: "/", start_url: "/", display: "standalone", name: "AnteikuNET" })
  expect(manifest.icons).toEqual(expect.arrayContaining([
    expect.objectContaining({ sizes: "192x192" }),
    expect.objectContaining({ sizes: "512x512", purpose: "maskable" }),
  ]))
  for (const icon of [...manifest.icons, { src: "/apple-touch-icon.png", sizes: "180x180" }, { src: "/favicon.png", sizes: "32x32" }]) {
    const image = asset(icon.src)
    expect(image.toString("ascii", 1, 4)).toBe("PNG")
    expect(image.readUInt32BE(16) + "x" + image.readUInt32BE(20)).toBe(icon.sizes)
  }
})
