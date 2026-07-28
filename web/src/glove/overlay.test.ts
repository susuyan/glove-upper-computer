import { describe, expect, it } from 'vitest'

import {
  clearInjectedTaxels,
  combineWithOverlay,
  createInjectionOverlays,
  hasInjections,
  toggleInjectedTaxel,
} from './overlay'
import { GLOVE_PARTS } from './protocol'

const INDEX = GLOVE_PARTS.find((p) => p.key === 'index')!

describe('toggleInjectedTaxel', () => {
  it('lights a taxel, bumps the revision, and toggles back off', () => {
    const overlays = createInjectionOverlays()
    const addr = { hand: 'left', part: 'index', row: 2, col: 1 } as const
    const idx = 2 * INDEX.cols + 1

    expect(toggleInjectedTaxel(overlays, addr)).toBe(true)
    expect(overlays.left.parts.index[idx]).toBe(255)
    expect(overlays.left.revision).toBe(1)
    expect(hasInjections(overlays)).toBe(true)

    expect(toggleInjectedTaxel(overlays, addr)).toBe(false)
    expect(overlays.left.parts.index[idx]).toBe(0)
    expect(hasInjections(overlays)).toBe(false)
  })
})

describe('clearInjectedTaxels', () => {
  it('clears every hand and bumps revisions', () => {
    const overlays = createInjectionOverlays()
    toggleInjectedTaxel(overlays, { hand: 'left', part: 'palm', row: 0, col: 0 })
    toggleInjectedTaxel(overlays, { hand: 'right', part: 'thumb', row: 5, col: 3 })

    clearInjectedTaxels(overlays)
    expect(hasInjections(overlays)).toBe(false)
    expect(overlays.left.revision).toBe(2)
    expect(overlays.right.revision).toBe(2)
  })
})

describe('combineWithOverlay', () => {
  it('takes the element-wise max', () => {
    const live = new Uint8Array([10, 200, 0, 30])
    const overlay = new Uint8Array([255, 0, 0, 40])
    const out = new Uint8Array(4)

    expect(Array.from(combineWithOverlay(live, overlay, out))).toEqual([255, 200, 0, 40])
  })
})
