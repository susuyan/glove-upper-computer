import type { PartOrientation } from './calibration'
import { GLOVE_PARTS } from './protocol'
import type { GlovePartKey, GlovePartSpec } from './protocol'
import type { Hand } from './live'

// The left glove's taxel matrix is wired identically to the right one, so
// when worn on the mirrored hand its columns run the opposite way across the
// finger pads and the palm. Rendering therefore mirrors colF for the left
// hand. This default (and the per-part orientations) can be overridden at
// runtime via the calibration config once verified by a press test.
export const LEFT_HAND_COL_MIRROR = true

export interface DotBinding {
  part: GlovePartKey
  i00: number
  i01: number
  i10: number
  i11: number
  w00: number
  w01: number
  w10: number
  w11: number
}

const SPEC_BY_KEY = new Map<GlovePartKey, GlovePartSpec>(
  GLOVE_PARTS.map((p) => [p.key, p]),
)

export function mirrorsColumns(hand: Hand, leftColMirror = LEFT_HAND_COL_MIRROR): boolean {
  return hand === 'left' && leftColMirror
}

/**
 * Bilinear sampling weights binding one visual dot to the four surrounding
 * taxels of its part matrix. `mirrorCols` flips the column axis so the same
 * dot geometry can be reused for the mirrored (left) hand; `orientation`
 * applies the part's calibrated wiring flips on top of that.
 */
export function computeDotBinding(
  part: GlovePartKey,
  rowF: number,
  colF: number,
  mirrorCols = false,
  orientation?: PartOrientation,
): DotBinding {
  const spec = SPEC_BY_KEY.get(part)!
  const transformed = transformCoordinates(rowF, colF, spec, orientation)
  const rotated = rotateCoordinates(transformed.rowF, transformed.colF, spec, orientation?.rotation)
  const row = orientation?.rowFlip ? spec.rows - 1 - rotated.rowF : rotated.rowF
  // wiring colFlip and left-hand mirroring are both column reversals: XOR
  const flipCols = (orientation?.colFlip ?? false) !== mirrorCols
  const col = flipCols ? spec.cols - 1 - rotated.colF : rotated.colF
  const r0 = Math.floor(row)
  const r1 = Math.min(r0 + 1, spec.rows - 1)
  const c0 = Math.floor(col)
  const c1 = Math.min(c0 + 1, spec.cols - 1)
  const fr = row - r0
  const fc = col - c0
  return {
    part,
    i00: r0 * spec.cols + c0,
    i01: r0 * spec.cols + c1,
    i10: r1 * spec.cols + c0,
    i11: r1 * spec.cols + c1,
    w00: (1 - fr) * (1 - fc),
    w01: (1 - fr) * fc,
    w10: fr * (1 - fc),
    w11: fr * fc,
  }
}

function transformCoordinates(
  rowF: number,
  colF: number,
  spec: GlovePartSpec,
  orientation: PartOrientation | undefined,
): { rowF: number; colF: number } {
  if (orientation?.matrixTransform !== 'transpose') return { rowF, colF }
  const maxRow = spec.rows - 1
  const maxCol = spec.cols - 1
  return {
    rowF: maxCol === 0 ? 0 : (colF / maxCol) * maxRow,
    colF: maxRow === 0 ? 0 : (rowF / maxRow) * maxCol,
  }
}

/** Interpolated raw taxel value (0..255) for a bound dot. */
export function sampleBinding(values: Uint8Array, b: DotBinding): number {
  return (
    values[b.i00] * b.w00 +
    values[b.i01] * b.w01 +
    values[b.i10] * b.w10 +
    values[b.i11] * b.w11
  )
}

function rotateCoordinates(
  rowF: number,
  colF: number,
  spec: GlovePartSpec,
  rotation: PartOrientation['rotation'],
): { rowF: number; colF: number } {
  if (rotation !== 'ccw90' && rotation !== 'cw90') return { rowF, colF }

  const maxRow = spec.rows - 1
  const maxCol = spec.cols - 1
  const x = maxCol === 0 ? 0 : colF / maxCol - 0.5
  const y = maxRow === 0 ? 0 : 0.5 - rowF / maxRow
  const rotatedX = rotation === 'ccw90' ? -y : y
  const rotatedY = rotation === 'ccw90' ? x : -x
  return {
    rowF: clamp((0.5 - rotatedY) * maxRow, 0, maxRow),
    colF: clamp((rotatedX + 0.5) * maxCol, 0, maxCol),
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}
