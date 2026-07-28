import { orientationForHandPart } from './calibration'
import type { HandCalibration, PartOrientation } from './calibration'
import type { Hand } from './live'
import type { GlovePartKey } from './protocol'

export interface OrientationGroup {
  label: string
  parts: GlovePartKey[]
}

export const HAPTICS_ORIENTATION_GROUPS: OrientationGroup[] = [
  { label: 'Thumb', parts: ['thumb'] },
  { label: 'Fingers', parts: ['index', 'middle', 'ring', 'little'] },
  { label: 'Palm', parts: ['palm'] },
]

export function groupOrientation(
  calibration: HandCalibration,
  hand: Hand,
  parts: GlovePartKey[],
): PartOrientation {
  const first = orientationForHandPart(calibration, hand, parts[0])
  return {
    rowFlip: parts.every((part) => orientationForHandPart(calibration, hand, part).rowFlip === first.rowFlip)
      ? first.rowFlip
      : false,
    colFlip: parts.every((part) => orientationForHandPart(calibration, hand, part).colFlip === first.colFlip)
      ? first.colFlip
      : false,
  }
}

export function setHandGroupOrientation(
  calibration: HandCalibration,
  hand: Hand,
  parts: GlovePartKey[],
  patch: Partial<PartOrientation>,
): void {
  for (const part of parts) {
    Object.assign(calibration.hands[hand][part], patch)
  }
}
