import type { CalibrationResponse } from '../api/devices'
import { DISPLAY_HANDS } from '../glove/live'
import type { CalibrationHandResult } from '../api/devices'
import { GLOVE_CALIBRATION_CONFIRM_MESSAGE, calibrationCountdownLabel } from './gloveCalibration'
import { HAND_LABELS } from './hapticsInspect'

export type CalibrationState =
  | { phase: 'idle' }
  | { phase: 'confirm' }
  | { phase: 'running'; remaining: number; sent: boolean }
  | { phase: 'done'; hands: CalibrationResponse['hands'] }
  | { phase: 'error'; message: string; hands?: CalibrationResponse['hands'] }

interface CalibrationDialogProps {
  state: CalibrationState
  onConfirm: () => void
  onCancel: () => void
}

export function CalibrationDialog({ state, onConfirm, onCancel }: CalibrationDialogProps) {
  if (state.phase === 'idle') return null

  if (state.phase === 'confirm') {
    return (
      <div role="dialog" aria-modal="true" aria-labelledby="glove-calibration-title">
        <div className="glove-calibration-card">
          <strong id="glove-calibration-title">Operation Start Confirmation</strong>
          <p>{GLOVE_CALIBRATION_CONFIRM_MESSAGE}</p>
          <div className="glove-calibration-actions">
            <button type="button" onClick={onCancel}>Cancel</button>
            <button type="button" onClick={onConfirm}>Confirm</button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className={`glove-calibration-toast ${state.phase}`} role="status">
      <span>Glove Calibration / 手套校准</span>
      {state.phase === 'running' ? (
        <>
          <strong>{calibrationCountdownLabel(state.remaining)}</strong>
          <small>Keep palms up and relaxed</small>
        </>
      ) : (
        <>
          <strong>
            {state.phase === 'done' && Object.values(state.hands).some((result) => !result.ok)
              ? 'Partial failure'
              : state.phase === 'done'
                ? 'Done'
                : 'Error'}
          </strong>
          {state.phase === 'error' ? <small>{state.message}</small> : null}
          <HandResults hands={state.hands} />
        </>
      )}
    </div>
  )
}

function HandResults({ hands }: { hands?: CalibrationResponse['hands'] }) {
  if (!hands) return null
  return (
    <ul>
      {DISPLAY_HANDS.map((hand) => {
        const result = hands[hand]
        return result ? <li key={hand}>{handResultLabel(HAND_LABELS[hand], result)}</li> : null
      })}
    </ul>
  )
}

function handResultLabel(label: string, result: CalibrationHandResult): string {
  if (result.ok) return `${label}: calibrated (${result.bytes} bytes)`
  if ('error' in result && result.error) return `${label}: failed (${result.error})`
  return `${label}: failed (${result.bytes} bytes written)`
}
