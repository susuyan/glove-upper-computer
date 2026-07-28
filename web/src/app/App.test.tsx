import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { loadDevices, saveDeviceMapping } from '../api/devices'
import type { DevicesResponse, PortIdentity } from '../api/devices'
import App from './App'

const appCss = readFileSync(resolve('src/app/app.css'), 'utf8')
const hapticsCss = readFileSync(resolve('src/haptics/haptics.css'), 'utf8')

vi.mock('../api/devices', async (importOriginal) => {
  const original = await importOriginal<typeof import('../api/devices')>()
  return {
    ...original,
    loadDevices: vi.fn(),
    saveDeviceMapping: vi.fn(),
  }
})

vi.mock('../haptics/GloveDashboard', () => ({
  GloveDashboard: ({ devices, onOpenDevices }: {
    devices: DevicesResponse
    onOpenDevices: (opener?: HTMLElement) => void
  }) => (
    <div>
      <output aria-label="Dashboard mapping">
        {devices.mapping.left?.path ?? 'none'} / {devices.mapping.right?.path ?? 'none'}
      </output>
      <button type="button" onClick={(event) => onOpenDevices(event.currentTarget)}>
        Open device setup
      </button>
    </div>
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

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(loadDevices).mockReset()
  vi.mocked(saveDeviceMapping).mockReset()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('App', () => {
  it('renders both brand logos and the glove-only application title', async () => {
    vi.mocked(loadDevices).mockResolvedValue(devices(port, null))
    render(<App />)
    await flushPromises()

    expect(screen.getByRole('heading', { name: 'Haptic Glove Upper Computer / 触觉手套上位机' })).toBeTruthy()
    expect(screen.getByRole('img', { name: '华威科' }).getAttribute('src')).toBe('/brand/huawei-ke-logo-white.png')
    expect(screen.getByRole('img', { name: '数聚变' }).getAttribute('src')).toBe('/brand/df-logo-white.png')
  })

  it('keeps the application title visible in the compact layout', async () => {
    vi.stubGlobal('innerWidth', 500)
    vi.mocked(loadDevices).mockResolvedValue(devices(port, null))
    render(<App />)
    await flushPromises()

    const title = screen.getByRole('heading', { name: 'Haptic Glove Upper Computer / 触觉手套上位机' })
    expect(title.hidden).toBe(false)
    expect(appCss).not.toMatch(/\.app-header h1\s*\{[^}]*display:\s*none/s)
    expect(hapticsCss).toMatch(
      /@media \(max-width: 720px\)[\s\S]*?\.device-setup-panel\s*\{[^}]*max-width:\s*none/,
    )
    expect(hapticsCss).toMatch(
      /@media \(max-width: 720px\)[\s\S]*?\.device-setup-actions\.with-preview\s*\{[^}]*grid-template-columns:\s*1fr/,
    )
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
    expect(document.activeElement).toBe(screen.getByLabelText('Left hand'))
    expect(document.querySelector('.app-header')?.hasAttribute('inert')).toBe(true)
    expect(document.querySelector('.app-workspace')?.hasAttribute('inert')).toBe(true)
  })

  it('allows an unmapped operator to enter hardware-free preview mode', async () => {
    vi.mocked(loadDevices).mockResolvedValue(devices(null, null))
    render(<App />)
    await flushPromises()

    fireEvent.click(screen.getByRole('button', { name: 'Explore without hardware / 无设备预览' }))

    expect(screen.queryByRole('dialog', { name: 'Device setup / 设备设置' })).toBeNull()
    expect(document.querySelector('.app-header')?.hasAttribute('inert')).toBe(false)
    expect(document.querySelector('.app-workspace')?.hasAttribute('inert')).toBe(false)
  })

  it('traps setup focus and restores it to device settings after Done', async () => {
    const partial = devices(port, null)
    vi.mocked(loadDevices).mockResolvedValue(partial)
    vi.mocked(saveDeviceMapping).mockResolvedValue(partial)
    render(<App />)
    await flushPromises()
    const settings = screen.getByRole('button', { name: 'Device settings / 设备设置' })

    fireEvent.click(settings)
    const dialog = screen.getByRole('dialog')
    const left = screen.getByLabelText('Left hand')
    const connect = screen.getByRole('button', { name: 'Connect and test' })
    expect(document.activeElement).toBe(left)

    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(connect)
    fireEvent.keyDown(dialog, { key: 'Tab' })
    expect(document.activeElement).toBe(left)
    expect(document.activeElement).not.toBe(screen.getByRole('button', { name: 'Open device setup' }))

    fireEvent.click(connect)
    await flushPromises()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(settings)
  })

  it('restores focus to the Dashboard Devices opener after Done', async () => {
    const partial = devices(port, null)
    vi.mocked(loadDevices).mockResolvedValue(partial)
    vi.mocked(saveDeviceMapping).mockResolvedValue(partial)
    render(<App />)
    await flushPromises()
    const dashboardDevices = screen.getByRole('button', { name: 'Open device setup' })

    fireEvent.click(dashboardDevices)
    expect(document.activeElement).toBe(screen.getByLabelText('Left hand'))
    fireEvent.click(screen.getByRole('button', { name: 'Connect and test' }))
    await flushPromises()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))

    expect(document.activeElement).toBe(dashboardDevices)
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

  it('coalesces timer and focus refreshes while a slow request is in flight', async () => {
    const slow = deferred<DevicesResponse>()
    const followUp = deferred<DevicesResponse>()
    vi.mocked(loadDevices)
      .mockReturnValueOnce(slow.promise)
      .mockReturnValueOnce(followUp.promise)
    render(<App />)

    await act(async () => {
      vi.advanceTimersByTime(6_000)
      window.dispatchEvent(new Event('focus'))
    })
    expect(loadDevices).toHaveBeenCalledOnce()

    await act(async () => slow.resolve(devices(port, null)))
    expect(screen.getByLabelText('Dashboard mapping').textContent).toContain('COM7 / none')
    expect(loadDevices).toHaveBeenCalledTimes(2)

    await act(async () => followUp.resolve(devices(port, null)))
  })

  it('does not let a GET started before save replace the saved mapping', async () => {
    const staleGet = deferred<DevicesResponse>()
    const freshGet = deferred<DevicesResponse>()
    const unmapped = devices(null, null)
    const partial = devices(port, null)
    vi.mocked(loadDevices)
      .mockResolvedValueOnce(unmapped)
      .mockReturnValueOnce(staleGet.promise)
      .mockReturnValueOnce(freshGet.promise)
    vi.mocked(saveDeviceMapping).mockResolvedValue(partial)
    render(<App />)
    await flushPromises()
    await act(async () => vi.advanceTimersByTime(2_000))

    fireEvent.change(screen.getByLabelText('Left hand'), { target: { value: 'COM7' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect and test' }))
    await flushPromises()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.getByLabelText('Dashboard mapping').textContent).toContain('COM7 / none')

    await act(async () => staleGet.resolve(unmapped))
    expect(loadDevices).toHaveBeenCalledTimes(3)
    expect(screen.getByLabelText('Dashboard mapping').textContent).toContain('COM7 / none')
    expect(screen.queryByRole('alert')).toBeNull()

    await act(async () => freshGet.resolve(partial))
  })

  it('ignores an old GET failure after a mapping save succeeds', async () => {
    const staleGet = deferred<DevicesResponse>()
    const freshGet = deferred<DevicesResponse>()
    const unmapped = devices(null, null)
    const partial = devices(port, null)
    vi.mocked(loadDevices)
      .mockResolvedValueOnce(unmapped)
      .mockReturnValueOnce(staleGet.promise)
      .mockReturnValueOnce(freshGet.promise)
    vi.mocked(saveDeviceMapping).mockResolvedValue(partial)
    render(<App />)
    await flushPromises()
    await act(async () => vi.advanceTimersByTime(2_000))

    fireEvent.change(screen.getByLabelText('Left hand'), { target: { value: 'COM7' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect and test' }))
    await flushPromises()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await act(async () => staleGet.reject(new Error('stale offline result')))

    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByLabelText('Dashboard mapping').textContent).toContain('COM7 / none')
    await act(async () => freshGet.resolve(partial))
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
