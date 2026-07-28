import type { DevicesResponse, HandRuntimeState } from '../api/devices'
import type { GloveBadge, Hand } from '../glove/live'
import type { SocketState } from '../glove/useGloveStream'
import type { HapticsActivityModel, HapticsZoneActivity } from './hapticsActivity'

export type HandDiagnosticState =
  | 'unmapped'
  | 'connecting'
  | 'disconnected'
  | 'WS offline'
  | 'stream invalid'
  | 'online'

export type OverallDiagnosticState =
  | 'service offline'
  | 'WS connecting'
  | 'WS offline'
  | 'stream invalid'
  | 'offline'
  | 'partial online'
  | 'online'

export interface HandDiagnostic {
  hand: Hand
  state: HandDiagnosticState
  validCycleHz: number
  crcErrors: number
  crcDelta: number
  bytesPerSecond: number
  peak: number
  activeZones: HapticsZoneActivity[]
  activePath: string | null
  error: string | null
}

export interface HapticsDiagnostics {
  serviceOnline: boolean
  socketState: SocketState
  overallState: OverallDiagnosticState
  hands: Record<Hand, HandDiagnostic>
}

export function createHapticsDiagnostics(
  devices: DevicesResponse,
  badge: GloveBadge,
  socketState: SocketState,
  activity: HapticsActivityModel,
  serviceOnline: boolean,
): HapticsDiagnostics {
  const hands = Object.fromEntries((['left', 'right'] as const).map((hand) => {
    const runtime = devices.hands[hand]
    const stream = badge.hands[hand]
    const mapped = devices.mapping[hand] !== null
    return [hand, {
      hand,
      state: handState(mapped, runtime, stream.online, stream.cycleHz, socketState),
      validCycleHz: stream.cycleHz,
      crcErrors: stream.crcErrors,
      crcDelta: stream.crcDelta,
      bytesPerSecond: runtime.bytes_per_second,
      peak: activity[hand].peak,
      activeZones: [...activity[hand].zones]
        .filter((zone) => zone.peak > 0)
        .sort((a, b) => b.peak - a.peak)
        .slice(0, 3),
      activePath: runtime.active_path,
      error: runtime.error,
    }]
  })) as Record<Hand, HandDiagnostic>

  return {
    serviceOnline,
    socketState,
    overallState: overallState(serviceOnline, socketState, hands),
    hands,
  }
}

function handState(
  mapped: boolean,
  runtime: HandRuntimeState,
  streamOnline: boolean,
  cycleHz: number,
  socketState: SocketState,
): HandDiagnosticState {
  if (!mapped || runtime.state === 'unmapped') return 'unmapped'
  if (runtime.state === 'connecting') return 'connecting'
  if (runtime.state === 'disconnected' || runtime.state === 'error') return 'disconnected'
  if (socketState !== 'online') return 'WS offline'
  if (streamOnline && cycleHz > 0) return 'online'
  return 'stream invalid'
}

function overallState(
  serviceOnline: boolean,
  socketState: SocketState,
  hands: Record<Hand, HandDiagnostic>,
): OverallDiagnosticState {
  if (!serviceOnline) return 'service offline'
  if (socketState === 'connecting') return 'WS connecting'
  if (socketState === 'offline') return 'WS offline'
  const online = Object.values(hands).filter((hand) => hand.state === 'online').length
  if (online === 2) return 'online'
  if (online === 1) return 'partial online'
  if (Object.values(hands).some((hand) => hand.state === 'stream invalid')) return 'stream invalid'
  return 'offline'
}
