import { useState } from 'react'

import { saveDeviceMapping } from '../api/devices'
import type {
  DeviceMapping,
  DevicesResponse,
  Hand,
  HandRuntimeState,
  PortIdentity,
} from '../api/devices'

interface DeviceSetupPanelProps {
  devices: DevicesResponse
  onDevicesChange: (devices: DevicesResponse) => void
  onDone: () => void
}

const HAND_COPY: Record<Hand, { label: string; statusLabel: string }> = {
  left: { label: 'Left hand', statusLabel: 'Left hand status' },
  right: { label: 'Right hand', statusLabel: 'Right hand status' },
}

const STATE_LABELS: Record<HandRuntimeState['state'], string> = {
  unmapped: 'Not mapped',
  connecting: 'Connecting',
  online: 'Online',
  disconnected: 'Disconnected',
  error: 'Error',
}

export function DeviceSetupPanel({ devices, onDevicesChange, onDone }: DeviceSetupPanelProps) {
  const [draft, setDraft] = useState<Record<Hand, string>>({
    left: devices.mapping.left?.path ?? '',
    right: devices.mapping.right?.path ?? '',
  })
  const [saving, setSaving] = useState(false)
  const [hasSaved, setHasSaved] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const portForPath = (path: string): PortIdentity | null => (
    devices.ports.find((port) => port.path === path) ?? null
  )

  const mapping: DeviceMapping = {
    left: portForPath(draft.left),
    right: portForPath(draft.right),
  }

  const connectAndTest = async () => {
    if (draft.left && draft.left === draft.right) {
      setError('Choose a different port for each hand.')
      return
    }
    setSaving(true)
    setError(null)
    setMessage(null)
    try {
      const next = await saveDeviceMapping(mapping)
      setHasSaved(true)
      setDraft({
        left: next.mapping.left?.path ?? '',
        right: next.mapping.right?.path ?? '',
      })
      setMessage('Mapping applied. Touch each glove to verify activity.')
      onDevicesChange(next)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Failed to save device mapping')
    } finally {
      setSaving(false)
    }
  }

  const finish = () => {
    if (hasSaved) onDone()
  }

  return (
    <div className="device-setup-backdrop" role="presentation">
      <section
        className="device-setup-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="device-setup-title"
      >
        <header className="device-setup-header">
          <div>
            <span>Hardware routing</span>
            <h2 id="device-setup-title">Device setup / 设备设置</h2>
          </div>
          <p>Assign each serial port, then confirm the physical glove by touch.</p>
        </header>

        <div className="device-setup-hands">
          {(['left', 'right'] as const).map((hand) => {
            const otherHand = hand === 'left' ? 'right' : 'left'
            const selectedPort = portForPath(draft[hand])
            const runtime = devices.hands[hand]
            return (
              <section className="device-hand" key={hand}>
                <div className="device-hand-heading">
                  <label htmlFor={`device-${hand}`}>{HAND_COPY[hand].label}</label>
                  <span
                    className={`device-state ${runtime.state}`}
                    aria-label={HAND_COPY[hand].statusLabel}
                  >
                    {STATE_LABELS[runtime.state]}
                  </span>
                </div>
                <select
                  id={`device-${hand}`}
                  value={draft[hand]}
                  disabled={saving}
                  onChange={(event) => {
                    const path = event.currentTarget.value
                    setDraft((current) => ({ ...current, [hand]: path }))
                    setMessage(null)
                    setError(null)
                  }}
                >
                  <option value="">Not connected</option>
                  {devices.ports.map((port) => (
                    <option
                      key={port.path}
                      value={port.path}
                      disabled={draft[otherHand] === port.path}
                    >
                      {portLabel(port)}
                    </option>
                  ))}
                </select>
                <div className="device-hand-readout">
                  <strong>{formatRate(runtime.bytes_per_second)}</strong>
                  <span>{runtime.active_path ?? 'No active port'}</span>
                </div>
                {selectedPort ? <PortDetails port={selectedPort} /> : null}
              </section>
            )
          })}
        </div>

        <p className="device-touch-hint">Touch the glove to confirm left/right activity</p>
        {message ? <p className="device-setup-message" role="status">{message}</p> : null}
        {error ? <p className="device-setup-error" role="alert">{error}</p> : null}

        <footer className="device-setup-actions">
          <button type="button" disabled={saving} onClick={() => void connectAndTest()}>
            {saving ? 'Connecting…' : 'Connect and test'}
          </button>
          <button type="button" disabled={!hasSaved || saving} onClick={finish}>Done</button>
        </footer>
      </section>
    </div>
  )
}

function PortDetails({ port }: { port: PortIdentity }) {
  return (
    <dl className="device-port-details">
      {port.vid !== null ? <><dt>VID</dt><dd>{formatUsbId(port.vid)}</dd></> : null}
      {port.pid !== null ? <><dt>PID</dt><dd>{formatUsbId(port.pid)}</dd></> : null}
      {port.serial_number ? <><dt>Serial</dt><dd>{port.serial_number}</dd></> : null}
      {port.location ? <><dt>Location</dt><dd>{port.location}</dd></> : null}
    </dl>
  )
}

function portLabel(port: PortIdentity): string {
  return `${port.path} — ${port.product || port.description || 'Serial device'}`
}

function formatUsbId(value: number): string {
  return value.toString(16).padStart(4, '0').toUpperCase()
}

function formatRate(bytesPerSecond: number): string {
  if (bytesPerSecond < 1_000) return `${Math.round(bytesPerSecond)} B/s`
  return `${(bytesPerSecond / 1_000).toFixed(1)} kB/s`
}
