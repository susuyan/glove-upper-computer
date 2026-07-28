import { describe, expect, it } from 'vitest'

import { computeDotBinding } from '../glove/binding'
import { GLOVE_PARTS } from '../glove/protocol'
import {
  cellFromCanvasPoint,
  dominantTaxel,
  formatTaxelLabel,
  sameTaxel,
} from './hapticsInspect'

describe('dominantTaxel', () => {
  it('returns the exact cell at integer coordinates', () => {
    const b = computeDotBinding('index', 2, 1)
    expect(dominantTaxel(b)).toEqual({ row: 2, col: 1 })
  })

  it('picks the heaviest corner for fractional coordinates', () => {
    // rowF 1.8, colF 0.2 → nearest is row 2, col 0
    const b = computeDotBinding('palm', 1.8, 0.2)
    expect(dominantTaxel(b)).toEqual({ row: 2, col: 0 })
  })

  it('respects mirrored bindings', () => {
    const index = GLOVE_PARTS.find((p) => p.key === 'index')!
    const b = computeDotBinding('index', 0, 0, true)
    expect(dominantTaxel(b)).toEqual({ row: 0, col: index.cols - 1 })
  })
})

describe('cellFromCanvasPoint', () => {
  const spec = { rows: 5, cols: 4 }

  it('maps normalized coordinates to cells', () => {
    expect(cellFromCanvasPoint(0, 0, spec)).toEqual({ row: 0, col: 0 })
    expect(cellFromCanvasPoint(0.99, 0.99, spec)).toEqual({ row: 4, col: 3 })
    expect(cellFromCanvasPoint(0.5, 0.5, spec)).toEqual({ row: 2, col: 2 })
  })

  it('rejects points outside the canvas', () => {
    expect(cellFromCanvasPoint(-0.01, 0.5, spec)).toBeNull()
    expect(cellFromCanvasPoint(0.5, 1, spec)).toBeNull()
  })
})

describe('formatTaxelLabel', () => {
  it('uses the localized hand and part labels', () => {
    expect(formatTaxelLabel({ hand: 'left', part: 'index', row: 2, col: 3 })).toBe(
      'Left hand · Index · R2C3',
    )
  })
})

describe('sameTaxel', () => {
  it('compares by value including null', () => {
    const a = { hand: 'left', part: 'index', row: 1, col: 2 } as const
    expect(sameTaxel(a, { ...a })).toBe(true)
    expect(sameTaxel(a, { ...a, col: 3 })).toBe(false)
    expect(sameTaxel(a, null)).toBe(false)
    expect(sameTaxel(null, null)).toBe(true)
  })
})
