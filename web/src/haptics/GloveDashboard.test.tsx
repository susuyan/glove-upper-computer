import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CalibrationResponse, DevicesResponse } from '../api/devices'
import type { GloveLive, Hand } from '../glove/live'
import { crc16 } from '../glove/protocol'
import { GloveDashboard } from './GloveDashboard'

interface MockHapticsProps {
  lives: Record<Hand, GloveLive>
  gain?: number
  visibleHands?: readonly Hand[]
}

vi.mock('./HapticsPanel', () => ({
  HapticsPanel: ({ lives, gain, visibleHands }: MockHapticsProps) => (
    <output
      data-testid="haptics-panel"
      data-gain={gain}
      data-left-live={String(Boolean(lives.left))}
      data-right-live={String(Boolean(lives.right))}
      data-visible-hands={visibleHands?.join(',')}
    />
  ),
}))

vi.mock('./PartMatrixStrip', () => ({
  PartMatrixStrip: ({ title }: { title: string }) => <output>{title} matrix</output>,
}))

class FakeWebSocket {
  static instances: FakeWebSocket[] = []

  readonly url: string
  binaryType = ''
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onopen: (() => void) | null = null

  constructor(url: string) {
    this.url = url
    FakeWebSocket.instances.push(this)
  }

  close() {
    this.onclose?.()
  }

  open() {
    this.onopen?.()
  }

  message(data: Uint8Array) {
    this.onmessage?.(new MessageEvent('message', { data: data.buffer }))
  }
}

function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() { return values.size },
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => void values.delete(key),
    setItem: (key: string, value: string) => void values.set(key, value),
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

const devices: DevicesResponse = {
  ports: [{
    path: '/dev/right', vid: null, pid: null, serial_number: null, location: null,
    manufacturer: null, product: null, description: 'Right glove',
  }],
  mapping: {
    left: null,
    right: {
      path: '/dev/right', vid: null, pid: null, serial_number: null, location: null,
      manufacturer: null, product: null, description: 'Right glove',
    },
  },
  hands: {
    left: {
      hand: 'left',
      state: 'disconnected',
      active_path: null,
      bytes_per_second: 0,
      reconnect_count: 0,
      last_byte_time_ns: null,
      error: null,
    },
    right: {
      hand: 'right',
      state: 'online',
      active_path: '/dev/right',
      bytes_per_second: 0,
      reconnect_count: 0,
      last_byte_time_ns: null,
      error: null,
    },
  },
}

function thumbFrame(value: number): Uint8Array {
  const payload = Uint8Array.from([0x11, 0x01, 0x06, 0x04, ...Array(24).fill(value)])
  const crc = crc16(payload)
  return Uint8Array.from([
    0x3c, 0x3c, 0x02, 0x00, payload.length, 0x00,
    ...payload,
    crc & 0xff, crc >>> 8,
    0x3e, 0x3e,
  ])
}

function palmFrame(value: number): Uint8Array {
  const payload = Uint8Array.from([0x61, 0x01, 0x10, 0x10, ...Array(256).fill(value)])
  const crc = crc16(payload)
  return Uint8Array.from([
    0x3c, 0x3c, 0x02, 0x00, payload.length & 0xff, payload.length >>> 8,
    ...payload,
    crc & 0xff, crc >>> 8,
    0x3e, 0x3e,
  ])
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeWebSocket)
  vi.stubGlobal('localStorage', memoryStorage())
})

afterEach(() => {
  cleanup()
  FakeWebSocket.instances = []
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('GloveDashboard', () => {
  it('shows the focused title and changes the default gain without reconnecting', () => {
    render(<GloveDashboard devices={devices} onOpenDevices={vi.fn()} />)

    expect(screen.getByRole('heading', { name: 'Tactile Live / 触觉实时' })).toBeTruthy()
    expect(screen.getByLabelText('Gain 5.0x')).toBeTruthy()
    expect(FakeWebSocket.instances).toHaveLength(1)

    fireEvent.change(screen.getByRole('slider'), { target: { value: '6.5' } })

    expect(screen.getByLabelText('Gain 6.5x')).toBeTruthy()
    expect(screen.getByTestId('haptics-panel').getAttribute('data-gain')).toBe('6.5')
    expect(FakeWebSocket.instances).toHaveLength(1)
  })

  it('shows camera controls that remain available without live glove data', () => {
    render(<GloveDashboard devices={devices} onOpenDevices={vi.fn()} />)

    expect(screen.getByText(
      '滚轮/触控板缩放 · 左键旋转 · 右键平移 · 双击重置',
    )).toBeTruthy()
  })

  it('opens the device inventory through its callback', () => {
    const onOpenDevices = vi.fn()
    render(<GloveDashboard devices={devices} onOpenDevices={onOpenDevices} />)

    fireEvent.click(screen.getByRole('button', { name: 'Devices / 设备' }))

    expect(onOpenDevices).toHaveBeenCalledOnce()
  })

  it('persists hand swapping in the standalone namespace', () => {
    render(<GloveDashboard devices={devices} onOpenDevices={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Swap Hands / 交换左右手' }))

    expect(window.localStorage.getItem('glove-upper-computer.hand-render-swap.v1')).toBe('true')
    expect(screen.getByRole('button', { name: 'Swap Hands / 交换左右手' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('opens alignment controls for row, column, left mirror, and injected-taxel clearing', () => {
    render(<GloveDashboard devices={devices} onOpenDevices={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Align / 对齐' }))

    expect(screen.getAllByText('row').length).toBeGreaterThan(0)
    expect(screen.getAllByText('column').length).toBeGreaterThan(0)
    expect(screen.getByText('left mirror')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Clear' })).toBeTruthy()
  })

  it('confirms a ten-second calibration, sends at elapsed second eight, and reports each hand', async () => {
    const response: CalibrationResponse = {
      ok: false,
      hands: {
        left: { ok: true, bytes: 12 },
        right: { ok: false, error: 'offline' },
      },
    }
    const calibrate = vi.fn(async () => response)
    render(<GloveDashboard devices={devices} onOpenDevices={vi.fn()} calibrate={calibrate} />)

    fireEvent.click(screen.getByRole('button', { name: 'Glove Calibrate / 手套校准' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText(/保持动作10秒/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(screen.getByText('10s')).toBeTruthy()

    await act(async () => vi.advanceTimersByTime(7_999))
    expect(calibrate).not.toHaveBeenCalled()
    await act(async () => vi.advanceTimersByTime(1))
    expect(calibrate).toHaveBeenCalledOnce()
    expect(screen.getByText('2s')).toBeTruthy()

    await act(async () => vi.advanceTimersByTime(2_000))
    expect(screen.getByText('Partial failure')).toBeTruthy()
    expect(screen.getByText('Left hand: calibrated (12 bytes)')).toBeTruthy()
    expect(screen.getByText('Right hand: failed (offline)')).toBeTruthy()
  })

  it('captures the calibration callback when a run starts and does not reset on rerender', async () => {
    const response: CalibrationResponse = {
      ok: true,
      hands: { left: { ok: true, bytes: 12 } },
    }
    const firstCalibrate = vi.fn(async () => response)
    const replacementCalibrate = vi.fn(async () => response)
    const { rerender } = render(
      <GloveDashboard devices={devices} onOpenDevices={vi.fn()} calibrate={firstCalibrate} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Glove Calibrate / 手套校准' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))

    await act(async () => vi.advanceTimersByTime(4_000))
    expect(screen.getByText('6s')).toBeTruthy()
    rerender(
      <GloveDashboard devices={devices} onOpenDevices={vi.fn()} calibrate={replacementCalibrate} />,
    )
    await act(async () => vi.advanceTimersByTime(3_999))
    expect(firstCalibrate).not.toHaveBeenCalled()
    expect(replacementCalibrate).not.toHaveBeenCalled()

    await act(async () => vi.advanceTimersByTime(1))
    expect(firstCalibrate).toHaveBeenCalledOnce()
    expect(replacementCalibrate).not.toHaveBeenCalled()
    expect(screen.getByText('2s')).toBeTruthy()
  })

  it('ignores an old pending response after a new calibration run starts', async () => {
    const oldRun = deferred<CalibrationResponse>()
    const firstCalibrate = vi.fn(() => oldRun.promise)
    const secondCalibrate = vi.fn(async (): Promise<CalibrationResponse> => ({
      ok: true,
      hands: { left: { ok: true, bytes: 22 } },
    }))
    const { rerender } = render(
      <GloveDashboard devices={devices} onOpenDevices={vi.fn()} calibrate={firstCalibrate} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Glove Calibrate / 手套校准' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    await act(async () => vi.advanceTimersByTime(10_000))
    expect(firstCalibrate).toHaveBeenCalledOnce()

    rerender(
      <GloveDashboard devices={devices} onOpenDevices={vi.fn()} calibrate={secondCalibrate} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Glove Calibrate / 手套校准' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(screen.getByText('10s')).toBeTruthy()

    await act(async () => oldRun.resolve({
      ok: true,
      hands: { left: { ok: true, bytes: 11 } },
    }))
    expect(screen.getByText('10s')).toBeTruthy()
    expect(screen.queryByText('Left hand: calibrated (11 bytes)')).toBeNull()

    await act(async () => vi.advanceTimersByTime(10_000))
    expect(secondCalibrate).toHaveBeenCalledOnce()
    expect(screen.getByText('Left hand: calibrated (22 bytes)')).toBeTruthy()
  })

  it('keeps alignment calibration in memory when localStorage persistence fails', () => {
    const storage = memoryStorage()
    storage.setItem = () => { throw new Error('storage unavailable') }
    vi.stubGlobal('localStorage', storage)
    render(<GloveDashboard devices={devices} onOpenDevices={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Align / 对齐' }))
    const leftMirror = screen.getByLabelText('left mirror') as HTMLInputElement

    expect(() => fireEvent.click(leftMirror)).not.toThrow()
    expect(leftMirror.checked).toBe(true)
  })

  it('keeps both live hand objects rendered when only one hand is online', () => {
    render(<GloveDashboard devices={devices} onOpenDevices={vi.fn()} />)
    const socket = FakeWebSocket.instances[0]

    act(() => socket.open())
    act(() => vi.advanceTimersByTime(1_000))
    act(() => socket.message(Uint8Array.from([0x00, ...palmFrame(73)])))
    act(() => vi.advanceTimersByTime(1_000))

    expect(screen.getByTestId('haptics-panel').getAttribute('data-left-live')).toBe('true')
    expect(screen.getByTestId('haptics-panel').getAttribute('data-right-live')).toBe('true')
    expect(screen.getByTestId('haptics-panel').getAttribute('data-visible-hands')).toBe('left,right')
    expect(screen.getByText('partial online')).toBeTruthy()
    expect(screen.getByTestId('left-status').textContent).toContain('unmapped')
    expect(screen.getByTestId('right-status').textContent).toContain('1 Hz')
    expect(screen.getByTestId('right-status').textContent).toContain('CRC +0')
  })

  it('swaps device and stream diagnostics together with the rendered hands', () => {
    render(<GloveDashboard devices={devices} onOpenDevices={vi.fn()} />)
    const socket = FakeWebSocket.instances[0]

    act(() => socket.open())
    act(() => socket.message(Uint8Array.from([0x00, ...palmFrame(73)])))
    act(() => vi.advanceTimersByTime(1_000))
    fireEvent.click(screen.getByRole('button', { name: 'Swap Hands / 交换左右手' }))

    expect(screen.getByTestId('left-status').textContent).toContain('online')
    expect(screen.getByTestId('left-status').textContent).toContain('1 Hz')
    expect(screen.getByTestId('right-status').textContent).toContain('unmapped')
  })

  it('swaps accumulated activity history with its physical hand', () => {
    render(<GloveDashboard devices={devices} onOpenDevices={vi.fn()} />)
    const socket = FakeWebSocket.instances[0]

    act(() => socket.open())
    act(() => socket.message(Uint8Array.from([0x00, ...palmFrame(255)])))
    act(() => vi.advanceTimersByTime(240))
    expect([...screen.getByTestId('right-status').querySelectorAll('i')]
      .some((bar) => bar.style.height !== '8%')).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Swap Hands / 交换左右手' }))

    expect([...screen.getByTestId('left-status').querySelectorAll('i')]
      .some((bar) => bar.style.height !== '8%')).toBe(true)
    expect([...screen.getByTestId('right-status').querySelectorAll('i')]
      .every((bar) => bar.style.height === '8%')).toBe(true)
  })

  it('labels corrupt-only traffic as stream invalid and exposes CRC activity', () => {
    const corruptOnly = structuredClone(devices)
    corruptOnly.hands.right.bytes_per_second = 512
    render(<GloveDashboard devices={corruptOnly} onOpenDevices={vi.fn()} />)
    const socket = FakeWebSocket.instances[0]
    const corrupt = thumbFrame(50)
    corrupt[corrupt.length - 4] ^= 0xff

    act(() => socket.open())
    act(() => socket.message(Uint8Array.from([0x00, ...corrupt])))
    act(() => vi.advanceTimersByTime(1_000))

    expect(screen.getByText('stream invalid')).toBeTruthy()
    expect(screen.getByTestId('right-status').textContent).toContain('CRC +1')
    expect(screen.getByTestId('right-status').textContent).toContain('512 B/s')
  })
})
