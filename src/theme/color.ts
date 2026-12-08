/** WCAG 2.2 colour arithmetic, used to prove the glass tokens (ANT#1 SC-1). */
export type RGB = readonly [number, number, number]
export type RGBA = readonly [number, number, number, number]

/** Source-over composite of a translucent colour onto an opaque one. */
export function composite(top: RGBA, bottom: RGB): RGB {
  const a = top[3]
  return [0, 1, 2].map(i => top[i] * a + bottom[i] * (1 - a)) as unknown as RGB
}

function channel(value: number): number {
  const c = value / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

export function relativeLuminance([r, g, b]: RGB): number {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

export function contrastRatio(a: RGB, b: RGB): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

export function rgba([r, g, b, a]: RGBA): string {
  return `rgba(${r}, ${g}, ${b}, ${a})`
}

/** #rrggbb, for places that take no CSS functions (the theme-color meta). */
export function hex(color: RGB): string {
  return `#${color.map(c => Math.round(c).toString(16).padStart(2, "0")).join("")}`
}

export function rgb([r, g, b]: RGB): string {
  return `rgb(${r}, ${g}, ${b})`
}
