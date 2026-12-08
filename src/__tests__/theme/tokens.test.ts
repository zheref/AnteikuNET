import { composite, contrastRatio, relativeLuminance, RGB, rgb, rgba } from "../../theme/color"
import { cssVariables } from "../../theme/cssVariables"
import { settleTime, springPosition, springs, springToCss } from "../../theme/motion"
import { dark, light, Scheme } from "../../theme/tokens"

/** Every opaque colour the ambient layer can put behind a card in this scheme. */
function backdrops(s: Scheme): RGB[] {
  const fields = s.ambient.map(a => composite(a, s.base))
  // Overlapping fields stack; include each pair too.
  const stacked = s.ambient.flatMap((a, i) => fields.filter((_, j) => j !== i).map(f => composite(a, f)))
  return [s.base, ...fields, ...stacked]
}

/** The colour of the glass over a backdrop, with and without the specular highlight. */
function glassOver(s: Scheme, backdrop: RGB): RGB[] {
  const glass = composite(s.glass, backdrop)
  return [glass, composite(s.highlight, glass)]
}

describe.each([
  ["light", light],
  ["dark", dark],
])("%s scheme meets WCAG 2.2 AA (SC-1)", (_name, s) => {
  test("card text over glass, over every backdrop", () => {
    for (const backdrop of backdrops(s)) {
      for (const surface of glassOver(s, backdrop)) {
        expect(contrastRatio(s.text, surface)).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(s.textSecondary, surface)).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  test("card text over the opaque (reduced transparency) glass (AC-5)", () => {
    expect(contrastRatio(s.text, s.glassOpaque)).toBeGreaterThanOrEqual(7)
    expect(contrastRatio(s.textSecondary, s.glassOpaque)).toBeGreaterThanOrEqual(4.5)
  })

  test("page text over every backdrop", () => {
    for (const backdrop of backdrops(s)) {
      expect(contrastRatio(s.pageText, backdrop)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(s.pageTextSecondary, backdrop)).toBeGreaterThanOrEqual(4.5)
    }
  })

  test("status labels on their pills", () => {
    for (const k of ["up", "down", "checking"] as const) {
      expect(contrastRatio(s.status[k].text, s.status[k].fill)).toBeGreaterThanOrEqual(4.5)
    }
  })

  test("the focus ring is visible against the page (WCAG 1.4.11, 3:1)", () => {
    for (const backdrop of backdrops(s)) {
      expect(contrastRatio(s.focus, backdrop)).toBeGreaterThanOrEqual(3)
    }
  })
})

describe("colour arithmetic", () => {
  test("luminance and ratio match WCAG's reference points", () => {
    expect(relativeLuminance([255, 255, 255])).toBeCloseTo(1)
    expect(relativeLuminance([0, 0, 0])).toBe(0)
    expect(contrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21)
    expect(contrastRatio([118, 118, 118], [255, 255, 255])).toBeCloseTo(4.54, 1)
  })
  test("composite blends by alpha", () => {
    expect(composite([255, 255, 255, 0.5], [0, 0, 0])).toEqual([127.5, 127.5, 127.5])
  })
  test("formatters", () => {
    expect(rgb([1, 2, 3])).toBe("rgb(1, 2, 3)")
    expect(rgba([1, 2, 3, 0.5])).toBe("rgba(1, 2, 3, 0.5)")
  })
})

describe("M3 Expressive springs", () => {
  test("spatial springs overshoot; effect springs do not", () => {
    const peak = (name: keyof typeof springs) => {
      let max = 0
      for (let t = 0; t < 2; t += 0.001) max = Math.max(max, springPosition(springs[name], t))
      return max
    }
    expect(peak("spatialFast")).toBeGreaterThan(1.05)
    expect(peak("spatialDefault")).toBeGreaterThan(1)
    expect(peak("effectsDefault")).toBeLessThanOrEqual(1)
  })

  test("each spring starts at 0, settles at 1, in under a second", () => {
    for (const spring of Object.values(springs)) {
      expect(springPosition(spring, 0)).toBeCloseTo(0)
      const t = settleTime(spring)
      expect(t).toBeLessThan(1)
      expect(springPosition(spring, t + 0.05)).toBeCloseTo(1, 2)
    }
  })

  test("springToCss emits a linear() easing that ends at 1", () => {
    const { easing, durationMs } = springToCss(springs.spatialFast, 8)
    expect(easing).toMatch(/^linear\(0, .*, 1\)$/)
    expect(easing.split(",")).toHaveLength(9)
    expect(durationMs).toBeGreaterThan(100)
  })
})

describe("cssVariables", () => {
  const css = cssVariables()
  test("declares both schemes and every token the stylesheet reads", () => {
    expect(css).toContain("@media (prefers-color-scheme: dark)")
    for (const name of ["--glass-fill", "--glass-fill-opaque", "--text", "--status-up-text", "--radius-card"]) {
      expect(css).toContain(`${name}:`)
    }
  })
  test("ships cubic-bezier fallbacks and linear() springs where supported", () => {
    expect(css).toContain("--motion-spatialFast: cubic-bezier(")
    expect(css).toContain("@supports (transition-timing-function: linear(0, 1))")
    expect(css).toMatch(/--motion-spatialFast: linear\(/)
    expect(css).toMatch(/--motion-spatialFast-duration: \d+ms/)
  })
})
