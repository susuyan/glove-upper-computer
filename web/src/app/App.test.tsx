import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { loadDevices, saveDeviceMapping } from '../api/devices'
import type { DevicesResponse, PortIdentity } from '../api/devices'
import App from './App'

vi.mock('../api/devices', async (importOriginal) => {
  const original = await importOriginal<typeof import('../api/devices')>()
  return {
    ...original,
    loadDevices: vi.fn(),
    saveDeviceMapping: vi.fn(),
  }
})

vi.mock('../haptics/GloveDashboard', () => ({
  GloveDashboard: ({ onOpenDevices }: { onOpenDevices: () => void }) => (
    <button type="button" onClick={onOpenDevices}>Open device setup</button>
  ),
}))

const port: PortIdentity = {
  path: 'COM7',
  vid: 0x0483,
  pid: 0x5740,
  serial_number: 'GLOVE-007',
  location: '1-2',
  manufacturer: 'STMicroelectronics',
  product: 'Virtual COM Port',
  description: 'USB serial device',
}

function devices(left: PortIdentity | null, right: PortIdentity | null): DevicesResponse {
  return {
    ports: [port],
    mapping: { left, right },
    hands: {
      left: {
        hand: 'left',
        state: left ? 'online' : 'unmapped',
        active_path: left?.path ?? null,
        bytes_per_second: left ? 512 : 0,
        reconnect_count: 0,
        last_byte_time_ns: null,
        error: null,
      },
      right: {
        hand: 'right',
        state: right ? 'online' : 'unmapped',
        active_path: right?.path ?? null,
        bytes_per_second: right ? 512 : 0,
        reconnect_count: 0,
        last_byte_time_ns: null,
        error: null,
      },
    },
  }
}

async function flushPromises() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(loadDevices).mockReset()
  vi.mocked(saveDeviceMapping).mockReset()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('App', () => {
  it('renders both brand logos and the glove-only application title', async () => {
    vi.mocked(loadDevices).mockResolvedValue(devices(port, null))
    render(<App />)
    await flushPromises()

    expect(screen.getByRole('heading', { name: '触觉手套上位机' })).toBeTruthy()
    expect(screen.getByRole('img', { name: '华威科' }).getAttribute('src')).toBe('/brand/huawei-ke-logo-white.png')
    expect(screen.getByRole('img', { name: '数聚变' }).getAttribute('src')).toBe('/brand/df-logo-white.png')
  })

  it('does not render multimodal navigation', async () => {
    vi.mocked(loadDevices).mockResolvedValue(devices(port, null))
    render(<App />)
    await flushPromises()

    expect(screen.queryByRole('navigation')).toBeNull()
    expect(screen.queryByText(/Multimodal|LiDAR|Camera|Timeline/i)).toBeNull()
  })

  it('opens device setup automatically when both hands are unmapped', async () => {
    vi.mocked(loadDevices).mockResolvedValue(devices(null, null))
    render(<App />)
    await flushPromises()

    expect(screen.getByRole('dialog', { name: 'Device setup / 设备设置' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open device setup' })).toBeTruthy()
  })

  it('does not force device setup open again after a one-hand mapping is dismissed', async () => {
    const unmapped = devices(null, null)
    const partial = devices(port, null)
    vi.mocked(loadDevices).mockResolvedValue(unmapped)
    vi.mocked(saveDeviceMapping).mockResolvedValue(partial)
    render(<App />)
    await flushPromises()
    screen.getByRole('dialog')

    fireEvent.change(screen.getByLabelText('Left hand'), { target: { value: 'COM7' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect and test' }))
    await flushPromises()
    screen.getByText('Mapping applied. Touch each glove to verify activity.')
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('dialog')).toBeNull()

    vi.mocked(loadDevices).mockResolvedValue(partial)
    await act(async () => vi.advanceTimersByTime(2_000))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('polls every two seconds, refreshes on focus, and cleans up on unmount', async () => {
    vi.mocked(loadDevices).mockResolvedValue(devices(port, null))
    const { unmount } = render(<App />)
    await flushPromises()
    expect(loadDevices).toHaveBeenCalledTimes(1)

    await act(async () => vi.advanceTimersByTime(4_000))
    expect(loadDevices).toHaveBeenCalledTimes(3)

    act(() => window.dispatchEvent(new Event('focus')))
    expect(loadDevices).toHaveBeenCalledTimes(4)

    unmount()
    await act(async () => vi.advanceTimersByTime(4_000))
    act(() => window.dispatchEvent(new Event('focus')))
    expect(loadDevices).toHaveBeenCalledTimes(4)
  })

  it('shows a retryable offline state when the service cannot be reached', async () => {
    vi.mocked(loadDevices)
      .mockRejectedValueOnce(new Error('Failed to load devices'))
      .mockResolvedValueOnce(devices(port, null))
    render(<App />)
    await flushPromises()

    expect(screen.getByRole('alert').textContent).toContain('Service offline')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await flushPromises()

    expect(screen.getByRole('button', { name: 'Open device setup' })).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
