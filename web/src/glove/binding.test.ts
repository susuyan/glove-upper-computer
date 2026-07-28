import { describe, expect, it } from 'vitest'

import { computeDotBinding, mirrorsColumns, sampleBinding } from './binding'
import { GLOVE_PARTS } from './protocol'

describe('computeDotBinding', () => {
  it('samples the exact taxel at integer coordinates', () => {
    const index = GLOVE_PARTS.find((p) => p.key === 'index')! // 5x4
    const values = new Uint8Array(index.rows * index.cols)
    values[2 * index.cols + 1] = 200

    const b = computeDotBinding('index', 2, 1)
    expect(sampleBinding(values, b)).toBe(200)
  })

  it('interpolates between neighboring taxels', () => {
    const index = GLOVE_PARTS.find((p) => p.key === 'index')!
    const values = new Uint8Array(index.rows * index.cols)
    values[0 * index.cols + 0] = 100
    values[0 * index.cols + 1] = 200

    const b = computeDotBinding('index', 0, 0.5)
    expect(sampleBinding(values, b)).toBeCloseTo(150)
  })

  it('mirrors the column axis for the left hand', () => {
    const index = GLOVE_PARTS.find((p) => p.key === 'index')! // cols = 4
    const values = new Uint8Array(index.rows * index.cols)
    values[0 * index.cols + 3] = 240 // rightmost column pressed

    // a dot at colF=0 (visual left edge) reads the mirrored col 3
    const mirrored = computeDotBinding('index', 0, 0, true)
    expect(sampleBinding(values, mirrored)).toBe(240)

    const straight = computeDotBinding('index', 0, 0, false)
    expect(sampleBinding(values, straight)).toBe(0)
  })

  it('mirrors palm columns symmetrically', () => {
    const palm = GLOVE_PARTS.find((p) => p.key === 'palm')! // 16x16
    const values = new Uint8Array(palm.rows * palm.cols)
    values[5 * palm.cols + 2] = 90

    const mirrored = computeDotBinding('palm', 5, palm.cols - 1 - 2, true)
    expect(sampleBinding(values, mirrored)).toBe(90)
  })

  it('flips rows when the calibrated orientation says row 0 is at the base', () => {
    const index = GLOVE_PARTS.find((p) => p.key === 'index')! // 5x4
    const values = new Uint8Array(index.rows * index.cols)
    values[(index.rows - 1) * index.cols + 1] = 120 // last physical row

    const flipped = computeDotBinding('index', 0, 1, false, { rowFlip: true, colFlip: false })
    expect(sampleBinding(values, flipped)).toBe(120)
  })

  it('cancels the left-hand mirror when colFlip is also set (XOR)', () => {
    const index = GLOVE_PARTS.find((p) => p.key === 'index')!
    const values = new Uint8Array(index.rows * index.cols)
    values[0 * index.cols + 0] = 75

    const doubleFlip = computeDotBinding('index', 0, 0, true, { rowFlip: false, colFlip: true })
    expect(sampleBinding(values, doubleFlip)).toBe(75)
  })

  it('interpolates fractional rows under rowFlip', () => {
    const index = GLOVE_PARTS.find((p) => p.key === 'index')!
    const values = new Uint8Array(index.rows * index.cols)
    values[3 * index.cols + 0] = 100
    values[4 * index.cols + 0] = 200

    // rowF=0.5 flips to 3.5 → halfway between physical rows 3 and 4
    const b = computeDotBinding('index', 0.5, 0, false, { rowFlip: true, colFlip: false })
    expect(sampleBinding(values, b)).toBeCloseTo(150)
  })

  it('rotates left thumb and palm coordinates counter-clockwise to correct the physical 90-degree offset', () => {
    const palm = GLOVE_PARTS.find((p) => p.key === 'palm')!
    const centerRows = [7, 8]
    const centerCols = [7, 8]
    const orientation = { rowFlip: false, colFlip: false, rotation: 'ccw90' } as const

    const sampleMarkedCells = (
      markedCells: Array<[row: number, col: number]>,
      visualRow: number,
      visualCol: number,
    ) => {
      const values = new Uint8Array(palm.rows * palm.cols)
      for (const [row, col] of markedCells) values[row * palm.cols + col] = 100
      return sampleBinding(values, computeDotBinding('palm', visualRow, visualCol, false, orientation))
    }

    expect(sampleMarkedCells(centerRows.map((row) => [row, palm.cols - 1]), palm.rows - 1, 7.5)).toBe(100)
    expect(sampleMarkedCells(centerCols.map((col) => [0, col]), 7.5, palm.cols - 1)).toBe(100)
    expect(sampleMarkedCells(centerRows.map((row) => [row, 0]), 0, 7.5)).toBe(100)
    expect(sampleMarkedCells(centerCols.map((col) => [palm.rows - 1, col]), 7.5, 0)).toBe(100)
  })

  it('rotates right palm coordinates clockwise to correct the physical 90-degree offset', () => {
    const palm = GLOVE_PARTS.find((p) => p.key === 'palm')!
    const centerRows = [7, 8]
    const centerCols = [7, 8]
    const orientation = { rowFlip: false, colFlip: false, rotation: 'cw90' } as const

    const sampleMarkedCells = (
      markedCells: Array<[row: number, col: number]>,
      visualRow: number,
      visualCol: number,
    ) => {
      const values = new Uint8Array(palm.rows * palm.cols)
      for (const [row, col] of markedCells) values[row * palm.cols + col] = 100
      return sampleBinding(values, computeDotBinding('palm', visualRow, visualCol, false, orientation))
    }

    expect(sampleMarkedCells(centerCols.map((col) => [palm.rows - 1, col]), 7.5, palm.cols - 1)).toBe(100)
    expect(sampleMarkedCells(centerRows.map((row) => [row, palm.cols - 1]), 0, 7.5)).toBe(100)
    expect(sampleMarkedCells(centerCols.map((col) => [0, col]), 7.5, 0)).toBe(100)
    expect(sampleMarkedCells(centerRows.map((row) => [row, 0]), palm.rows - 1, 7.5)).toBe(100)
  })

  it('uses a transpose transform to replace the verified palm row or column flip', () => {
    const samples: Array<[number, number]> = [[0, 0], [3.25, 1.5], [9.75, 13.5], [15, 15]]
    const values = Uint8Array.from({ length: 16 * 16 }, (_, index) => index)
    const transpose = { rowFlip: false, colFlip: false, matrixTransform: 'transpose' } as const
    const leftPalmCalibration = { rowFlip: true, colFlip: false, rotation: 'ccw90' } as const
    const rightPalmCalibration = { rowFlip: false, colFlip: true, rotation: 'cw90' } as const

    for (const [row, col] of samples) {
      const transposed = sampleBinding(values, computeDotBinding('palm', row, col, false, transpose))
      expect(transposed).toBeCloseTo(
        sampleBinding(values, computeDotBinding('palm', row, col, false, leftPalmCalibration)),
      )
      expect(transposed).toBeCloseTo(
        sampleBinding(values, computeDotBinding('palm', row, col, false, rightPalmCalibration)),
      )
    }
  })
})

describe('mirrorsColumns', () => {
  it('mirrors only the left hand', () => {
    expect(mirrorsColumns('left')).toBe(true)
    expect(mirrorsColumns('right')).toBe(false)
  })

  it('honors the calibrated leftColMirror override', () => {
    expect(mirrorsColumns('left', false)).toBe(false)
    expect(mirrorsColumns('right', true)).toBe(false)
  })
})
