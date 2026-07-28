import type { Hand } from '../glove/live'

export interface HapticsDisplayFrame {
  cameraAxis: 'palmar-y'
  upAxis: 'z'
  cameraPosition: readonly [number, number, number]
  target: readonly [number, number, number]
  verticalSpan: number
  zOffset: number
}

export function mirrorsDisplayGeometry(hand: Hand): boolean {
  return hand === 'right'
}

export function hapticsDisplayFrame(handCount: number): HapticsDisplayFrame {
  return {
    cameraAxis: 'palmar-y',
    upAxis: 'z',
    cameraPosition: handCount === 1 ? [0, -26, -10.5] : [0, -26, -12.5],
    target: handCount === 1 ? [0, 0, 1.15] : [0, 0, 1.45],
    verticalSpan: handCount === 1 ? 8.6 : 10.9,
    zOffset: handCount === 1 ? -0.8 : 0.15,
  }
}
