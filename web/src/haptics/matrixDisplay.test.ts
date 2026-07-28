import { describe, expect, it } from 'vitest'

import { computeDotBinding, mirrorsColumns } from '../glove/binding'
import { defaultCalibration, orientationForHandPart } from '../glove/calibration'
import { GLOVE_PARTS } from '../glove/protocol'
import { matrixCellBinding } from './matrixDisplay'

describe('matrixCellBinding', () => {
  it('uses the same calibrated thumb mapping as the 3D hand render', () => {
    const calibration = defaultCalibration()
    const thumb = GLOVE_PARTS.find((part) => part.key === 'thumb')!
    for (const [row, col] of [[0, 0], [2, 1], [5, 3]] as const) {
      expect(matrixCellBinding('thumb', row, col, 'left', calibration)).toEqual(
        computeDotBinding(
          'thumb',
          row,
          col,
          mirrorsColumns('left', calibration.leftColMirror),
          orientationForHandPart(calibration, 'left', 'thumb'),
        ),
      )
      expect(matrixCellBinding('thumb', row, col, 'right', calibration)).toEqual(
        computeDotBinding(
          'thumb',
          row,
          thumb.cols - 1 - col,
          mirrorsColumns('right', calibration.leftColMirror),
          orientationForHandPart(calibration, 'right', 'thumb'),
        ),
      )
    }
  })
})
