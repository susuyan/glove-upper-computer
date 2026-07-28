import { describe, expect, it } from 'vitest'

import {
  CALIBRATION_STORAGE_KEY,
  LEGACY_CALIBRATION_STORAGE_KEY,
  calibrationKey,
  defaultCalibration,
  loadCalibration,
  orientationForHandPart,
  saveCalibration,
} from './calibration'

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    map,
  }
}

describe('defaultCalibration', () => {
  it('uses the press-tested hand-specific rotations and palm flips', () => {
    const c = defaultCalibration()
    expect(c.leftColMirror).toBe(false)
    for (const o of Object.values(c.parts)) {
      expect(o).toEqual({ rowFlip: false, colFlip: false })
    }
    for (const part of ['index', 'middle', 'ring', 'little'] as const) {
      expect(c.hands.left[part]).toEqual({ rowFlip: false, colFlip: false, rotation: 'ccw90' })
      expect(c.hands.right[part]).toEqual({ rowFlip: false, colFlip: false, rotation: 'ccw90' })
    }
    expect(c.hands.left.thumb).toEqual({ rowFlip: false, colFlip: false, rotation: 'ccw90' })
    expect(c.hands.left.palm).toEqual({ rowFlip: false, colFlip: false, matrixTransform: 'transpose' })
    expect(c.hands.right.thumb).toEqual({ rowFlip: false, colFlip: false, rotation: 'ccw90' })
    expect(c.hands.right.palm).toEqual({ rowFlip: false, colFlip: false, matrixTransform: 'transpose' })
  })
})

describe('calibrationKey', () => {
  it('changes when any flag changes', () => {
    const base = defaultCalibration()
    const flipped = defaultCalibration()
    flipped.hands.left.index.rowFlip = true

    expect(calibrationKey(base)).not.toBe(calibrationKey(flipped))
    expect(calibrationKey(base)).toBe(calibrationKey(defaultCalibration()))
  })
})

describe('load/save round trip', () => {
  it('persists and restores flips', () => {
    const storage = memoryStorage()
    const c = defaultCalibration()
    c.leftColMirror = false
    c.hands.right.palm.colFlip = true
    saveCalibration(c, storage)

    const restored = loadCalibration(storage)
    expect(restored.leftColMirror).toBe(false)
    expect(restored.hands.right.palm.colFlip).toBe(true)
    expect(restored.hands.left.palm.colFlip).toBe(false)
    expect(restored.hands.right.index.colFlip).toBe(false)
  })

  it('falls back to defaults on corrupt or missing payloads', () => {
    expect(loadCalibration(memoryStorage())).toEqual(defaultCalibration())
    expect(
      loadCalibration(memoryStorage({ [CALIBRATION_STORAGE_KEY]: 'not json' })),
    ).toEqual(defaultCalibration())
    expect(loadCalibration(null)).toEqual(defaultCalibration())
  })

  it('merges partial payloads over the defaults', () => {
    const storage = memoryStorage({
      [CALIBRATION_STORAGE_KEY]: JSON.stringify({ parts: { thumb: { rowFlip: true } } }),
    })
    const restored = loadCalibration(storage)
    expect(restored.parts.thumb.rowFlip).toBe(true)
    expect(restored.hands.left.thumb.rowFlip).toBe(true)
    expect(restored.hands.left.thumb.rotation).toBe('ccw90')
    expect(restored.hands.right.thumb.rowFlip).toBe(true)
    expect(restored.parts.thumb.colFlip).toBe(false)
    expect(restored.leftColMirror).toBe(false)
  })

  it('restores per-hand flips independently', () => {
    const storage = memoryStorage({
      [CALIBRATION_STORAGE_KEY]: JSON.stringify({
        hands: {
          left: { thumb: { rowFlip: true } },
          right: { palm: { colFlip: true } },
        },
      }),
    })
    const restored = loadCalibration(storage)
    expect(orientationForHandPart(restored, 'left', 'thumb')).toEqual({
      rowFlip: true,
      colFlip: false,
      rotation: 'ccw90',
    })
    expect(orientationForHandPart(restored, 'right', 'thumb')).toEqual({
      rowFlip: false,
      colFlip: false,
      rotation: 'ccw90',
    })
    expect(orientationForHandPart(restored, 'right', 'palm')).toEqual({
      rowFlip: false,
      colFlip: true,
      matrixTransform: 'transpose',
    })
  })

  it('migrates the legacy multimodal calibration into the standalone namespace', () => {
    const legacy = defaultCalibration()
    legacy.hands.left.index.rowFlip = true
    const storage = memoryStorage({
      [LEGACY_CALIBRATION_STORAGE_KEY]: JSON.stringify(legacy),
    })

    expect(loadCalibration(storage).hands.left.index.rowFlip).toBe(true)
    expect(storage.map.get(CALIBRATION_STORAGE_KEY)).toBe(JSON.stringify(legacy))
  })
})
