import { useCallback, useEffect, useRef, useState } from 'react'
import { Settings2 } from 'lucide-react'

import { loadDevices } from '../api/devices'
import type { DevicesResponse } from '../api/devices'
import { PanelIconButton } from '../components/PanelIconButton'
import { DeviceSetupPanel } from '../haptics/DeviceSetupPanel'
import { GloveDashboard } from '../haptics/GloveDashboard'

const DEVICE_POLL_MS = 2_000

export default function App() {
  const [devices, setDevices] = useState<DevicesResponse | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [setupOpen, setSetupOpen] = useState(false)
  const mountedRef = useRef(false)
  const requestRef = useRef(0)
  const autoOpenedRef = useRef(false)

  const refreshDevices = useCallback(async () => {
    const request = ++requestRef.current
    try {
      const next = await loadDevices()
      if (!mountedRef.current || request !== requestRef.current) return
      setDevices(next)
      setLoadError(null)
    } catch (error) {
      if (!mountedRef.current || request !== requestRef.current) return
      setLoadError(error instanceof Error ? error.message : 'Failed to load devices')
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    void refreshDevices()
    const interval = window.setInterval(() => void refreshDevices(), DEVICE_POLL_MS)
    const refreshOnFocus = () => void refreshDevices()
    window.addEventListener('focus', refreshOnFocus)
    return () => {
      mountedRef.current = false
      window.clearInterval(interval)
      window.removeEventListener('focus', refreshOnFocus)
    }
  }, [refreshDevices])

  useEffect(() => {
    if (!devices || autoOpenedRef.current) return
    if (devices.mapping.left === null && devices.mapping.right === null) {
      autoOpenedRef.current = true
      setSetupOpen(true)
    }
  }, [devices])

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-brands" aria-label="Product brands">
          <img src="/brand/huawei-ke-logo-white.png" alt="华威科" />
          <span aria-hidden="true" />
          <img src="/brand/df-logo-white.png" alt="数聚变" />
        </div>
        <h1>触觉手套上位机</h1>
        <PanelIconButton
          icon={Settings2}
          label="Device settings / 设备设置"
          onClick={() => setSetupOpen(true)}
        />
      </header>

      <div className="app-workspace">
        {devices ? (
          <GloveDashboard devices={devices} onOpenDevices={() => setSetupOpen(true)} />
        ) : loadError ? (
          <ServiceOffline message={loadError} onRetry={() => void refreshDevices()} />
        ) : (
          <div className="app-loading" role="status">Connecting to glove service…</div>
        )}
      </div>

      {devices && loadError ? (
        <div className="app-offline-banner" role="alert">
          <span>Service offline · showing last device state</span>
          <button type="button" onClick={() => void refreshDevices()}>Retry</button>
        </div>
      ) : null}

      {devices && setupOpen ? (
        <DeviceSetupPanel
          devices={devices}
          onDevicesChange={(next) => {
            setDevices(next)
            setLoadError(null)
          }}
          onDone={() => setSetupOpen(false)}
        />
      ) : null}
    </div>
  )
}

function ServiceOffline({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <section className="service-offline" role="alert">
      <span>Connection status</span>
      <h2>Service offline</h2>
      <p>{message}. Check the local glove service, then retry.</p>
      <button type="button" onClick={onRetry}>Retry</button>
    </section>
  )
}
