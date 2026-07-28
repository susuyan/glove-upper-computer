import { createEmptyLives } from './live'
import type { GloveLive, Hand } from './live'
import { GLOVE_PARTS } from './protocol'
import type { GlovePartKey } from './protocol'

// Calibration injection: clicking a matrix cell forces that taxel to full
// scale on the hand model. Injections live in a separate overlay (never in
// the live buffers) and are combined with max(), so they survive incoming
// frames and go through the exact same binding/mirroring path as real data.

export interface TaxelAddress {
  hand: Hand
  part: GlovePartKey
  row: number
  col: number
}

const SPEC_BY_KEY = new Map(GLOVE_PARTS.map((p) => [p.key, p]))

export function createInjectionOverlays(): Record<Hand, GloveLive> {
  return createEmptyLives()
}

/** Toggles one injected taxel; returns true when it is lit afterwards. */
export function toggleInjectedTaxel(
  overlays: Record<Hand, GloveLive>,
  addr: TaxelAddress,
): boolean {
  const spec = SPEC_BY_KEY.get(addr.part)!
  const overlay = overlays[addr.hand]
  const idx = addr.row * spec.cols + addr.col
  const lit = overlay.parts[addr.part][idx] === 0
  overlay.parts[addr.part][idx] = lit ? 255 : 0
  overlay.revision++
  return lit
}

export function clearInjectedTaxels(overlays: Record<Hand, GloveLive>): void {
  for (const hand of Object.keys(overlays) as Hand[]) {
    const overlay = overlays[hand]
    for (const part of GLOVE_PARTS) overlay.parts[part.key].fill(0)
    overlay.revision++
  }
}

export function hasInjections(overlays: Record<Hand, GloveLive>): boolean {
  for (const hand of Object.keys(overlays) as Hand[]) {
    for (const part of GLOVE_PARTS) {
      if (overlays[hand].parts[part.key].some((v) => v > 0)) return true
    }
  }
  return false
}

/** out = max(live, overlay), element-wise. Returns `out`. */
export function combineWithOverlay(
  live: Uint8Array,
  overlay: Uint8Array,
  out: Uint8Array,
): Uint8Array {
  for (let i = 0; i < live.length; i++) {
    out[i] = live[i] > overlay[i] ? live[i] : overlay[i]
  }
  return out
}
