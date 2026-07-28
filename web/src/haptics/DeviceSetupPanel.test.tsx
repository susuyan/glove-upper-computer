import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { saveDeviceMapping } from '../api/devices'
import type { DevicesResponse, HandState, PortIdentity } from '../api/devices'
import { DeviceSetupPanel } from './DeviceSetupPanel'

class FakeWebSocket {
  static instances: FakeWebSocket[] = []
  binaryType = ''
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onopen: (() => void) | null = null

  constructor() { FakeWebSocket.instances.push(this) }
  close() { this.onclose?.() }
}

vi.mock('../api/devices', async (importOriginal) => {
  const original = await importOriginal<typeof import('../api/devices')>()
  return { ...original, saveDeviceMapping: vi.fn() }
})

const ports: PortIdentity[] = [
  {
    path: 'COM7',
    vid: 0x0483,
    pid: 0x5740,
    serial_number: 'LEFT-007',
    location: '1-2',
    manufacturer: 'STMicroelectronics',
    product: 'Virtual COM Port',
    description: 'USB serial device',
  },
  {
    path: 'COM8',
    vid: 0x1a86,
    pid: 0x7523,
    serial_number: null,
    location: null,
    manufacturer: null,
    product: null,
    description: 'USB-SERIAL CH340',
  },
]

function response(
  leftState: HandState = 'unmapped',
  rightState: HandState = 'unmapped',
): DevicesResponse {
  return {
    ports,
    mapping: { left: null, right: null },
    hands: {
      left: {
        hand: 'left',
        state: leftState,
        active_path: null,
        bytes_per_second: 0,
        reconnect_count: 0,
        last_byte_time_ns: null,
        error: null,
      },
      right: {
        hand: 'right',
        state: rightState,
        active_path: null,
        bytes_per_second: 128,
        reconnect_count: 0,
        last_byte_time_ns: null,
        error: null,
      },
    },
  }
}

function savedResponse(left: PortIdentity | null, right: PortIdentity | null): DevicesResponse {
  const result = response('online', right ? 'online' : 'unmapped')
  return { ...result, mapping: { left, right } }
}

beforeEach(() => {
  vi.mocked(saveDeviceMapping).mockReset()
  vi.stubGlobal('WebSocket', FakeWebSocket)
})

afterEach(() => {
  cleanup()
  FakeWebSocket.instances = []
  vi.unstubAllGlobals()
})

describe('DeviceSetupPanel', () => {
  it('does not offer hardware-free preview while an unsaved mapping draft exists', () => {
    render(<DeviceSetupPanel devices={response()} onDevicesChange={vi.fn()} onDone={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Explore without hardware / 无设备预览' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Left hand'), { target: { value: 'COM7' } })
    expect(screen.queryByRole('button', { name: 'Explore without hardware / 无设备预览' })).toBeNull()
    fireEvent.change(screen.getByLabelText('Left hand'), { target: { value: '' } })
    expect(screen.getByRole('button', { name: 'Explore without hardware / 无设备预览' })).toBeTruthy()
  })

  it('offers Not connected and every enumerated port in both selectors', () => {
    render(<DeviceSetupPanel devices={response()} onDevicesChange={vi.fn()} onDone={vi.fn()} />)

    for (const label of ['Left hand', 'Right hand']) {
      const select = screen.getByLabelText(label)
      expect(within(select).getByRole('option', { name: 'Not connected' })).toBeTruthy()
      expect(within(select).getByRole('option', { name: 'COM7 — Virtual COM Port' })).toBeTruthy()
      expect(within(select).getByRole('option', { name: 'COM8 — USB-SERIAL CH340' })).toBeTruthy()
    }
  })

  it('preserves an unavailable saved selector and its complete identity on save', async () => {
    const saved: PortIdentity = {
      ...ports[0],
      path: 'COM3',
      serial_number: 'SAVED-003',
      location: '4-1',
    }
    const disconnected = response('disconnected', 'unmapped')
    disconnected.mapping.left = saved
    vi.mocked(saveDeviceMapping).mockResolvedValue(disconnected)

    render(
      <DeviceSetupPanel
        devices={disconnected}
        onDevicesChange={vi.fn()}
        onDone={vi.fn()}
      />,
    )

    const savedOption = within(screen.getByLabelText('Left hand')).getByRole(
      'option',
      { name: /COM3.*saved.*unavailable/i },
    )
    expect((savedOption as HTMLOptionElement).selected).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Connect and test' }))

    await screen.findByText('Mapping applied. Touch each glove to verify activity.')
    expect(saveDeviceMapping).toHaveBeenCalledWith({ left: saved, right: null })
  })

  it('keeps a conflicting same-path saved identity separate from the current device', async () => {
    const saved: PortIdentity = {
      ...ports[0],
      serial_number: null,
      location: null,
    }
    const replacement: PortIdentity = {
      ...ports[0],
      vid: 0x1234,
      pid: 0x5678,
      serial_number: null,
      location: null,
      product: 'Replacement device',
    }
    const replaced = response('disconnected', 'unmapped')
    replaced.mapping.left = saved
    replaced.ports = [replacement, ports[1]]
    vi.mocked(saveDeviceMapping).mockResolvedValue(replaced)

    render(<DeviceSetupPanel devices={replaced} onDevicesChange={vi.fn()} onDone={vi.fn()} />)

    const selector = screen.getByLabelText('Left hand')
    expect(within(selector).getAllByRole('option')).toHaveLength(4)
    expect(within(selector).getByRole('option', { name: /COM7.*saved.*unavailable/i })).toBeTruthy()
    expect(within(selector).getByRole('option', { name: 'COM7 — Replacement device' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Connect and test' }))

    await screen.findByText('Mapping applied. Touch each glove to verify activity.')
    expect(saveDeviceMapping).toHaveBeenCalledWith({ left: saved, right: null })
  })

  it('keeps the original saved identity when a matching path is replaced after opening', async () => {
    const saved = ports[0]
    const initial = savedResponse(saved, null)
    const replacement: PortIdentity = {
      ...saved,
      vid: 0x1234,
      pid: 0x5678,
      serial_number: 'REPLACEMENT-007',
      product: 'Replacement device',
    }
    const replaced = { ...initial, ports: [replacement, ports[1]] }
    vi.mocked(saveDeviceMapping).mockResolvedValue(replaced)
    const { rerender } = render(
      <DeviceSetupPanel devices={initial} onDevicesChange={vi.fn()} onDone={vi.fn()} />,
    )

    rerender(<DeviceSetupPanel devices={replaced} onDevicesChange={vi.fn()} onDone={vi.fn()} />)

    const selector = screen.getByLabelText('Left hand')
    const savedOption = within(selector).getByRole('option', { name: /COM7.*saved.*unavailable/i })
    expect((savedOption as HTMLOptionElement).selected).toBe(true)
    expect(within(selector).getByRole('option', { name: 'COM7 — Replacement device' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Connect and test' }))

    await screen.findByText('Mapping applied. Touch each glove to verify activity.')
    expect(saveDeviceMapping).toHaveBeenCalledWith({ left: saved, right: null })
  })

  it('uses a same-path replacement identity only after the operator selects it', async () => {
    const saved = ports[0]
    const initial = savedResponse(saved, null)
    const replacement: PortIdentity = {
      ...saved,
      vid: 0x1234,
      pid: 0x5678,
      serial_number: 'REPLACEMENT-007',
      product: 'Replacement device',
    }
    const replaced = { ...initial, ports: [replacement, ports[1]] }
    vi.mocked(saveDeviceMapping).mockResolvedValue({
      ...replaced,
      mapping: { left: replacement, right: null },
    })
    const { rerender } = render(
      <DeviceSetupPanel devices={initial} onDevicesChange={vi.fn()} onDone={vi.fn()} />,
    )
    rerender(<DeviceSetupPanel devices={replaced} onDevicesChange={vi.fn()} onDone={vi.fn()} />)
    const selector = screen.getByLabelText('Left hand')
    const replacementOption = within(selector).getByRole(
      'option',
      { name: 'COM7 — Replacement device' },
    ) as HTMLOptionElement

    fireEvent.change(selector, { target: { value: replacementOption.value } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect and test' }))

    await screen.findByText('Mapping applied. Touch each glove to verify activity.')
    expect(saveDeviceMapping).toHaveBeenCalledWith({ left: replacement, right: null })
  })

  it('shows the resolved active path without replacing the saved selector', () => {
    const saved = { ...ports[0], path: 'COM3' }
    const moved = response('online', 'unmapped')
    moved.mapping.left = saved
    moved.hands.left.active_path = 'COM19'
    moved.hands.left.bytes_per_second = 768
    moved.ports = [{ ...ports[0], path: 'COM19' }]

    render(<DeviceSetupPanel devices={moved} onDevicesChange={vi.fn()} onDone={vi.fn()} />)

    expect((screen.getByLabelText('Left hand') as HTMLSelectElement).value).toBe('COM3')
    expect(screen.getByText(/Active COM19/)).toBeTruthy()
    expect(screen.getByText('768 B/s')).toBeTruthy()
  })

  it('disables a port in the opposite selector', () => {
    render(<DeviceSetupPanel devices={response()} onDevicesChange={vi.fn()} onDone={vi.fn()} />)

    fireEvent.change(screen.getByLabelText('Left hand'), { target: { value: 'COM7' } })

    const duplicate = within(screen.getByLabelText('Right hand')).getByRole('option', { name: 'COM7 — Virtual COM Port' })
    expect((duplicate as HTMLOptionElement).disabled).toBe(true)
  })

  it('persists the complete mapping and stays open for physical confirmation', async () => {
    const onDevicesChange = vi.fn()
    vi.mocked(saveDeviceMapping).mockResolvedValue(savedResponse(ports[0], ports[1]))
    render(<DeviceSetupPanel devices={response()} onDevicesChange={onDevicesChange} onDone={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('Left hand'), { target: { value: 'COM7' } })
    fireEvent.change(screen.getByLabelText('Right hand'), { target: { value: 'COM8' } })

    fireEvent.click(screen.getByRole('button', { name: 'Connect and test' }))

    expect(await screen.findByText('Mapping applied. Touch each glove to verify activity.')).toBeTruthy()
    expect(saveDeviceMapping).toHaveBeenCalledWith({ left: ports[0], right: ports[1] })
    expect(onDevicesChange).toHaveBeenCalledWith(savedResponse(ports[0], ports[1]))
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('allows Done only after a mapping request succeeds', async () => {
    const onDone = vi.fn()
    vi.mocked(saveDeviceMapping).mockResolvedValue(savedResponse(ports[0], null))
    render(<DeviceSetupPanel devices={response()} onDevicesChange={vi.fn()} onDone={onDone} />)

    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onDone).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Left hand'), { target: { value: 'COM7' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect and test' }))
    await screen.findByText('Mapping applied. Touch each glove to verify activity.')
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))

    expect(onDone).toHaveBeenCalledOnce()
  })

  it('stays open and shows the API error when saving fails', async () => {
    const onDone = vi.fn()
    vi.mocked(saveDeviceMapping).mockRejectedValue(new Error('COM7 is already in use'))
    render(<DeviceSetupPanel devices={response()} onDevicesChange={vi.fn()} onDone={onDone} />)

    fireEvent.change(screen.getByLabelText('Left hand'), { target: { value: 'COM7' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect and test' }))

    expect((await screen.findByRole('alert')).textContent).toContain('COM7 is already in use')
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Done' }) as HTMLButtonElement).disabled).toBe(true)
    expect(onDone).not.toHaveBeenCalled()
  })

  it('accepts a one-hand mapping', async () => {
    vi.mocked(saveDeviceMapping).mockResolvedValue(savedResponse(null, ports[1]))
    render(<DeviceSetupPanel devices={response()} onDevicesChange={vi.fn()} onDone={vi.fn()} />)

    fireEvent.change(screen.getByLabelText('Right hand'), { target: { value: 'COM8' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect and test' }))

    await screen.findByText('Mapping applied. Touch each glove to verify activity.')
    expect(saveDeviceMapping).toHaveBeenCalledWith({ left: null, right: ports[1] })
  })

  it.each([
    ['online', 'Online'],
    ['disconnected', 'Disconnected'],
    ['unmapped', 'Not mapped'],
  ] as const)('gives %s state distinct accessible text', (state, label) => {
    render(<DeviceSetupPanel devices={response(state, 'unmapped')} onDevicesChange={vi.fn()} onDone={vi.fn()} />)

    expect(screen.getByLabelText('Left hand status').textContent).toContain(label)
    expect(screen.getByText('Touch the glove to confirm left/right activity')).toBeTruthy()
    expect(screen.getByText('0 B/s')).toBeTruthy()
  })

  it('shows websocket, valid-cycle, and CRC diagnostics for physical-side confirmation', () => {
    render(<DeviceSetupPanel devices={response()} onDevicesChange={vi.fn()} onDone={vi.fn()} />)

    expect(screen.getByText('Service online · WS connecting')).toBeTruthy()
    expect(screen.getAllByText('Valid frames 0 Hz · CRC +0 (0)')).toHaveLength(2)
  })
})
