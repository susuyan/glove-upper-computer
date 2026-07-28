import { describe, expect, it } from 'vitest'

import {
  CALIBRATION_WINDOW_POSITION_STORAGE_KEY,
  loadCalibrationWindowPosition,
  moveCalibrationWindow,
  saveCalibrationWindowPosition,
} from './calibrationWindow'

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  }
}

describe('calibration window position', () => {
  it('uses the standalone storage namespace', () => {
    expect(CALIBRATION_WINDOW_POSITION_STORAGE_KEY).toBe(
      'glove-upper-computer.calibration-window-position.v1',
    )
  })

  it('moves by pointer delta and restores the saved position', () => {
    expect(moveCalibrationWindow({ x: 12, y: -8 }, { x: 100, y: 80 }, { x: 145, y: 48 })).toEqual({
      x: 57,
      y: -40,
    })

    const storage = memoryStorage()
    saveCalibrationWindowPosition({ x: 57, y: -40 }, storage)
    expect(loadCalibrationWindowPosition(storage)).toEqual({ x: 57, y: -40 })
    expect(loadCalibrationWindowPosition(memoryStorage({ [CALIBRATION_WINDOW_POSITION_STORAGE_KEY]: 'bad' }))).toEqual({
      x: 0,
      y: 0,
    })
  })

  it('isolates storage failures while saving a position', () => {
    const storage = {
      setItem: () => { throw new Error('storage unavailable') },
    }

    expect(() => saveCalibrationWindowPosition({ x: 12, y: -8 }, storage)).not.toThrow()
  })
})
