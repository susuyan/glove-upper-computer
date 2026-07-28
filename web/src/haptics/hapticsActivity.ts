import { DISPLAY_HANDS } from '../glove/live'
import type { GloveLive, Hand } from '../glove/live'
import { GLOVE_PARTS } from '../glove/protocol'
import type { GlovePartKey } from '../glove/protocol'

export const HAPTICS_ACTIVITY_SAMPLE_MS = 240

export interface HapticsZoneActivity {
  key: GlovePartKey
  label: string
  level: number
  peak: number
}

export interface HapticsHandActivity {
  hand: Hand
  level: number
  peak: number
  zones: HapticsZoneActivity[]
}

export type HapticsActivityModel = Record<Hand, HapticsHandActivity>

export function createHapticsActivityModel(lives: Record<Hand, GloveLive>): HapticsActivityModel {
  return Object.fromEntries(
    DISPLAY_HANDS.map((hand) => [hand, summarizeHand(hand, lives[hand])]),
  ) as HapticsActivityModel
}

function summarizeHand(hand: Hand, live: GloveLive): HapticsHandActivity {
  const zones = GLOVE_PARTS.map((part) => {
    const values = live.parts[part.key]
    const { average, peak } = summarizeValues(values)
    return {
      key: part.key,
      label: part.label,
      level: average / 255,
      peak,
    }
  })
  const totalCells = GLOVE_PARTS.reduce((sum, part) => sum + live.parts[part.key].length, 0)
  const totalValue = GLOVE_PARTS.reduce((sum, part) => sum + sumValues(live.parts[part.key]), 0)
  const peak = zones.reduce((max, zone) => Math.max(max, zone.peak), 0)

  return {
    hand,
    level: totalCells > 0 ? totalValue / totalCells / 255 : 0,
    peak,
    zones,
  }
}

function summarizeValues(values: Uint8Array): { average: number; peak: number } {
  if (values.length === 0) return { average: 0, peak: 0 }
  let sum = 0
  let peak = 0
  for (const value of values) {
    sum += value
    if (value > peak) peak = value
  }
  return { average: sum / values.length, peak }
}

function sumValues(values: Uint8Array): number {
  let sum = 0
  for (const value of values) sum += value
  return sum
}
