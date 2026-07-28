export type Hand = 'left' | 'right'
export type HandState = 'unmapped' | 'connecting' | 'online' | 'disconnected' | 'error'

export interface PortIdentity {
  path: string
  vid: number | null
  pid: number | null
  serial_number: string | null
  location: string | null
  manufacturer: string | null
  product: string | null
  description: string
}

export interface DeviceMapping {
  left: PortIdentity | null
  right: PortIdentity | null
}

export interface HandRuntimeState {
  hand: Hand
  state: HandState
  active_path: string | null
  bytes_per_second: number
  reconnect_count: number
  last_byte_time_ns: number | null
  error: string | null
}

export interface DevicesResponse {
  ports: PortIdentity[]
  mapping: DeviceMapping
  hands: Record<Hand, HandRuntimeState>
}

export type CalibrationHandResult =
  | { ok: true, bytes: number, error?: never }
  | { ok: false, error: string, bytes?: never }
  | { ok: false, bytes: number, error?: never }

export interface CalibrationResponse {
  ok: boolean
  hands: Partial<Record<Hand, CalibrationHandResult>>
}

export type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNullableString(value: unknown): value is string | null {
  return typeof value === 'string' || value === null
}

function isNullableNumber(value: unknown): value is number | null {
  return typeof value === 'number' || value === null
}

function isHandState(value: unknown): value is HandState {
  return value === 'unmapped'
    || value === 'connecting'
    || value === 'online'
    || value === 'disconnected'
    || value === 'error'
}

function isHand(value: string): value is Hand {
  return value === 'left' || value === 'right'
}

function isNonNegativeFiniteInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 0
}

function parsePortIdentity(value: unknown): PortIdentity | null {
  if (!isRecord(value)
    || typeof value.path !== 'string'
    || !isNullableNumber(value.vid)
    || !isNullableNumber(value.pid)
    || !isNullableString(value.serial_number)
    || !isNullableString(value.location)
    || !isNullableString(value.manufacturer)
    || !isNullableString(value.product)
    || typeof value.description !== 'string') {
    return null
  }
  return {
    path: value.path,
    vid: value.vid,
    pid: value.pid,
    serial_number: value.serial_number,
    location: value.location,
    manufacturer: value.manufacturer,
    product: value.product,
    description: value.description,
  }
}

function parseMapping(value: unknown): DeviceMapping | null {
  if (!isRecord(value)) return null
  const left = value.left === null ? null : parsePortIdentity(value.left)
  const right = value.right === null ? null : parsePortIdentity(value.right)
  if (left === null && value.left !== null) return null
  if (right === null && value.right !== null) return null
  return { left, right }
}

function parseHandRuntimeState(value: unknown, hand: Hand): HandRuntimeState | null {
  if (!isRecord(value)
    || value.hand !== hand
    || !isHandState(value.state)
    || !isNullableString(value.active_path)
    || typeof value.bytes_per_second !== 'number'
    || typeof value.reconnect_count !== 'number'
    || !isNullableNumber(value.last_byte_time_ns)
    || !isNullableString(value.error)) {
    return null
  }
  return {
    hand,
    state: value.state,
    active_path: value.active_path,
    bytes_per_second: value.bytes_per_second,
    reconnect_count: value.reconnect_count,
    last_byte_time_ns: value.last_byte_time_ns,
    error: value.error,
  }
}

function parseDevicesResponse(value: unknown): DevicesResponse | null {
  if (!isRecord(value) || !Array.isArray(value.ports)) return null
  const ports: PortIdentity[] = []
  for (const portValue of value.ports) {
    const port = parsePortIdentity(portValue)
    if (port === null) return null
    ports.push(port)
  }
  const mapping = parseMapping(value.mapping)
  if (mapping === null || !isRecord(value.hands)) return null

  const left = parseHandRuntimeState(value.hands.left, 'left')
  const right = parseHandRuntimeState(value.hands.right, 'right')
  if (left === null || right === null) return null
  return { ports, mapping, hands: { left, right } }
}

function parseCalibrationResponse(value: unknown, status: 200 | 207): CalibrationResponse | null {
  if (!isRecord(value) || typeof value.ok !== 'boolean' || !isRecord(value.hands)) return null
  const entries = Object.entries(value.hands)
  if (entries.length === 0) return null

  const hands: Partial<Record<Hand, CalibrationHandResult>> = {}
  let hasFailure = false
  let hasSuccess = false
  for (const [handName, result] of entries) {
    if (!isHand(handName) || !isRecord(result) || typeof result.ok !== 'boolean') return null

    const bytes = result.bytes
    const error = result.error
    if (result.ok) {
      if (!isNonNegativeFiniteInteger(bytes) || error !== undefined) return null
      hands[handName] = { ok: true, bytes }
      hasSuccess = true
      continue
    }

    hasFailure = true
    if (bytes !== undefined) {
      if (!isNonNegativeFiniteInteger(bytes) || error !== undefined) return null
      hands[handName] = { ok: false, bytes }
      continue
    }
    if (typeof error !== 'string' || error.trim().length === 0) return null
    hands[handName] = {
      ok: false,
      error,
    }
  }

  if (status === 200 && (!value.ok || hasFailure)) return null
  if (status === 207 && (value.ok || !hasSuccess || !hasFailure)) return null
  return { ok: value.ok, hands }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

async function readDevices(response: Response): Promise<DevicesResponse> {
  const result = parseDevicesResponse(await readJson(response))
  if (result === null) throw new Error('Invalid devices response')
  return result
}

export async function loadDevices(fetcher: Fetcher = fetch): Promise<DevicesResponse> {
  const response = await fetcher('/api/devices', undefined)
  if (!response.ok) throw new Error('Failed to load devices')
  return readDevices(response)
}

export async function saveDeviceMapping(
  mapping: DeviceMapping,
  fetcher: Fetcher = fetch,
): Promise<DevicesResponse> {
  const response = await fetcher('/api/devices/mapping', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-glove-control': '1' },
    body: JSON.stringify(mapping),
  })
  if (!response.ok) throw new Error('Failed to save device mapping')
  return readDevices(response)
}

export async function calibrateZero(fetcher: Fetcher = fetch): Promise<CalibrationResponse> {
  const response = await fetcher('/api/calibration/zero', {
    method: 'POST',
    headers: { 'x-glove-control': '1' },
  })
  const status = response.status
  if (status === 409) throw new Error('Calibration failed')
  if (status !== 200 && status !== 207) throw new Error('Calibration failed')
  const result = parseCalibrationResponse(await readJson(response), status)
  if (result === null) throw new Error('Invalid calibration response')
  return result
}
