import { heatCss } from '../glove/colormap'
import type { GloveBadge } from '../glove/live'

export interface HapticsControlModel {
  leftRate: string
  rightRate: string
  bandwidth: string
  maxRawLabel: string
  gradientStops: string[]
}

export function createHapticsControlModel(
  badge: GloveBadge,
  gain: number,
): HapticsControlModel {
  return {
    leftRate: rateLabel(badge.hands.left.online, badge.hands.left.cycleHz),
    rightRate: rateLabel(badge.hands.right.online, badge.hands.right.cycleHz),
    bandwidth: `${badge.kibps.toFixed(1)} KiB/s`,
    maxRawLabel: `${Math.round(255 / gain)}`,
    gradientStops: Array.from({ length: 11 }, (_, index) => heatCss(index * 25.5)),
  }
}

function rateLabel(online: boolean, cycleHz: number): string {
  return online ? `${cycleHz} Hz` : 'offline'
}
