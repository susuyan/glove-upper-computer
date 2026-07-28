import { computeDotBinding, mirrorsColumns } from '../glove/binding'
import { orientationForHandPart } from '../glove/calibration'
import type { HandCalibration } from '../glove/calibration'
import type { DotBinding } from '../glove/binding'
import type { Hand } from '../glove/live'
import { GLOVE_PARTS } from '../glove/protocol'
import type { GlovePartKey } from '../glove/protocol'

/** Maps a visible calibration-matrix cell to the same physical taxel data as the 3D hand. */
export function matrixCellBinding(
  part: GlovePartKey,
  row: number,
  col: number,
  hand: Hand,
  calibration: HandCalibration,
): DotBinding {
  const spec = GLOVE_PARTS.find((entry) => entry.key === part)!
  // The 3D right hand is mirrored across X. The thumb preview needs the
  // matching display-only column mirror so left/right presses agree.
  const displayCol = hand === 'right' && part === 'thumb' ? spec.cols - 1 - col : col
  return computeDotBinding(
    part,
    row,
    displayCol,
    mirrorsColumns(hand, calibration.leftColMirror),
    orientationForHandPart(calibration, hand, part),
  )
}
