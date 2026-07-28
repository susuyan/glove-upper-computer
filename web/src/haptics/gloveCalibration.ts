import { calibrateZero } from '../api/devices'
import type { CalibrationResponse, Fetcher } from '../api/devices'

export const GLOVE_CALIBRATION_TOTAL_SECONDS = 10
export const GLOVE_CALIBRATION_TRIGGER_SECOND = 8
export const GLOVE_CALIBRATION_CONFIRM_MESSAGE =
  '请确定手套已完成穿戴，点击下方确认键后，请手心朝上，将双手放松平放于桌面，保持动作10秒'

export function shouldSendGloveCalibration(elapsedSeconds: number, sent: boolean): boolean {
  return !sent && elapsedSeconds >= GLOVE_CALIBRATION_TRIGGER_SECOND
}

export function calibrationCountdownLabel(remainingSeconds: number): string {
  return remainingSeconds <= 0 ? 'Done' : `${remainingSeconds}s`
}

export function getGloveCalibrationEndpoint(): string {
  return '/api/calibration/zero'
}

export function postGloveZeroCalibration(fetcher: Fetcher = fetch): Promise<CalibrationResponse> {
  return calibrateZero(fetcher)
}
