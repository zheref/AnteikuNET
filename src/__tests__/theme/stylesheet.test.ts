/**
 * The preference fallbacks live in CSS, which jsdom does not evaluate, so
 * these tests read the stylesheet's own rules (AC-4, AC-5).
 */
import * as fs from "fs"
import * as path from "path"
import { cssVariables } from "../../theme/cssVariables"

const css = fs.readFileSync(path.join(__dirname, "../../styles/global.css"), "utf8")

/** The body of the first @media block whose query contains `query`. */
function mediaBlock(query: string): string {
  const start = css.indexOf(`@media ${query}`)
  expect(start).toBeGreaterThanOrEqual(0)
  let depth = 0
  for (let i = css.indexOf("{", start); i < css.length; i++) {
    if (css[i] === "{") depth++
    if (css[i] === "}" && --depth === 0) return css.slice(start, i + 1)
  }
  throw new Error(`unterminated block for ${query}`)
}

describe("reduced motion (AC-4)", () => {
  const block = mediaBlock("(prefers-reduced-motion: reduce)")

  test("the ambient drift and the checking pulse stop", () => {
    expect(block).toMatch(/\.ambient__field\s*{\s*animation: none;/)
    expect(block).toMatch(/\.status--checking \.status__dot\s*{\s*animation: none;/)
  })

  test("entrances become a fade with no travel", () => {
    expect(block).toMatch(/animation-name: fade;/)
    expect(css).toMatch(/@keyframes fade\s*{\s*from\s*{\s*opacity: 0;\s*}\s*to\s*{\s*opacity: 1;\s*}\s*}/)
  })

  test("hover and press no longer move or reshape the card", () => {
    expect(block).toMatch(/\.card:hover,\s*\.card:focus-within,\s*\.card:active\s*{\s*transform: none;/)
    expect(block).not.toMatch(/var\(--motion-spatial/)
  })
})

describe("reduced transparency and more contrast (AC-5)", () => {
  const block = mediaBlock("(prefers-reduced-transparency: reduce), (prefers-contrast: more)")

  test("glass surfaces become opaque, with no backdrop blur", () => {
    expect(block).toMatch(/background: var\(--glass-fill-opaque\);/)
    expect(block).toMatch(/backdrop-filter: none;/)
    expect(block).toMatch(/\.ambient\s*{\s*display: none;/)
  })

  test("more contrast promotes secondary text to the primary colour", () => {
    const more = mediaBlock("(prefers-contrast: more)")
    expect(more).toMatch(/color: inherit;/)
  })

  test("browsers without backdrop-filter get the opaque surface", () => {
    expect(css).toMatch(/@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)/)
  })

  test("forced colours fall back to system colours", () => {
    expect(mediaBlock("(forced-colors: active)")).toMatch(/background: Canvas;/)
  })
})

test("every custom property the stylesheet reads is declared by the token sheet", () => {
  const declared = new Set([...cssVariables().matchAll(/(--[\w-]+):/g)].map(m => m[1]))
  const used = new Set([...css.matchAll(/var\((--[\w-]+)/g)].map(m => m[1]))
  used.delete("--card-index")
  const missing = [...used].filter(name => !declared.has(name))
  expect(missing).toEqual([])
})
