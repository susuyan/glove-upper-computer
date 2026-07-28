import { describe, expect, it } from 'vitest'

import { hapticsDisplayFrame, mirrorsDisplayGeometry } from './hapticsDisplay'

describe('mirrorsDisplayGeometry', () => {
  it('mirrors the source palmar model when rendering the right hand', () => {
    expect(mirrorsDisplayGeometry('right')).toBe(true)
    expect(mirrorsDisplayGeometry('left')).toBe(false)
  })
})

describe('hapticsDisplayFrame', () => {
  it('uses a palmar orthographic frame with model Z as screen up', () => {
    expect(hapticsDisplayFrame(1)).toEqual({
      cameraAxis: 'palmar-y',
      upAxis: 'z',
      cameraPosition: [0, -26, -10.5],
      target: [0, 0, 1.15],
      verticalSpan: 8.6,
      zOffset: -0.8,
    })
  })

  it('keeps both-hands mode slightly wider', () => {
    expect(hapticsDisplayFrame(2).verticalSpan).toBeGreaterThan(hapticsDisplayFrame(1).verticalSpan)
    expect(hapticsDisplayFrame(2).cameraPosition).toEqual([0, -26, -12.5])
    expect(hapticsDisplayFrame(2).target).toEqual([0, 0, 1.45])
  })
})
