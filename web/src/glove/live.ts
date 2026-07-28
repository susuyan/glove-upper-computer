import { GLOVE_PARTS } from './protocol'
import type { GlovePartKey } from './protocol'

export type Hand = 'right' | 'left'
export const HANDS: Hand[] = ['right', 'left']
/**
 * UI ordering: matches the first-person palms-up view — the LEFT hand is
 * rendered on screen-left, so it comes first in lists and badges.
 */
export const DISPLAY_HANDS: Hand[] = ['left', 'right']

export interface GloveLive {
  /** Latest sensor values per part, row-major, mutated in place. */
  parts: Record<GlovePartKey, Uint8Array>
  /** Completed upload cycles (counted on palm frames). */
  cycles: number
  /** performance.now() of the last decoded frame. */
  lastFrameAt: number
  /** Bumped on every decoded frame; cheap dirty flag for render loops. */
  revision: number
}

export interface HandBadge {
  online: boolean
  cycleHz: number
  crcErrors: number
  crcDelta: number
}

export interface GloveBadge {
  connected: boolean
  kibps: number
  hands: Record<Hand, HandBadge>
}

export function createEmptyLive(): GloveLive {
  const parts = Object.fromEntries(
    GLOVE_PARTS.map((p) => [p.key, new Uint8Array(p.rows * p.cols)]),
  ) as Record<GlovePartKey, Uint8Array>
  return { parts, cycles: 0, lastFrameAt: 0, revision: 0 }
}

export function createEmptyLives(): Record<Hand, GloveLive> {
  return { right: createEmptyLive(), left: createEmptyLive() }
}
