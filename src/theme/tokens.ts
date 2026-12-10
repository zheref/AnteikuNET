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
  base: [236, 240, 247],
  ambient: [
    [122, 167, 255, 0.55],
    [255, 158, 203, 0.5],
    [155, 231, 196, 0.5],
  ],
  glass: [255, 255, 255, 0.62],
  glassOpaque: [250, 250, 252],
  highlight: [255, 255, 255, 0.55],
  rim: [255, 255, 255, 0.7],
  text: [29, 29, 31],
  textSecondary: [66, 66, 72],
  pageText: [29, 29, 31],
  pageTextSecondary: [60, 60, 67],
  focus: [0, 88, 208],
  shadow: [0, 0, 0],
  status: {
    up: { fill: [214, 245, 223], text: [11, 93, 39], dot: [22, 145, 66] },
    down: { fill: [253, 226, 224], text: [161, 23, 15], dot: [217, 45, 32] },
    checking: { fill: [233, 233, 238], text: [69, 69, 75], dot: [130, 130, 138] },
  },
}

export const dark: Scheme = {
  base: [11, 13, 20],
  ambient: [
    [43, 79, 191, 0.55],
    [138, 43, 107, 0.5],
    [31, 122, 90, 0.5],
  ],
  glass: [30, 32, 40, 0.62],
  glassOpaque: [28, 29, 34],
  highlight: [255, 255, 255, 0.08],
  rim: [255, 255, 255, 0.16],
  text: [245, 245, 247],
  textSecondary: [199, 199, 204],
  pageText: [245, 245, 247],
  pageTextSecondary: [199, 199, 204],
  focus: [120, 176, 255],
  shadow: [0, 0, 0],
  status: {
    up: { fill: [18, 57, 31], text: [126, 226, 160], dot: [61, 204, 110] },
    down: { fill: [69, 19, 15], text: [255, 155, 146], dot: [255, 99, 86] },
    checking: { fill: [44, 44, 51], text: [199, 199, 204], dot: [150, 150, 160] },
  },
}

export const radii = {
  card: 28,
  cardHover: 36,
  cardPressed: 20,
  pill: 999,
} as const

export const blur = {
  glass: 24,
  saturate: 1.8,
} as const
