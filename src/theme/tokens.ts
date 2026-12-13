/**
 * Liquid Glass surface tokens. Every colour that sits under text is declared
 * here, so src/__tests__/theme/tokens.test.ts can prove WCAG 2.2 AA (4.5:1)
 * against the brightest and darkest backdrop each scheme can put behind it
 * (ANT#1 SC-1).
 */
import { RGB, RGBA } from "./color"

export interface Scheme {
  /** Page base colour. */
  base: RGB
  /** The ambient colour fields drawn over the base. */
  ambient: readonly RGBA[]
  /** The glass fill of a card. */
  glass: RGBA
  /** The glass fill with transparency reduced: opaque. */
  glassOpaque: RGB
  /** The specular highlight laid over the top of the glass. */
  highlight: RGBA
  /** The glass rim (border) colour. */
  rim: RGBA
  text: RGB
  textSecondary: RGB
  /** Text sitting directly on the page (header, footer). */
  pageText: RGB
  pageTextSecondary: RGB
  focus: RGB
  /** The colour of the drop shadows that lift glass off the page; alpha is set per shadow layer. */
  shadow: RGB
  status: Record<"up" | "down" | "checking", { fill: RGB; text: RGB; dot: RGB }>
}

export const light: Scheme = {
  base: [248, 244, 237],
  ambient: [
    [240, 209, 170, 0.32],
    [231, 202, 174, 0.27],
    [255, 251, 238, 0.54],
  ],
  glass: [255, 253, 249, 0.86],
  glassOpaque: [255, 253, 249],
  highlight: [255, 255, 250, 0.42],
  rim: [118, 74, 38, 0.14],
  text: [59, 38, 28],
  textSecondary: [110, 91, 77],
  pageText: [73, 45, 31],
  pageTextSecondary: [106, 83, 66],
  focus: [151, 74, 27],
  shadow: [89, 51, 23],
  status: {
    up: { fill: [229, 241, 224], text: [47, 99, 55], dot: [64, 136, 73] },
    down: { fill: [252, 230, 221], text: [149, 51, 33], dot: [184, 66, 45] },
    checking: { fill: [242, 235, 224], text: [99, 78, 62], dot: [134, 110, 90] },
  },
}

export const dark: Scheme = {
  base: [29, 22, 19],
  ambient: [
    [118, 62, 26, 0.26],
    [115, 66, 47, 0.23],
    [82, 54, 38, 0.25],
  ],
  glass: [58, 44, 36, 0.82],
  glassOpaque: [54, 41, 33],
  highlight: [255, 223, 180, 0.05],
  rim: [255, 216, 168, 0.15],
  text: [255, 244, 225],
  textSecondary: [213, 193, 174],
  pageText: [255, 236, 211],
  pageTextSecondary: [219, 195, 173],
  focus: [252, 178, 109],
  shadow: [14, 6, 2],
  status: {
    up: { fill: [45, 65, 44], text: [183, 227, 166], dot: [133, 202, 115] },
    down: { fill: [89, 43, 36], text: [255, 184, 159], dot: [255, 136, 107] },
    checking: { fill: [77, 60, 48], text: [238, 216, 195], dot: [201, 173, 147] },
  },
}

export const radii = {
  card: 22,
  cardHover: 25,
  cardPressed: 20,
  pill: 999,
} as const

export const blur = {
  glass: 20,
  saturate: 1.2,
} as const
