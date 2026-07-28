import { describe, expect, it } from 'vitest'

import { createEmptyLives } from '../glove/live'
import { HAPTICS_ACTIVITY_SAMPLE_MS, createHapticsActivityModel } from './hapticsActivity'

describe('createHapticsActivityModel', () => {
  it('samples aggregate activity every 240 milliseconds', () => {
    expect(HAPTICS_ACTIVITY_SAMPLE_MS).toBe(240)
  })

  it('summarizes live glove pressure by hand and sensor region', () => {
    const lives = createEmptyLives()
    lives.left.parts.index.fill(10)
    lives.left.parts.palm.fill(40)
    lives.right.parts.thumb.fill(80)
    lives.right.parts.palm.fill(20)

    const model = createHapticsActivityModel(lives)

    expect(model.left.level).toBeGreaterThan(model.right.level)
    expect(model.left.peak).toBe(40)
    expect(model.right.peak).toBe(80)
    expect(model.left.zones.find((zone) => zone.key === 'palm')?.level).toBeCloseTo(40 / 255, 4)
    expect(model.right.zones.find((zone) => zone.key === 'thumb')?.level).toBeCloseTo(80 / 255, 4)
  })

  it('returns quiet zeroed output for empty live values', () => {
    const model = createHapticsActivityModel(createEmptyLives())

    expect(model.left.level).toBe(0)
    expect(model.right.level).toBe(0)
    expect(model.left.peak).toBe(0)
    expect(model.right.peak).toBe(0)
    expect(model.left.zones.every((zone) => zone.level === 0)).toBe(true)
    expect(model.right.zones.every((zone) => zone.level === 0)).toBe(true)
  })
})
