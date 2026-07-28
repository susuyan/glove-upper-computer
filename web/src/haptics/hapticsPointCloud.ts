export const SENSOR_RADIUS = 0.027

// Pressure-driven dot growth: resting dots stay at base size and hot dots
// grow slightly, so peaks read through size as well as color without any
// additive glow (matching the vendor tool's look).
const SCALE_RAMP_START = 64
const SCALE_RAMP_END = 224
const SCALE_GAIN = 0.22

export function pressureDotScale(heat: number): number {
  const t = Math.min(
    1,
    Math.max(0, (heat - SCALE_RAMP_START) / (SCALE_RAMP_END - SCALE_RAMP_START)),
  )
  const smooth = t * t * (3 - 2 * t)
  return 1 + SCALE_GAIN * smooth
}
