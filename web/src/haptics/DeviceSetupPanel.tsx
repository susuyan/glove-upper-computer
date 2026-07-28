import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'

import { saveDeviceMapping } from '../api/devices'
import { gloveWebSocketUrl } from '../api/gloveSocket'
import type {
  DeviceMapping,
  DevicesResponse,
  Hand,
  HandRuntimeState,
  PortIdentity,
} from '../api/devices'
import { useGloveStream } from '../glove/useGloveStream'

interface DeviceSetupPanelProps {
  devices: DevicesResponse
  onDevicesChange: (devices: DevicesResponse) => void
  onDone: () => void
  serviceOnline?: boolean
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

const savedSelection = (hand: Hand) => `saved:${hand}`

function snapshotMapping(mapping: DeviceMapping): DeviceMapping {
  return {
    left: mapping.left ? { ...mapping.left } : null,
    right: mapping.right ? { ...mapping.right } : null,
  }
}

function selectionForPort(
  hand: Hand,
  selected: PortIdentity | null,
  ports: readonly PortIdentity[],
): string {
  if (!selected) return ''
  if (ports.some((port) => sameStableIdentity(selected, port))) return selected.path
  return ports.some((port) => port.path === selected.path)
    ? savedSelection(hand)
    : selected.path
}

export function DeviceSetupPanel({
  devices,
  onDevicesChange,
  onDone,
  serviceOnline = true,
}: DeviceSetupPanelProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const leftSelectRef = useRef<HTMLSelectElement>(null)
  const [draft, setDraft] = useState<DeviceMapping>(() => snapshotMapping(devices.mapping))
  const [saving, setSaving] = useState(false)
  const [hasSaved, setHasSaved] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { badge, socketState } = useGloveStream(gloveWebSocketUrl(window.location))
  const canExploreWithoutHardware = devices.mapping.left === null
    && devices.mapping.right === null
    && draft.left === null
    && draft.right === null
    && !hasSaved

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal()
    } else {
      dialog.setAttribute('open', '')
    }
    leftSelectRef.current?.focus()
    return () => {
      if (typeof dialog.close === 'function' && dialog.open) dialog.close()
      else dialog.removeAttribute('open')
    }
  }, [])

  const connectAndTest = async () => {
    if (draft.left && draft.right && draft.left.path === draft.right.path) {
      setError('Choose a different port for each hand.')
      return
    }
    setSaving(true)
    setError(null)
    setMessage(null)
    try {
      const next = await saveDeviceMapping(draft)
      setHasSaved(true)
      setDraft(snapshotMapping(next.mapping))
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

  const trapFocus = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== 'Tab') return
    const dialog = dialogRef.current
    if (!dialog) return
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
      'button:not(:disabled), select:not(:disabled), input:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
    ))
    if (focusable.length === 0) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="device-setup-panel"
      aria-labelledby="device-setup-title"
      onCancel={(event) => event.preventDefault()}
      onKeyDown={trapFocus}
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
            const selectedPort = draft[hand]
            const runtime = devices.hands[hand]
            const savedPort = devices.mapping[hand]
            const samePathPort = selectedPort
              ? devices.ports.find((port) => port.path === selectedPort.path)
              : undefined
            const selectedIsUnavailable = selectedPort !== null
              && !devices.ports.some((port) => sameStableIdentity(selectedPort, port))
            const selectedIsSaved = selectedPort !== null
              && savedPort !== null
              && sameStableIdentity(selectedPort, savedPort)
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
                  ref={hand === 'left' ? leftSelectRef : undefined}
                  id={`device-${hand}`}
                  value={selectionForPort(hand, selectedPort, devices.ports)}
                  disabled={saving}
                  onChange={(event) => {
                    const path = event.currentTarget.value
                    if (path !== savedSelection(hand)) {
                      const selected = devices.ports.find((port) => port.path === path) ?? null
                      setDraft((current) => ({
                        ...current,
                        [hand]: selected ? { ...selected } : null,
                      }))
                    }
                    setMessage(null)
                    setError(null)
                  }}
                >
                  <option value="">Not connected</option>
                  {selectedIsUnavailable ? (
                    <option value={samePathPort ? savedSelection(hand) : selectedPort.path}>
                      {portLabel(selectedPort)} ({selectedIsSaved ? 'saved' : 'selected'} · unavailable)
                    </option>
                  ) : null}
                  {devices.ports.map((port) => (
                    <option
                      key={`${port.path}:${port.serial_number ?? ''}:${port.location ?? ''}:${port.vid ?? ''}:${port.pid ?? ''}`}
                      value={port.path}
                      disabled={draft[otherHand]?.path === port.path}
                    >
                      {portLabel(port)}
                    </option>
                  ))}
                </select>
                <div className="device-hand-readout">
                  <strong>{formatRate(runtime.bytes_per_second)}</strong>
                  <span>{runtime.active_path ? `Active ${runtime.active_path}` : 'No active port'}</span>
                </div>
                <p className="device-stream-diagnostic">
                  Valid frames {badge.hands[hand].cycleHz} Hz · CRC +{badge.hands[hand].crcDelta}
                  {' '}({badge.hands[hand].crcErrors})
                </p>
                {runtime.error ? <p className="device-runtime-error">{runtime.error}</p> : null}
                {selectedPort ? <PortDetails port={selectedPort} /> : null}
              </section>
            )
          })}
        </div>

        <p className="device-stream-state">
          Service {serviceOnline ? 'online' : 'offline'} · WS {socketState}
        </p>
        <p className="device-touch-hint">Touch the glove to confirm left/right activity</p>
        {message ? <p className="device-setup-message" role="status">{message}</p> : null}
        {error ? <p className="device-setup-error" role="alert">{error}</p> : null}

        <footer className={`device-setup-actions${canExploreWithoutHardware ? ' with-preview' : ''}`}>
          <button type="button" disabled={saving} onClick={() => void connectAndTest()}>
            {saving ? 'Connecting…' : 'Connect and test'}
          </button>
          {canExploreWithoutHardware ? (
            <button type="button" disabled={saving} onClick={onDone}>
              Explore without hardware / 无设备预览
            </button>
          ) : null}
          <button type="button" disabled={!hasSaved || saving} onClick={finish}>Done</button>
        </footer>
    </dialog>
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

function sameStableIdentity(left: PortIdentity, right: PortIdentity): boolean {
  return left.path === right.path
    && (['serial_number', 'location', 'vid', 'pid'] as const).every(
      (field) => left[field] === right[field],
    )
}

function formatUsbId(value: number): string {
  return value.toString(16).padStart(4, '0').toUpperCase()
}

function formatRate(bytesPerSecond: number): string {
  if (bytesPerSecond < 1_000) return `${Math.round(bytesPerSecond)} B/s`
  return `${(bytesPerSecond / 1_000).toFixed(1)} kB/s`
}
