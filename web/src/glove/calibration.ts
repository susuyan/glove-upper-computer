import { GLOVE_PARTS } from './protocol'
import type { Hand } from './live'
import type { GlovePartKey } from './protocol'

// Orientation calibration for the physical taxel matrices. The wiring
// direction of each part (which end is row 0, which side is col 0) and the
// left-hand mirroring are assumptions until verified with a press test, so
// they live in a config that can be flipped at runtime and persisted.

export interface PartOrientation {
  /** row 0 is at the `base` end instead of the fingertip end */
  rowFlip: boolean
  /** col 0 is on the opposite side of the patch */
  colFlip: boolean
  /** matrix axes are rotated before row/column flips are applied */
  rotation?: 'ccw90' | 'cw90'
  /** swaps normalized matrix row and column axes without exposing a flip */
  matrixTransform?: 'transpose'
}

export interface HandCalibration {
  /** left glove reads its columns mirrored relative to the right one */
  leftColMirror: boolean
  /** Legacy shared orientation; kept for migration and fallback. */
  parts: Record<GlovePartKey, PartOrientation>
  /** Physical wiring orientation can differ per glove and per part. */
  hands: Record<Hand, Record<GlovePartKey, PartOrientation>>
}

export const CALIBRATION_STORAGE_KEY = 'glove-upper-computer.haptics-calibration.v1'
export const LEGACY_CALIBRATION_STORAGE_KEY = 'haptics.calibration.v4'

type CalibrationStorage = Pick<Storage, 'getItem'> & Partial<Pick<Storage, 'setItem'>>

export function defaultCalibration(): HandCalibration {
  const parts = defaultPartOrientations()
  return {
    leftColMirror: false,
    parts,
    hands: defaultHandOrientations(parts),
  }
}

/** Stable string identity, cheap to compare inside render loops. */
export function calibrationKey(c: HandCalibration): string {
  const handFlags = (['left', 'right'] as const)
    .map((hand) =>
      GLOVE_PARTS.map((p) => {
        const o = orientationForHandPart(c, hand, p.key)
        const rotationFlag = o.rotation === 'ccw90' ? 'Q' : o.rotation === 'cw90' ? 'W' : '-'
        const transformFlag = o.matrixTransform === 'transpose' ? 'T' : '-'
        return `${o.rowFlip ? 'R' : '-'}${o.colFlip ? 'C' : '-'}${rotationFlag}${transformFlag}`
      }).join(''),
    )
    .join('|')
  return `${c.leftColMirror ? 'M' : '-'}${handFlags}`
}

export function orientationForHandPart(
  c: HandCalibration,
  hand: Hand,
  part: GlovePartKey,
): PartOrientation {
  return c.hands?.[hand]?.[part] ?? c.parts[part] ?? { rowFlip: false, colFlip: false }
}

export function loadCalibration(storage: CalibrationStorage | null = defaultStorage()): HandCalibration {
  const fallback = defaultCalibration()
  if (!storage) return fallback
  try {
    const current = storage.getItem(CALIBRATION_STORAGE_KEY)
    const legacy = current ? null : storage.getItem(LEGACY_CALIBRATION_STORAGE_KEY)
    const raw = current ?? legacy
    if (!raw) return fallback
    if (legacy && storage.setItem) storage.setItem(CALIBRATION_STORAGE_KEY, legacy)
    const parsed = JSON.parse(raw) as Partial<HandCalibration>
    if (typeof parsed.leftColMirror === 'boolean') {
      fallback.leftColMirror = parsed.leftColMirror
    }
    for (const part of GLOVE_PARTS) {
      const o = parsed.parts?.[part.key]
      if (!o) continue
      if (typeof o.rowFlip === 'boolean') fallback.parts[part.key].rowFlip = o.rowFlip
      if (typeof o.colFlip === 'boolean') fallback.parts[part.key].colFlip = o.colFlip
      if (o.rotation === 'ccw90' || o.rotation === 'cw90') fallback.parts[part.key].rotation = o.rotation
      if (o.matrixTransform === 'transpose') fallback.parts[part.key].matrixTransform = o.matrixTransform
    }
    fallback.hands = defaultHandOrientations(fallback.parts)
    for (const hand of ['left', 'right'] as const) {
      for (const part of GLOVE_PARTS) {
        const o = parsed.hands?.[hand]?.[part.key]
        if (!o) continue
        if (typeof o.rowFlip === 'boolean') fallback.hands[hand][part.key].rowFlip = o.rowFlip
        if (typeof o.colFlip === 'boolean') fallback.hands[hand][part.key].colFlip = o.colFlip
        if (o.rotation === 'ccw90' || o.rotation === 'cw90') fallback.hands[hand][part.key].rotation = o.rotation
        if (o.matrixTransform === 'transpose') fallback.hands[hand][part.key].matrixTransform = o.matrixTransform
      }
    }
    return fallback
  } catch {
    return fallback
  }
}

export function saveCalibration(
  c: HandCalibration,
  storage: Pick<Storage, 'setItem'> | null = defaultStorage(),
): void {
  storage?.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify(c))
}

function defaultStorage(): Storage | null {
  return typeof localStorage === 'undefined' ? null : localStorage
}

function defaultPartOrientations(): Record<GlovePartKey, PartOrientation> {
  return Object.fromEntries(
    GLOVE_PARTS.map((p) => [p.key, { rowFlip: false, colFlip: false }]),
  ) as Record<GlovePartKey, PartOrientation>
}

function defaultHandOrientations(
  parts: Record<GlovePartKey, PartOrientation>,
): Record<Hand, Record<GlovePartKey, PartOrientation>> {
  const hands = {
    left: clonePartOrientations(parts),
    right: clonePartOrientations(parts),
  }
  hands.left.thumb.rotation = 'ccw90'
  hands.left.palm.matrixTransform = 'transpose'
  for (const part of ['index', 'middle', 'ring', 'little'] as const) {
    hands.left[part].rotation = 'ccw90'
    hands.right[part].rotation = 'ccw90'
  }
  hands.right.thumb.rotation = 'ccw90'
  hands.right.palm.matrixTransform = 'transpose'
  return hands
}

function clonePartOrientations(
  parts: Record<GlovePartKey, PartOrientation>,
): Record<GlovePartKey, PartOrientation> {
  return Object.fromEntries(
    GLOVE_PARTS.map((p) => {
      const o = parts[p.key]
      return [p.key, {
        rowFlip: o.rowFlip,
        colFlip: o.colFlip,
        ...(o.rotation ? { rotation: o.rotation } : {}),
        ...(o.matrixTransform ? { matrixTransform: o.matrixTransform } : {}),
      }]
    }),
  ) as Record<GlovePartKey, PartOrientation>
}
