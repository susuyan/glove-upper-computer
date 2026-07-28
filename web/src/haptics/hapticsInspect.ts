import type { DotBinding } from '../glove/binding'
import type { Hand } from '../glove/live'
import { GLOVE_PARTS } from '../glove/protocol'
import type { GlovePartKey, GlovePartSpec } from '../glove/protocol'

// Pure helpers behind the haptics inspect/calibration interactions:
// resolving a hovered dot to its dominant physical taxel, hit-testing
// matrix-strip cells, and tooltip labels.

export interface TaxelInspect {
  hand: Hand
  part: GlovePartKey
  row: number
  col: number
}

export const HAND_LABELS: Record<Hand, string> = {
  left: 'Left hand',
  right: 'Right hand',
}

const SPEC_BY_KEY = new Map<GlovePartKey, GlovePartSpec>(
  GLOVE_PARTS.map((p) => [p.key, p]),
)

/** Physical matrix cell holding the largest bilinear weight of a dot. */
export function dominantTaxel(b: DotBinding): { row: number; col: number } {
  const spec = SPEC_BY_KEY.get(b.part)!
  let idx = b.i00
  let w = b.w00
  if (b.w01 > w) { idx = b.i01; w = b.w01 }
  if (b.w10 > w) { idx = b.i10; w = b.w10 }
  if (b.w11 > w) { idx = b.i11; w = b.w11 }
  return { row: Math.floor(idx / spec.cols), col: idx % spec.cols }
}

/**
 * Maps a normalized point (0..1 within the matrix canvas) to a cell,
 * or null when outside.
 */
export function cellFromCanvasPoint(
  xNorm: number,
  yNorm: number,
  spec: { rows: number; cols: number },
): { row: number; col: number } | null {
  if (xNorm < 0 || xNorm >= 1 || yNorm < 0 || yNorm >= 1) return null
  return {
    row: Math.min(Math.floor(yNorm * spec.rows), spec.rows - 1),
    col: Math.min(Math.floor(xNorm * spec.cols), spec.cols - 1),
  }
}

export function formatTaxelLabel(t: TaxelInspect): string {
  const spec = SPEC_BY_KEY.get(t.part)!
  return `${HAND_LABELS[t.hand]} · ${spec.label} · R${t.row}C${t.col}`
}

export function sameTaxel(a: TaxelInspect | null, b: TaxelInspect | null): boolean {
  if (a === null || b === null) return a === b
  return a.hand === b.hand && a.part === b.part && a.row === b.row && a.col === b.col
}
