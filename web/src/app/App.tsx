import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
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
  const lifecycleRef = useRef(0)
  const mutationRef = useRef(0)
  const inFlightRef = useRef<symbol | null>(null)
  const pendingRefreshRef = useRef(false)
  const autoOpenedRef = useRef(false)
  const settingsButtonRef = useRef<HTMLButtonElement>(null)
  const setupOpenerRef = useRef<HTMLElement | null>(null)
  const setupWasOpenRef = useRef(false)

  const refreshDevices = useCallback(function refreshDevices() {
    if (!mountedRef.current) return
    if (inFlightRef.current !== null) {
      pendingRefreshRef.current = true
      return
    }

    const token = Symbol('device-refresh')
    const lifecycle = lifecycleRef.current
    const mutation = mutationRef.current
    inFlightRef.current = token
    void loadDevices().then((next) => {
      if (!isCurrentRequest(token, lifecycle, mutation)) return
      setDevices(next)
      setLoadError(null)
    }).catch((error: unknown) => {
      if (!isCurrentRequest(token, lifecycle, mutation)) return
      setLoadError(error instanceof Error ? error.message : 'Failed to load devices')
    }).finally(() => {
      if (inFlightRef.current !== token) return
      inFlightRef.current = null
      if (!mountedRef.current || !pendingRefreshRef.current) return
      pendingRefreshRef.current = false
      refreshDevices()
    })

    function isCurrentRequest(request: symbol, requestLifecycle: number, requestMutation: number) {
      return mountedRef.current
        && inFlightRef.current === request
        && lifecycleRef.current === requestLifecycle
        && mutationRef.current === requestMutation
    }
  }, [])

  const acceptDeviceMutation = useCallback((next: DevicesResponse) => {
    mutationRef.current++
    if (inFlightRef.current !== null) pendingRefreshRef.current = true
    setDevices(next)
    setLoadError(null)
  }, [])

  useEffect(() => {
    mountedRef.current = true
    lifecycleRef.current++
    void refreshDevices()
    const interval = window.setInterval(() => void refreshDevices(), DEVICE_POLL_MS)
    const refreshOnFocus = () => void refreshDevices()
    window.addEventListener('focus', refreshOnFocus)
    return () => {
      mountedRef.current = false
      lifecycleRef.current++
      pendingRefreshRef.current = false
      window.clearInterval(interval)
      window.removeEventListener('focus', refreshOnFocus)
    }
  }, [refreshDevices])

  useEffect(() => {
    if (!devices || autoOpenedRef.current) return
    if (devices.mapping.left === null && devices.mapping.right === null) {
      autoOpenedRef.current = true
      setupOpenerRef.current = null
      setSetupOpen(true)
    }
  }, [devices])

  useLayoutEffect(() => {
    if (setupWasOpenRef.current && !setupOpen) {
      const opener = setupOpenerRef.current
      const focusTarget = opener?.isConnected ? opener : settingsButtonRef.current
      focusTarget?.focus()
      setupOpenerRef.current = null
    }
    setupWasOpenRef.current = setupOpen
  }, [setupOpen])

  const openDeviceSetup = useCallback((opener?: HTMLElement) => {
    setupOpenerRef.current = opener?.isConnected ? opener : null
    setSetupOpen(true)
  }, [])

  return (
    <div className="app-shell">
      <header className="app-header" inert={setupOpen}>
        <div className="app-brands" aria-label="Product brands">
          <img src="/brand/huawei-ke-logo-white.png" alt="华威科" />
          <span aria-hidden="true" />
          <img src="/brand/df-logo-white.png" alt="数聚变" />
        </div>
        <h1>Haptic Glove Upper Computer / 触觉手套上位机</h1>
        <PanelIconButton
          ref={settingsButtonRef}
          icon={Settings2}
          label="Device settings / 设备设置"
          onClick={(event) => openDeviceSetup(event.currentTarget)}
        />
      </header>

      <div className="app-workspace" inert={setupOpen}>
        {devices ? (
          <GloveDashboard
            devices={devices}
            serviceOnline={loadError === null}
            onOpenDevices={openDeviceSetup}
          />
        ) : loadError ? (
          <ServiceOffline message={loadError} onRetry={() => void refreshDevices()} />
        ) : (
          <div className="app-loading" role="status">Connecting to glove service…</div>
        )}
      </div>

      {devices && loadError ? (
        <div className="app-offline-banner" role="alert" inert={setupOpen}>
          <span>Service offline · showing last device state</span>
          <button type="button" onClick={() => void refreshDevices()}>Retry</button>
        </div>
      ) : null}

      {devices && setupOpen ? (
        <DeviceSetupPanel
          devices={devices}
          serviceOnline={loadError === null}
          onDevicesChange={acceptDeviceMutation}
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
