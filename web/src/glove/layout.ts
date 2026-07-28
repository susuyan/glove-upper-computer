import { GLOVE_PARTS } from './protocol'
import type { GlovePartKey } from './protocol'

export const FINGER_VISUAL_COLUMNS = 9

export function fingerVisualColF(col: number): number {
  return (col / (FINGER_VISUAL_COLUMNS - 1)) * 3
}

// Sensor-region mapping on the hand model (real_man_hand.glb, local coords).
//
// Model orientation (confirmed by raycast silhouette scan): fingertips point
// toward +Z (fingers span z 0.5..7.2), palm block spans z -8..-2.6, thumb
// sticks out toward -X around z -2.5..-0.3, palm surface faces -Y.
//
// Visual sensor dots are dense surface samples (far more than the physical
// 360 taxels). Each surface point is assigned to a part patch and carries
// fractional (row, col) coordinates; its color is bilinearly interpolated
// from the part's physical matrix, so a fingertip press lights up the whole
// fingertip cap smoothly — matching the vendor tool's look.

export interface PartPatch {
  part: GlovePartKey
  tip: [number, number] // XZ center of row 0 (fingertip end)
  base: [number, number] // XZ center of the last row
  width: number // physical matrix span across columns
  sideMargin: number // extra reach beyond width/2 (finger flanks)
  tipExtend: number // extra reach past row 0 (fingertip cap)
  baseExtend: number // extra reach past the last row
}

// Finger patches cover only the distal phalanx (fingertip segment), where the
// glove's taxels actually sit; middle/proximal segments carry no sensors.
export const HAND_LAYOUT: PartPatch[] = [
  { part: 'thumb', tip: [9.3, -0.4], base: [10.7, -1.8], width: 1.2, sideMargin: 0.5, tipExtend: 0.9, baseExtend: 0.1 },
  { part: 'index', tip: [15.31, 6.45], base: [15.22, 4.56], width: 0.86, sideMargin: 0.18, tipExtend: 0.12, baseExtend: 0.08 },
  { part: 'middle', tip: [16.76, 7.06], base: [16.89, 4.79], width: 0.92, sideMargin: 0.1, tipExtend: 0.12, baseExtend: 0.08 },
  { part: 'ring', tip: [18.27, 6.26], base: [18.2, 3.99], width: 0.86, sideMargin: 0.18, tipExtend: 0.12, baseExtend: 0.08 },
  { part: 'little', tip: [19.79, 4.19], base: [19.76, 2.66], width: 0.7, sideMargin: 0.16, tipExtend: 0.1, baseExtend: 0.06 },
  { part: 'palm', tip: [16.2, -0.3], base: [15.9, -7.1], width: 5.8, sideMargin: 0.4, tipExtend: 0.2, baseExtend: 0.15 },
]

const SPECS = new Map(GLOVE_PARTS.map((p) => [p.key, p]))

export interface SurfaceAssignment {
  part: GlovePartKey
  /** fractional row in [0, rows-1]; overshoot (fingertip cap) clamps to row 0 */
  rowF: number
  /** fractional col in [0, cols-1] */
  colF: number
}

/**
 * Assigns a surface point (model-local XZ) to the sensor patch it belongs to,
 * or null if it lies outside every patch. Points between two fingers go to
 * the closer axis.
 */
export function assignSurfacePoint(x: number, z: number): SurfaceAssignment | null {
  let best: SurfaceAssignment | null = null
  let bestSide = Infinity
  for (const patch of HAND_LAYOUT) {
    const spec = SPECS.get(patch.part)!
    const [tx, tz] = patch.tip
    const [bx, bz] = patch.base
    const axz = bx - tx
    const azz = bz - tz
    const len = Math.hypot(axz, azz)
    const ux = axz / len
    const uz = azz / len
    // longitudinal distance from tip (units) and lateral offset
    const dx = x - tx
    const dz = z - tz
    const along = dx * ux + dz * uz
    const side = dx * -uz + dz * ux
    const halfReach = patch.width / 2 + patch.sideMargin
    if (along < -patch.tipExtend || along > len + patch.baseExtend) continue
    if (Math.abs(side) > halfReach) continue
    const sideNorm = Math.abs(side) / halfReach
    if (sideNorm >= bestSide) continue
    bestSide = sideNorm
    const rowF = Math.min(Math.max((along / len) * (spec.rows - 1), 0), spec.rows - 1)
    const colHalf = patch.width / 2
    const colT = Math.min(Math.max((side + colHalf) / patch.width, 0), 1)
    best = { part: patch.part, rowF, colF: colT * (spec.cols - 1) }
  }
  return best
}
