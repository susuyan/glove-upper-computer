import { describe, expect, it, vi } from 'vitest'

import { calibrateZero, loadDevices, saveDeviceMapping } from './devices'

const deviceResponse = {
  ports: [
    {
      path: '/dev/tty.usbserial-01',
      vid: 6790,
      pid: 29987,
      serial_number: '01',
      location: '1-2',
      manufacturer: 'Acme',
      product: 'Glove',
      description: 'Acme Glove',
    },
  ],
  mapping: {
    left: null,
    right: {
      path: '/dev/tty.usbserial-01',
      vid: 6790,
      pid: 29987,
      serial_number: '01',
      location: '1-2',
      manufacturer: 'Acme',
      product: 'Glove',
      description: 'Acme Glove',
    },
  },
  hands: {
    left: {
      hand: 'left',
      state: 'unmapped',
      active_path: null,
      bytes_per_second: 0,
      reconnect_count: 0,
      last_byte_time_ns: null,
      error: null,
    },
    right: {
      hand: 'right',
      state: 'online',
      active_path: '/dev/tty.usbserial-01',
      bytes_per_second: 142,
      reconnect_count: 2,
      last_byte_time_ns: 123,
      error: null,
    },
  },
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('device API', () => {
  it('loads devices from the same-origin endpoint', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(deviceResponse))

    await expect(loadDevices(fetcher)).resolves.toEqual(deviceResponse)
    expect(fetcher).toHaveBeenCalledWith('/api/devices', undefined)
  })

  it('saves a mapping as JSON', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(deviceResponse))
    const mapping = deviceResponse.mapping

    await expect(saveDeviceMapping(mapping, fetcher)).resolves.toEqual(deviceResponse)
    expect(fetcher).toHaveBeenCalledWith('/api/devices/mapping', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-glove-control': '1' },
      body: JSON.stringify(mapping),
    })
  })

  it('rejects malformed devices payloads', async () => {
    const { state: omitted, ...leftWithoutState } = deviceResponse.hands.left
    const malformed = {
      ...deviceResponse,
      hands: { ...deviceResponse.hands, left: leftWithoutState },
    }
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(malformed))

    await expect(loadDevices(fetcher)).rejects.toThrow('Invalid devices response')
  })

  it.each([
    [200, { ok: true, hands: { left: { ok: true, bytes: 12 } } }],
    [207, {
      ok: false,
      hands: {
        left: { ok: true, bytes: 12 },
        right: { ok: false, bytes: 3 },
      },
    }],
  ])('accepts a valid calibration result with HTTP %i', async (status, response) => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(response, status))

    await expect(calibrateZero(fetcher)).resolves.toEqual(response)
    expect(fetcher).toHaveBeenCalledWith('/api/calibration/zero', {
      method: 'POST',
      headers: { 'x-glove-control': '1' },
    })
  })

  it('rejects a calibration response when no hand succeeds', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      jsonResponse({ ok: false, hands: { left: { ok: false, error: 'offline' } } }, 409),
    )

    await expect(calibrateZero(fetcher)).rejects.toThrow('Calibration failed')
  })

  it.each([200, 207])('rejects empty calibration hands with HTTP %i', async (status) => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ ok: false, hands: {} }, status))

    await expect(calibrateZero(fetcher)).rejects.toThrow('Invalid calibration response')
  })

  it('rejects calibration results for unknown hands', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({
      ok: true,
      hands: {
        left: { ok: true, bytes: 12 },
        center: { ok: true, bytes: 12 },
      },
    }))

    await expect(calibrateZero(fetcher)).rejects.toThrow('Invalid calibration response')
  })

  it.each([
    [true, null],
    [true, { ok: true }],
    [true, { ok: true, bytes: -1 }],
    [true, { ok: true, bytes: 1.5 }],
    [true, { ok: true, bytes: 12, error: 'unexpected' }],
    [false, { ok: false }],
    [false, { ok: false, error: '' }],
    [false, { ok: false, bytes: -1 }],
    [false, { ok: false, bytes: 3, error: 'partial write' }],
  ])('rejects calibration hand results with invalid fields: %o', async (ok, handResult) => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ ok, hands: { left: handResult } }))

    await expect(calibrateZero(fetcher)).rejects.toThrow('Invalid calibration response')
  })

  it.each([
    { ok: true, hands: { left: { ok: false, error: 'offline' } } },
    { ok: false, hands: { left: { ok: true, bytes: 12 } } },
  ])('rejects contradictory overall calibration outcomes: %o', async (response) => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(response))

    await expect(calibrateZero(fetcher)).rejects.toThrow('Invalid calibration response')
  })

  it.each([
    [207, { ok: true, hands: { left: { ok: true, bytes: 12 } } }],
    [207, { ok: false, hands: { left: { ok: false, error: 'offline' } } }],
    [200, { ok: false, hands: { left: { ok: false, error: 'offline' } } }],
  ])('rejects calibration status/body mismatches for HTTP %i', async (status, response) => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(response, status))

    await expect(calibrateZero(fetcher)).rejects.toThrow('Invalid calibration response')
  })
})
