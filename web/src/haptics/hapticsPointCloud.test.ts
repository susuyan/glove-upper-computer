import { describe, expect, it } from 'vitest'

import { pressureDotScale } from './hapticsPointCloud'

describe('pressureDotScale', () => {
  it('keeps resting and low-pressure dots at base size', () => {
    expect(pressureDotScale(0)).toBe(1)
    expect(pressureDotScale(64)).toBe(1)
  })

  it('grows monotonically through the pressure range', () => {
    expect(pressureDotScale(96)).toBeGreaterThan(1)
    expect(pressureDotScale(96)).toBeLessThan(pressureDotScale(160))
    expect(pressureDotScale(160)).toBeLessThan(pressureDotScale(224))
  })

  it('caps at the maximum growth', () => {
    expect(pressureDotScale(224)).toBeCloseTo(1.22, 10)
    expect(pressureDotScale(255)).toBe(pressureDotScale(224))
    expect(pressureDotScale(999)).toBe(pressureDotScale(224))
  })
})
