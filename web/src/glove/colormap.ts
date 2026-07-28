// Pressure color ramp for the dot-matrix hand display.
// A single continuous ramp: resting dots sit at the low end (lilac) and
// pressure walks smoothly through magenta and orange up to bright yellow,
// so hot zones blend into the resting lattice without a color break.
// LUT of 256 RGB triplets in [0, 1] (sRGB).

interface RampStop {
  t: number
  rgb: [number, number, number]
}

// The first two stops are nearly identical so sensor noise near zero
// stays visually at the resting violet instead of flickering warm.
// Resting violet is kept deep so the lattice stays readable on the
// light-gray hand mesh; pressure walks it brighter and warmer.
const HEAT_STOPS: RampStop[] = [
  { t: 0.0, rgb: [86, 74, 170] }, // resting deep violet
  { t: 0.12, rgb: [94, 72, 168] },
  { t: 0.3, rgb: [168, 80, 176] }, // violet magenta
  { t: 0.5, rgb: [214, 62, 125] }, // rose
  { t: 0.7, rgb: [240, 100, 60] }, // orange red
  { t: 0.85, rgb: [250, 160, 50] }, // orange
  { t: 1.0, rgb: [255, 233, 90] }, // hot yellow
]

export const HEAT_LUT: Float32Array = (() => {
  const lut = new Float32Array(256 * 3)
  for (let i = 0; i < 256; i++) {
    const t = i / 255
    let hi = 1
    while (hi < HEAT_STOPS.length - 1 && HEAT_STOPS[hi].t < t) hi++
    const a = HEAT_STOPS[hi - 1]
    const b = HEAT_STOPS[hi]
    const f = (t - a.t) / (b.t - a.t)
    for (let c = 0; c < 3; c++) {
      lut[i * 3 + c] = (a.rgb[c] + (b.rgb[c] - a.rgb[c]) * f) / 255
    }
  }
  return lut
})()

export function pressureToHeatValue(rawValue: number, gain: number): number {
  const normalized = Math.min(1, Math.max(0, (rawValue * gain) / 255))
  return Math.min(255, Math.max(0, Math.pow(normalized, 0.55) * 255))
}

export function heatCss(value255: number): string {
  const i = Math.min(255, Math.max(0, value255 | 0)) * 3
  const r = (HEAT_LUT[i] * 255) | 0
  const g = (HEAT_LUT[i + 1] * 255) | 0
  const b = (HEAT_LUT[i + 2] * 255) | 0
  return `rgb(${r},${g},${b})`
}
