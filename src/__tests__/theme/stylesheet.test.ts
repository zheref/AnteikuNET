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

describe("motion limits (UX-9, WCAG 2.2.2)", () => {
  test("no animation repeats forever", () => {
    expect(css).not.toMatch(/\binfinite\b/)
  })
  test("the entrance stagger is capped so the last card starts within 300 ms", () => {
    expect(css).toMatch(/animation-delay: calc\(min\(var\(--card-index, 0\) \* 30ms, 220ms\) \+ 80ms\);/)
  })
})

test("shadows read the token sheet's colour, not a literal (UX-5)", () => {
  expect(css).not.toMatch(/rgba?\(\s*\d/)
  expect(css).toMatch(/rgb\(var\(--shadow-color\) \/ 0\.\d+\)/)
})

test("body copy is never below 1rem (UX-8)", () => {
  for (const selector of [".summary", ".card__description", ".footnote,\n.empty", ".card__control-message", ".control__hint", ".control__note"]) {
    const start = css.indexOf(`${selector} {`)
    expect(start).toBeGreaterThanOrEqual(0)
    expect(css.slice(start, css.indexOf("}", start))).toMatch(/font-size: 1rem;/)
  }
})

describe("reduced transparency and more contrast (AC-5)", () => {
  const block = mediaBlock("(prefers-reduced-transparency: reduce), (prefers-contrast: more)")

  test("glass surfaces become opaque, with no backdrop blur", () => {
    expect(block).toMatch(/background: var\(--glass-fill-opaque\);/)
    expect(block).toMatch(/backdrop-filter: none;/)
    expect(block).toMatch(/\.ambient\s*{\s*display: none;/)
  })

  test("hover and focus keep the opaque boundary instead of restoring the glass rim", () => {
    expect(block).toMatch(/\.card,\s*\.card:hover,\s*\.card:focus-within,\s*\.notice,\s*\.summary,\s*\.control\s*{/)
    expect(mediaBlock("(prefers-contrast: more)")).toMatch(
      /\.card,\s*\.card:hover,\s*\.card:focus-within,\s*\.notice,\s*\.summary,\s*\.control\s*{\s*box-shadow: inset 0 0 0 2px var\(--text\);/,
    )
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

describe("the port label (SC-1)", () => {
  const rule = (selector: string) => {
    const start = css.indexOf(`${selector} {`)
    expect(start).toBeGreaterThanOrEqual(0)
    return css.slice(start, css.indexOf("}", start))
  }

  test("uses primary text over the glass rim colour for the port badge", () => {
    const port = rule(".card__port")
    expect(port).toMatch(/color: var\(--text\);/)
    expect(port).toContain("background: var(--glass-rim);")
    expect(port).toContain("border-radius: var(--radius-pill);")
  })

  test("stays legible in forced colours", () => {
    expect(mediaBlock("(forced-colors: active)")).toMatch(/\.card__port\s*{[^}]*color: CanvasText;/)
  })
})

test("only linked tiles get a desktop hover outline, with keyboard focus taking priority", () => {
  const block = mediaBlock("(min-width: 769px) and (hover: hover) and (pointer: fine)")
  expect(block).toContain(".card:hover:where(:has(a.card__link))")
  expect(block).toContain("outline: 1px solid var(--focus)")
  expect(block).toContain("outline-offset: -1px")
  expect(css.slice(css.indexOf(block) + block.length)).toMatch(/\.card:focus-within\s*{\s*outline: 3px solid var\(--focus\)/)
})

describe("an inactive card does not read as a target", () => {
  test("hover lift and press scale are scoped away from it, with no added specificity", () => {
    expect(css).toMatch(/\.card:hover:where\(:not\(\[data-status="inactive"\]\)\),\s*\.card:focus-within\s*{\s*transform: translateY/)
    // Pressing a control button (ANT#9) does not press the card either; :where keeps it at zero specificity.
    expect(css).toMatch(
      /\.card:active:where\(:not\(\[data-status="inactive"\]\):not\(:has\(\.card__controls:active\)\)\)\s*{\s*transform: scale/,
    )
    expect(css).not.toMatch(/^\.card:hover,$/m)
    expect(css).not.toMatch(/^\.card:active {/m)
  })

  test("its name has no stretched hit area and its icon is visibly dimmed", () => {
    expect(css).toMatch(/\.card__link--inactive::after\s*{\s*content: none;/)
    expect(css).toMatch(/\.card\[data-status="inactive"\] \.card__icon\s*{\s*opacity: 0\.5;/)
    expect(css).not.toMatch(/grayscale/)
  })
})

test("forced colours give every control and the sign-in fields a real border (ANT#9, WCAG 1.4.11)", () => {
  const start = css.indexOf("@media (forced-colors: active)")
  const block = css.slice(start)
  expect(block).toMatch(/\.card__control,\s*\.control__button,\s*\.control__field input\s*{\s*border: 1px solid CanvasText;/)
})

test("unavailable controls stay focusable: styled by aria-disabled, never the disabled attribute (ANT#9)", () => {
  expect(css).toMatch(/\.card__control\[aria-disabled="true"\],\s*\.control__button\[aria-disabled="true"\]\s*{/)
  expect(css).not.toMatch(/\.card__control:disabled/)
})
