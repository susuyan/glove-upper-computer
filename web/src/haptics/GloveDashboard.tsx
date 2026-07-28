import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeftRight, Cable, ScanLine, Settings2 } from 'lucide-react'

import { calibrateZero } from '../api/devices'
import type { CalibrationResponse, DevicesResponse } from '../api/devices'
import { gloveWebSocketUrl } from '../api/gloveSocket'
import { PanelIconButton } from '../components/PanelIconButton'
import { loadCalibration, saveCalibration } from '../glove/calibration'
import type { HandCalibration } from '../glove/calibration'
import { swapHandValues } from '../glove/handAssignment'
import { clearInjectedTaxels, createInjectionOverlays } from '../glove/overlay'
import type { GloveLive, Hand } from '../glove/live'
import { DISPLAY_HANDS, useGloveStream } from '../glove/useGloveStream'
import { AlignmentPanel } from './AlignmentPanel'
import { CalibrationDialog } from './CalibrationDialog'
import type { CalibrationState } from './CalibrationDialog'
import {
  HAPTICS_ACTIVITY_SAMPLE_MS,
  createHapticsActivityModel,
} from './hapticsActivity'
import type { HapticsActivityModel } from './hapticsActivity'
import { createHapticsDiagnostics } from './hapticsDiagnostics'
import type { HandDiagnostic } from './hapticsDiagnostics'
import { HapticsPanel } from './HapticsPanel'
import { createHapticsControlModel } from './hapticsControls'
import {
  GLOVE_CALIBRATION_TOTAL_SECONDS,
  shouldSendGloveCalibration,
} from './gloveCalibration'
import { loadCalibrationWindowPosition } from './calibrationWindow'
import type { CalibrationWindowPosition } from './calibrationWindow'
import type { TaxelInspect } from './hapticsInspect'

const HAND_RENDER_SWAP_STORAGE_KEY = 'glove-upper-computer.hand-render-swap.v1'
const ACTIVITY_HISTORY_LENGTH = 22
const RESULT_DISPLAY_MS = 2_800

interface GloveDashboardProps {
  devices: DevicesResponse
  onOpenDevices: (opener?: HTMLElement) => void
  calibrate?: () => Promise<CalibrationResponse>
  serviceOnline?: boolean
}

interface ActiveCalibrationRun {
  id: number
  calibrate: () => Promise<CalibrationResponse>
}

interface PendingCalibration {
  runId: number
  result?: CalibrationResponse
  error?: string
}

export function GloveDashboard({
  devices,
  onOpenDevices,
  calibrate = calibrateZero,
  serviceOnline = true,
}: GloveDashboardProps) {
  const [gain, setGain] = useState(5)
  const { lives, badge, socketState } = useGloveStream(gloveWebSocketUrl(window.location))
  const [handsSwapped, setHandsSwapped] = useState(loadHandRenderSwap)
  const [calibration, setCalibration] = useState<HandCalibration>(loadCalibration)
  const [alignmentOpen, setAlignmentOpen] = useState(false)
  const [alignmentPosition, setAlignmentPosition] = useState<CalibrationWindowPosition>(
    loadCalibrationWindowPosition,
  )
  const [focus, setFocus] = useState<TaxelInspect | null>(null)
  const overlaysRef = useRef<Record<Hand, GloveLive> | null>(null)
  if (overlaysRef.current === null) overlaysRef.current = createInjectionOverlays()
  const overlays = overlaysRef.current

  const renderLives = useMemo(
    () => handsSwapped ? swapHandValues(lives) : lives,
    [handsSwapped, lives],
  )
  const renderBadge = useMemo(
    () => handsSwapped ? { ...badge, hands: swapHandValues(badge.hands) } : badge,
    [badge, handsSwapped],
  )
  const diagnosticDevices = useMemo(
    () => handsSwapped
      ? {
          ...devices,
          mapping: swapHandValues(devices.mapping),
          hands: swapHandValues(devices.hands),
        }
      : devices,
    [devices, handsSwapped],
  )
  const controls = useMemo(() => createHapticsControlModel(renderBadge, gain), [renderBadge, gain])
  const [activity, setActivity] = useState<HapticsActivityModel>(
    () => createHapticsActivityModel(renderLives),
  )
  const [activityHistory, setActivityHistory] = useState<Record<Hand, number[]>>({
    left: [],
    right: [],
  })
  const [calibrationState, setCalibrationState] = useState<CalibrationState>({ phase: 'idle' })
  const diagnostics = useMemo(
    () => createHapticsDiagnostics(
      diagnosticDevices,
      renderBadge,
      socketState,
      activity,
      serviceOnline,
    ),
    [activity, diagnosticDevices, renderBadge, serviceOnline, socketState],
  )
  const calibrationRunCounterRef = useRef(0)
  const activeCalibrationRunRef = useRef<ActiveCalibrationRun | null>(null)
  const pendingCalibrationRef = useRef<PendingCalibration | null>(null)
  const alignmentOpenerRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const sample = () => {
      const next = createHapticsActivityModel(renderLives)
      setActivity(next)
      setActivityHistory((current) => ({
        left: appendHistory(current.left, next.left.level),
        right: appendHistory(current.right, next.right.level),
      }))
    }
    sample()
    const interval = window.setInterval(sample, HAPTICS_ACTIVITY_SAMPLE_MS)
    return () => window.clearInterval(interval)
  }, [renderLives])

  useEffect(() => {
    if (calibrationState.phase !== 'running') return undefined
    const run = activeCalibrationRunRef.current
    if (run === null) return undefined
    let elapsed = 0
    let sent = false
    const interval = window.setInterval(() => {
      elapsed++
      setCalibrationState((current) => (
        current.phase === 'running'
          ? { ...current, remaining: Math.max(0, GLOVE_CALIBRATION_TOTAL_SECONDS - elapsed) }
          : current
      ))

      if (shouldSendGloveCalibration(elapsed, sent)) {
        sent = true
        setCalibrationState((current) => (
          current.phase === 'running' ? { ...current, sent: true } : current
        ))
        void run.calibrate().then((result) => {
          if (activeCalibrationRunRef.current?.id !== run.id) return
          pendingCalibrationRef.current = { runId: run.id, result }
          setCalibrationState((current) => (
            current.phase === 'running' && current.remaining <= 0
              ? { phase: 'done', hands: result.hands }
              : current
          ))
        }).catch((error: unknown) => {
          if (activeCalibrationRunRef.current?.id !== run.id) return
          const message = error instanceof Error ? error.message : 'Calibration request failed'
          pendingCalibrationRef.current = { runId: run.id, error: message }
          setCalibrationState((current) => (
            current.phase === 'running' && current.remaining <= 0
              ? { phase: 'error', message }
              : current
          ))
        })
      }

      if (elapsed >= GLOVE_CALIBRATION_TOTAL_SECONDS) {
        window.clearInterval(interval)
        const pending = pendingCalibrationRef.current
        if (pending?.runId === run.id && pending.result) {
          setCalibrationState({ phase: 'done', hands: pending.result.hands })
        } else if (pending?.runId === run.id && pending.error) {
          setCalibrationState({ phase: 'error', message: pending.error })
        }
      }
    }, 1_000)
    return () => window.clearInterval(interval)
  }, [calibrationState.phase])

  useEffect(() => {
    if (calibrationState.phase !== 'done' && calibrationState.phase !== 'error') return undefined
    const timer = window.setTimeout(() => setCalibrationState({ phase: 'idle' }), RESULT_DISPLAY_MS)
    return () => window.clearTimeout(timer)
  }, [calibrationState.phase])

  const mutateCalibration = (mutate: (draft: HandCalibration) => void) => {
    setCalibration((current) => {
      const next = structuredClone(current)
      mutate(next)
      try {
        saveCalibration(next)
      } catch {
        // Persistence is best-effort; keep the live alignment update.
      }
      return next
    })
  }

  const toggleAlignment = (opener?: HTMLElement) => {
    if (opener?.isConnected) alignmentOpenerRef.current = opener
    setAlignmentOpen((open) => {
      if (open) clearInjectedTaxels(overlays)
      return !open
    })
  }

  const closeAlignment = () => {
    clearInjectedTaxels(overlays)
    setAlignmentOpen(false)
  }

  const toggleHandRenderSwap = () => {
    setActivityHistory((current) => swapHandValues(current))
    setHandsSwapped((current) => {
      const next = !current
      saveHandRenderSwap(next)
      return next
    })
  }

  const beginCalibration = () => {
    const runId = ++calibrationRunCounterRef.current
    activeCalibrationRunRef.current = { id: runId, calibrate }
    pendingCalibrationRef.current = null
    setCalibrationState({
      phase: 'running',
      remaining: GLOVE_CALIBRATION_TOTAL_SECONDS,
      sent: false,
    })
  }

  const openCalibrationConfirmation = () => {
    activeCalibrationRunRef.current = null
    pendingCalibrationRef.current = null
    setCalibrationState({ phase: 'confirm' })
  }

  const cancelCalibration = () => {
    activeCalibrationRunRef.current = null
    pendingCalibrationRef.current = null
    setCalibrationState({ phase: 'idle' })
  }

  return (
    <main className="glove-dashboard">
      <header className="glove-dashboard-header">
        <div>
          <h1>Tactile Live / 触觉实时</h1>
          <small>{devices.ports.length} devices discovered</small>
        </div>
        <div className="glove-dashboard-actions">
          <PanelIconButton
            icon={Cable}
            label="Devices / 设备"
            onClick={(event) => onOpenDevices(event.currentTarget)}
          />
          <PanelIconButton
            icon={Settings2}
            label="Glove Calibrate / 手套校准"
            disabled={calibrationState.phase === 'running' && calibrationState.remaining > 0}
            onClick={openCalibrationConfirmation}
          />
          <PanelIconButton
            icon={ScanLine}
            label="Align / 对齐"
            className={alignmentOpen ? 'active' : undefined}
            aria-pressed={alignmentOpen}
            onClick={(event) => toggleAlignment(event.currentTarget)}
          />
          <PanelIconButton
            icon={ArrowLeftRight}
            label="Swap Hands / 交换左右手"
            className={handsSwapped ? 'active' : undefined}
            aria-pressed={handsSwapped}
            onClick={toggleHandRenderSwap}
          />
        </div>
      </header>

      <section className="glove-dashboard-stage" aria-label="Live tactile rendering">
        <HapticsPanel
          lives={renderLives}
          gain={gain}
          visibleHands={DISPLAY_HANDS}
          calibration={calibration}
          overlays={overlays}
          onInspect={setFocus}
        />
        <p className="glove-camera-help">
          滚轮/触控板缩放 · 左键旋转 · 右键平移 · 双击重置
        </p>
      </section>

      <section className="glove-dashboard-status" aria-label="Tactile status">
        <header>
          <strong>Tactile Status / 触觉状态</strong>
          <b className={`diagnostic-state ${diagnostics.overallState.replaceAll(' ', '-')}`}>
            {diagnostics.overallState}
          </b>
          <span>WS {socketState} · {controls.bandwidth}</span>
        </header>
        <div className="glove-dashboard-hand-statuses">
          <HandStatus
            hand="left"
            diagnostic={diagnostics.hands.left}
            history={activityHistory.left}
          />
          <HandStatus
            hand="right"
            diagnostic={diagnostics.hands.right}
            history={activityHistory.right}
          />
        </div>
        <label htmlFor="glove-dashboard-gain">Gain {gain.toFixed(1)}x</label>
        <input
          id="glove-dashboard-gain"
          type="range"
          min="1"
          max="12"
          step="0.5"
          value={gain}
          onChange={(event) => setGain(Number(event.currentTarget.value))}
        />
        <div
          className="glove-dashboard-color-scale"
          style={{ background: `linear-gradient(to right, ${controls.gradientStops.join(',')})` }}
        >
          <span>0</span>
          <span>{controls.maxRawLabel}</span>
        </div>
      </section>

      {alignmentOpen ? (
        <AlignmentPanel
          lives={renderLives}
          calibration={calibration}
          mutateCalibration={mutateCalibration}
          focus={focus}
          overlays={overlays}
          position={alignmentPosition}
          onPositionChange={setAlignmentPosition}
          onClose={closeAlignment}
          returnFocusTo={alignmentOpenerRef.current}
        />
      ) : null}

      <CalibrationDialog
        state={calibrationState}
        onConfirm={beginCalibration}
        onCancel={cancelCalibration}
      />
    </main>
  )
}

function HandStatus({
  hand,
  diagnostic,
  history,
}: {
  hand: Hand
  diagnostic: HandDiagnostic
  history: readonly number[]
}) {
  return (
    <article data-testid={`${hand}-status`}>
      <span>{hand === 'left' ? 'Left' : 'Right'}</span>
      <strong>{diagnostic.state} · {diagnostic.validCycleHz} Hz</strong>
      <small>
        {formatBytes(diagnostic.bytesPerSecond)} · CRC +{diagnostic.crcDelta} ({diagnostic.crcErrors})
        {' · '}Peak {diagnostic.peak}
        {diagnostic.activeZones.length > 0
          ? ` · Zones ${diagnostic.activeZones.map((zone) => zone.label).join(', ')}`
          : ''}
      </small>
      <div aria-hidden="true">
        {history.map((level, index) => (
          <i key={index} style={{ height: `${Math.max(8, level * 100)}%` }} />
        ))}
      </div>
    </article>
  )
}

function formatBytes(bytesPerSecond: number): string {
  if (bytesPerSecond < 1_000) return `${Math.round(bytesPerSecond)} B/s`
  return `${(bytesPerSecond / 1_000).toFixed(1)} kB/s`
}

function appendHistory(current: readonly number[], value: number): number[] {
  return [...current, value].slice(-ACTIVITY_HISTORY_LENGTH)
}

function loadHandRenderSwap(): boolean {
  try {
    return window.localStorage.getItem(HAND_RENDER_SWAP_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

function saveHandRenderSwap(swapped: boolean): void {
  try {
    window.localStorage.setItem(HAND_RENDER_SWAP_STORAGE_KEY, String(swapped))
  } catch {
    // Storage failure must not interrupt the live dashboard.
  }
}
