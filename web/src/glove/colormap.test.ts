import { describe, expect, it } from 'vitest'

import { HEAT_LUT, heatCss, pressureToHeatValue } from './colormap'

describe('pressureToHeatValue', () => {
  it('boosts mid-range pressure while keeping zero at rest', () => {
    expect(pressureToHeatValue(0, 5)).toBe(0)
    expect(pressureToHeatValue(20, 5)).toBeGreaterThan(150)
  })

  it('clamps strong pressure to the top of the color ramp', () => {
    expect(pressureToHeatValue(255, 5)).toBe(255)
    expect(pressureToHeatValue(80, 8)).toBe(255)
  })
})

describe('HEAT_LUT', () => {
  it('rests at deep violet and peaks at hot yellow', () => {
    expect(heatCss(0)).toBe('rgb(86,74,170)')
    expect(heatCss(255)).toBe('rgb(255,233,90)')
  })

  it('keeps the near-zero band at the resting color so noise stays calm', () => {
    const restR = HEAT_LUT[0]
    const noiseR = HEAT_LUT[20 * 3]
    expect(Math.abs(noiseR - restR)).toBeLessThan(0.05)
  })

  it('is monotonically warmer: red rises and blue falls along the ramp', () => {
    expect(HEAT_LUT[255 * 3]).toBeGreaterThan(HEAT_LUT[0])
    expect(HEAT_LUT[255 * 3 + 2]).toBeLessThan(HEAT_LUT[2])
  })
})
