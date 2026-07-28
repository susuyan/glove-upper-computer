import { useEffect, useRef } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

import type { HandCalibration } from '../glove/calibration'
import {
  groupOrientation,
  HAPTICS_ORIENTATION_GROUPS,
  setHandGroupOrientation,
} from '../glove/calibrationGroups'
import { DISPLAY_HANDS } from '../glove/live'
import type { GloveLive, Hand } from '../glove/live'
import { clearInjectedTaxels, toggleInjectedTaxel } from '../glove/overlay'
import type { GlovePartKey } from '../glove/protocol'
import {
  moveCalibrationWindow,
  saveCalibrationWindowPosition,
} from './calibrationWindow'
import type { CalibrationWindowPosition } from './calibrationWindow'
import { HAND_LABELS } from './hapticsInspect'
import type { TaxelInspect } from './hapticsInspect'
import { PartMatrixStrip } from './PartMatrixStrip'

interface AlignmentPanelProps {
  lives: Record<Hand, GloveLive>
  calibration: HandCalibration
  mutateCalibration: (mutate: (draft: HandCalibration) => void) => void
  focus: TaxelInspect | null
  overlays: Record<Hand, GloveLive>
  position: CalibrationWindowPosition
  onPositionChange: (position: CalibrationWindowPosition) => void
}

export function AlignmentPanel({
  lives,
  calibration,
  mutateCalibration,
  focus,
  overlays,
  position,
  onPositionChange,
}: AlignmentPanelProps) {
  const positionRef = useRef(position)
  positionRef.current = position
  const cleanupDragRef = useRef<(() => void) | null>(null)

  useEffect(() => () => cleanupDragRef.current?.(), [])

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    cleanupDragRef.current?.()
    const startPosition = positionRef.current
    const startPointer = { x: event.clientX, y: event.clientY }
    const move = (moveEvent: PointerEvent) => {
      const next = moveCalibrationWindow(startPosition, startPointer, {
        x: moveEvent.clientX,
        y: moveEvent.clientY,
      })
      positionRef.current = next
      onPositionChange(next)
    }
    const cleanupDrag = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', cancel)
      if (cleanupDragRef.current === cleanupDrag) cleanupDragRef.current = null
    }
    const stop = () => {
      try {
        saveCalibrationWindowPosition(positionRef.current)
      } finally {
        cleanupDrag()
      }
    }
    const cancel = () => cleanupDrag()
    cleanupDragRef.current = cleanupDrag
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop, { once: true })
    window.addEventListener('pointercancel', cancel, { once: true })
  }

  const injectTaxel = (hand: Hand) => (part: GlovePartKey, row: number, col: number) => {
    toggleInjectedTaxel(overlays, { hand, part, row, col })
  }

  return (
    <aside
      className="glove-alignment-panel"
      style={{ transform: `translate(${position.x}px, ${position.y}px)` }}
      aria-label="Alignment controls"
    >
      <div
        className="glove-alignment-drag-handle"
        aria-label="Move alignment window"
        onPointerDown={startDrag}
      >
        Align / 对齐
      </div>
      <div className="glove-alignment-controls">
        {DISPLAY_HANDS.map((hand) => (
          <section key={hand} className="glove-alignment-hand">
            <strong>{HAND_LABELS[hand]}</strong>
            {HAPTICS_ORIENTATION_GROUPS.map((group) => {
              const orientation = groupOrientation(calibration, hand, group.parts)
              return (
                <fieldset key={`${hand}-${group.label}`}>
                  <legend>{group.label}</legend>
                  <label>
                    <input
                      type="checkbox"
                      checked={orientation.rowFlip}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked
                        mutateCalibration((draft) => {
                          setHandGroupOrientation(draft, hand, group.parts, { rowFlip: checked })
                        })
                      }}
                    />
                    row
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={orientation.colFlip}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked
                        mutateCalibration((draft) => {
                          setHandGroupOrientation(draft, hand, group.parts, { colFlip: checked })
                        })
                      }}
                    />
                    column
                  </label>
                </fieldset>
              )
            })}
          </section>
        ))}
        <label>
          <input
            type="checkbox"
            checked={calibration.leftColMirror}
            onChange={(event) => {
              const checked = event.currentTarget.checked
              mutateCalibration((draft) => {
                draft.leftColMirror = checked
              })
            }}
          />
          left mirror
        </label>
        <button type="button" onClick={() => clearInjectedTaxels(overlays)}>Clear</button>
      </div>
      <div className="glove-alignment-matrices">
        {DISPLAY_HANDS.map((hand) => (
          <PartMatrixStrip
            key={hand}
            title={HAND_LABELS[hand]}
            live={lives[hand]}
            hand={hand}
            calibration={calibration}
            focus={focus?.hand === hand ? focus : null}
            injected={overlays[hand]}
            onCellClick={injectTaxel(hand)}
          />
        ))}
      </div>
    </aside>
  )
}
