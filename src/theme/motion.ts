/**
 * Material 3 Expressive motion, as CSS. M3 Expressive specifies springs
 * (stiffness, damping ratio); CSS has no spring, so each spring is sampled into
 * a linear() easing plus the duration it takes to settle.
 */
export interface Spring {
  stiffness: number
  dampingRatio: number
}

/** M3 Expressive motion scheme: spatial springs overshoot, effect springs do not. */
export const springs: Record<
  "spatialFast" | "spatialDefault" | "spatialSlow" | "effectsFast" | "effectsDefault",
  Spring
> = {
  spatialFast: { stiffness: 800, dampingRatio: 0.6 },
  spatialDefault: { stiffness: 380, dampingRatio: 0.8 },
  spatialSlow: { stiffness: 200, dampingRatio: 0.8 },
  effectsFast: { stiffness: 3800, dampingRatio: 1 },
  effectsDefault: { stiffness: 1600, dampingRatio: 1 },
}

export type SpringName = keyof typeof springs

/**
 * UX-9: UI motion lands within 150-300 ms. A spring is drawn until it is within
 * 2% of rest, clamped to that window; the last sample is pinned to 1.
 */
export const MIN_MOTION_MS = 150
export const MAX_MOTION_MS = 300
export const CSS_SETTLE_TOLERANCE = 0.02

/** Unit-mass spring from 0 to 1, at rest at t = 0; t in seconds. */
export function springPosition({ stiffness, dampingRatio }: Spring, t: number): number {
  const omega = Math.sqrt(stiffness)
  if (dampingRatio < 1) {
    const omegaD = omega * Math.sqrt(1 - dampingRatio ** 2)
    const envelope = Math.exp(-dampingRatio * omega * t)
    return 1 - envelope * (Math.cos(omegaD * t) + ((dampingRatio * omega) / omegaD) * Math.sin(omegaD * t))
  }
  return 1 - Math.exp(-omega * t) * (1 + omega * t)
}

/** Seconds until the spring stays within `tolerance` of rest. */
export function settleTime(spring: Spring, tolerance = 0.002): number {
  const step = 0.001
  let last = 0
  for (let t = 0; t < 5; t += step) {
    if (Math.abs(1 - springPosition(spring, t)) > tolerance) last = t
  }
  return Math.min(5, last + step)
}

function round(value: number, places: number): number {
  const f = 10 ** places
  return Math.round(value * f) / f
}

/** The spring as a CSS linear() easing and its duration in milliseconds. */
export function springToCss(spring: Spring, samples = 32): { easing: string; durationMs: number } {
  const duration = Math.min(
    Math.max(settleTime(spring, CSS_SETTLE_TOLERANCE), MIN_MOTION_MS / 1000),
    MAX_MOTION_MS / 1000,
  )
  const points: string[] = []
  for (let i = 0; i <= samples; i++) {
    const value = i === samples ? 1 : springPosition(spring, (duration * i) / samples)
    points.push(String(round(value, 4)))
  }
  return { easing: `linear(${points.join(", ")})`, durationMs: Math.round(duration * 1000) }
}

/** cubic-bezier stand-ins for browsers without linear(). */
export const fallbackEasing: Record<SpringName, string> = {
  spatialFast: "cubic-bezier(0.34, 1.56, 0.64, 1)",
  spatialDefault: "cubic-bezier(0.34, 1.3, 0.64, 1)",
  spatialSlow: "cubic-bezier(0.34, 1.25, 0.64, 1)",
  effectsFast: "cubic-bezier(0.31, 0.94, 0.34, 1)",
  effectsDefault: "cubic-bezier(0.34, 0.8, 0.34, 1)",
}
