import { describe, expect, it } from 'vitest'

import type { GloveBadge } from '../glove/live'
import { createHapticsControlModel } from './hapticsControls'

const badge: GloveBadge = {
  connected: true,
  kibps: 122.4,
  hands: {
    left: { online: true, cycleHz: 141, crcErrors: 0, crcDelta: 0 },
    right: { online: false, cycleHz: 0, crcErrors: 0, crcDelta: 0 },
  },
}

describe('createHapticsControlModel', () => {
  it('keeps the operator metrics compact for the tactile panel overlay', () => {
    const model = createHapticsControlModel(badge, 3)

    expect(model.leftRate).toBe('141 Hz')
    expect(model.rightRate).toBe('offline')
    expect(model.bandwidth).toBe('122.4 KiB/s')
    expect(model.maxRawLabel).toBe('85')
    expect(model.gradientStops).toHaveLength(11)
  })
})
