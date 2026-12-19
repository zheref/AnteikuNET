import { rgb, rgba } from "./color"
import { fallbackEasing, SpringName, springs, springToCss } from "./motion"
import { blur, dark, light, radii, Scheme } from "./tokens"

function schemeVariables(s: Scheme): string {
  const [a1, a2, a3] = s.ambient
  return [
    `--color-base: ${rgb(s.base)};`,
    `--ambient-1: ${rgba(a1)};`,
    `--ambient-2: ${rgba(a2)};`,
    `--ambient-3: ${rgba(a3)};`,
    `--glass-fill: ${rgba(s.glass)};`,
    `--glass-fill-opaque: ${rgb(s.glassOpaque)};`,
    `--glass-highlight: ${rgba(s.highlight)};`,
    `--glass-rim: ${rgba(s.rim)};`,
    `--text: ${rgb(s.text)};`,
    `--text-secondary: ${rgb(s.textSecondary)};`,
    `--page-text: ${rgb(s.pageText)};`,
    `--page-text-secondary: ${rgb(s.pageTextSecondary)};`,
    `--focus: ${rgb(s.focus)};`,
    `--shadow-color: ${s.shadow.join(" ")};`,
    ...(["up", "down", "checking"] as const).flatMap(k => [
      `--status-${k}-fill: ${rgb(s.status[k].fill)};`,
      `--status-${k}-text: ${rgb(s.status[k].text)};`,
      `--status-${k}-dot: ${rgb(s.status[k].dot)};`,
    ]),
  ].join("")
}

function motionVariables(): { fallback: string; linear: string } {
  const names = Object.keys(springs) as SpringName[]
  const fallback = names
    .map(n => {
      const { durationMs } = springToCss(springs[n])
      return `--motion-${n}: ${fallbackEasing[n]};--motion-${n}-duration: ${durationMs}ms;`
    })
    .join("")
  const linear = names.map(n => `--motion-${n}: ${springToCss(springs[n]).easing};`).join("")
  return { fallback, linear }
}

/** The whole token sheet: light by default, dark by preference, springs where supported. */
export function cssVariables(): string {
  const motion = motionVariables()
  const shape =
    `--coffee: 34 19 12;--cream: #fff6e6;--gold: #ffdaa1;--sage: #a4d794;` +
    `--side-inset: max(env(safe-area-inset-left, 0px), env(safe-area-inset-right, 0px));` +
    `--radius-card: ${radii.card}px;--radius-card-hover: ${radii.cardHover}px;` +
    `--radius-card-pressed: ${radii.cardPressed}px;--radius-pill: ${radii.pill}px;` +
    `--glass-blur: ${blur.glass}px;--glass-saturate: ${blur.saturate};`
  return (
    `:root{color-scheme: light dark;${schemeVariables(light)}${shape}${motion.fallback}}` +
    `@media (pointer: coarse) and (display-mode: browser){:root{--hero-edge: rgb(var(--coffee));}}` +
    `@media (prefers-color-scheme: dark){:root:not([data-scheme]){${schemeVariables(dark)}}}` +
    `:root[data-scheme="light"]{color-scheme: light;}` +
    `:root[data-scheme="dark"]{color-scheme: dark;${schemeVariables(dark)}}` +
    `@supports (transition-timing-function: linear(0, 1)){:root{${motion.linear}}}`
  )
}
