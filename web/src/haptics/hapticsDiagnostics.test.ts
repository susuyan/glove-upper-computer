import { describe, expect, it } from 'vitest'

import type { DevicesResponse, PortIdentity } from '../api/devices'
import { createEmptyLives } from '../glove/live'
import type { GloveBadge } from '../glove/live'
import { createHapticsActivityModel } from './hapticsActivity'
import { createHapticsDiagnostics } from './hapticsDiagnostics'

const port: PortIdentity = {
  path: 'COM8', vid: null, pid: null, serial_number: null, location: null,
  manufacturer: null, product: null, description: 'Glove',
}

function devices(bytesPerSecond = 0): DevicesResponse {
  return {
    ports: [port],
    mapping: { left: null, right: port },
    hands: {
      left: { hand: 'left', state: 'unmapped', active_path: null, bytes_per_second: 0, reconnect_count: 0, last_byte_time_ns: null, error: null },
      right: { hand: 'right', state: 'online', active_path: 'COM8', bytes_per_second: bytesPerSecond, reconnect_count: 0, last_byte_time_ns: 1, error: null },
    },
  }
}

function badge(cycleHz: number, crcErrors: number, crcDelta: number): GloveBadge {
  return {
    connected: true,
    kibps: 1,
    hands: {
      left: { online: false, cycleHz: 0, crcErrors: 0, crcDelta: 0 },
      right: { online: cycleHz > 0, cycleHz, crcErrors, crcDelta },
    },
  }
}

describe('haptics diagnostics', () => {
  it('reports corrupt-only bytes as stream invalid with CRC activity', () => {
    const model = createHapticsDiagnostics(
      devices(640),
      badge(0, 7, 3),
      'online',
      createHapticsActivityModel(createEmptyLives()),
      true,
    )

    expect(model.overallState).toBe('stream invalid')
    expect(model.hands.right).toMatchObject({
      state: 'stream invalid',
      validCycleHz: 0,
      crcErrors: 7,
      crcDelta: 3,
      bytesPerSecond: 640,
    })
  })

  it('reports one valid mapped hand and one unmapped hand as partial online', () => {
    const model = createHapticsDiagnostics(
      devices(2048),
      badge(142, 2, 0),
      'online',
      createHapticsActivityModel(createEmptyLives()),
      true,
    )

    expect(model.overallState).toBe('partial online')
    expect(model.hands.left.state).toBe('unmapped')
    expect(model.hands.right).toMatchObject({ state: 'online', validCycleHz: 142 })
  })

  it('distinguishes service and websocket failures', () => {
    const activity = createHapticsActivityModel(createEmptyLives())
    expect(createHapticsDiagnostics(devices(), badge(0, 0, 0), 'offline', activity, true).overallState)
      .toBe('WS offline')
    expect(createHapticsDiagnostics(devices(), badge(0, 0, 0), 'online', activity, false).overallState)
      .toBe('service offline')
  })
})
