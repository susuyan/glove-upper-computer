export interface CalibrationWindowPosition {
  x: number
  y: number
}

export const CALIBRATION_WINDOW_POSITION_STORAGE_KEY =
  'glove-upper-computer.calibration-window-position.v1'

export function moveCalibrationWindow(
  startPosition: CalibrationWindowPosition,
  startPointer: CalibrationWindowPosition,
  currentPointer: CalibrationWindowPosition,
): CalibrationWindowPosition {
  return {
    x: startPosition.x + currentPointer.x - startPointer.x,
    y: startPosition.y + currentPointer.y - startPointer.y,
  }
}

export function loadCalibrationWindowPosition(
  storage: Pick<Storage, 'getItem'> | null = defaultStorage(),
): CalibrationWindowPosition {
  try {
    const raw = storage?.getItem(CALIBRATION_WINDOW_POSITION_STORAGE_KEY)
    if (!raw) return { x: 0, y: 0 }
    const parsed = JSON.parse(raw) as Partial<CalibrationWindowPosition>
    const x = Number(parsed.x)
    const y = Number(parsed.y)
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : { x: 0, y: 0 }
  } catch {
    return { x: 0, y: 0 }
  }
}

export function saveCalibrationWindowPosition(
  position: CalibrationWindowPosition,
  storage: Pick<Storage, 'setItem'> | null = defaultStorage(),
): void {
  try {
    storage?.setItem(CALIBRATION_WINDOW_POSITION_STORAGE_KEY, JSON.stringify(position))
  } catch {
    // Position persistence is optional; dragging must remain usable.
  }
}

function defaultStorage(): Storage | null {
  return typeof localStorage === 'undefined' ? null : localStorage
}
