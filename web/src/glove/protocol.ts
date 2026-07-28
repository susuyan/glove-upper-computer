// Haptic glove serial protocol (整理版 V1.0) stream decoder.
//
// Frame layout:
//   3C 3C | CHANNEL | FLAGS | LEN_L LEN_H | PAYLOAD... | CRC_L CRC_H | 3E 3E
//
// CRC16-Modbus (poly 0xA001, init 0x0000) computed over PAYLOAD only.
// DATA payload (CHANNEL=0x02): part_id, format, rows, cols, data[rows*cols].
// Sensor bytes arrive column-major (x outer, y inner); we re-order to
// row-major values[y * cols + x].

export const GLOVE_PARTS = [
  { key: 'thumb', partNibble: 0x1, rows: 6, cols: 4, label: 'Thumb' },
  { key: 'index', partNibble: 0x2, rows: 5, cols: 4, label: 'Index' },
  { key: 'middle', partNibble: 0x3, rows: 5, cols: 4, label: 'Middle' },
  { key: 'ring', partNibble: 0x4, rows: 5, cols: 4, label: 'Ring' },
  { key: 'little', partNibble: 0x5, rows: 5, cols: 4, label: 'Little' },
  { key: 'palm', partNibble: 0x6, rows: 16, cols: 16, label: 'Palm' },
] as const

export type GlovePartKey = (typeof GLOVE_PARTS)[number]['key']
export type GlovePartSpec = (typeof GLOVE_PARTS)[number]

export const TOTAL_SENSORS = GLOVE_PARTS.reduce((s, p) => s + p.rows * p.cols, 0)

const PART_BY_NIBBLE = new Map<number, GlovePartSpec>(
  GLOVE_PARTS.map((p) => [p.partNibble, p]),
)

export function crc16(data: Uint8Array, start = 0, end = data.length): number {
  let crc = 0
  for (let i = start; i < end; i++) {
    crc ^= data[i]
    for (let b = 0; b < 8; b++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1
    }
  }
  return crc
}

export interface GlovePartFrame {
  part: GlovePartKey
  rows: number
  cols: number
  /** row-major, values[y * cols + x] */
  values: Uint8Array
}

export interface DecoderStats {
  frames: number
  crcErrors: number
  badFrames: number
  bytes: number
}

const HEAD = 0x3c
const TAIL = 0x3e
const HEADER_LEN = 6
const TRAILER_LEN = 4 // CRC_L CRC_H 3E 3E
const CH_DATA = 0x02
const MAX_PAYLOAD = 1024
const MAX_BUFFER = 64 * 1024

export class GloveStreamDecoder {
  readonly stats: DecoderStats = { frames: 0, crcErrors: 0, badFrames: 0, bytes: 0 }
  private buf: Uint8Array = new Uint8Array(0)

  push(chunk: Uint8Array): GlovePartFrame[] {
    this.stats.bytes += chunk.length
    if (this.buf.length === 0) {
      this.buf = chunk
    } else {
      const merged = new Uint8Array(this.buf.length + chunk.length)
      merged.set(this.buf)
      merged.set(chunk, this.buf.length)
      this.buf = merged
    }
    if (this.buf.length > MAX_BUFFER) {
      this.buf = this.buf.slice(this.buf.length - MAX_BUFFER)
    }

    const out: GlovePartFrame[] = []
    const buf = this.buf
    let i = 0
    while (true) {
      // hunt for frame head
      while (i + 1 < buf.length && !(buf[i] === HEAD && buf[i + 1] === HEAD)) i++
      if (i + HEADER_LEN > buf.length) break

      const len = buf[i + 4] | (buf[i + 5] << 8)
      if (len > MAX_PAYLOAD) {
        i += 1 // false sync; the real head may overlap, advance minimally
        continue
      }
      const total = HEADER_LEN + len + TRAILER_LEN
      if (i + total > buf.length) break // incomplete, wait for more bytes

      const tailOk = buf[i + total - 2] === TAIL && buf[i + total - 1] === TAIL
      if (!tailOk) {
        this.stats.badFrames++
        i += 1
        continue
      }
      const payloadStart = i + HEADER_LEN
      const crcInFrame = buf[payloadStart + len] | (buf[payloadStart + len + 1] << 8)
      if (crc16(buf, payloadStart, payloadStart + len) !== crcInFrame) {
        this.stats.crcErrors++
        i += total // boundary looked valid; skip the corrupt frame
        continue
      }

      if (buf[i + 2] === CH_DATA) {
        const frame = this.parseDataPayload(buf.subarray(payloadStart, payloadStart + len))
        if (frame) {
          this.stats.frames++
          out.push(frame)
        } else {
          this.stats.badFrames++
        }
      }
      i += total
    }
    this.buf = buf.slice(i)
    return out
  }

  private parseDataPayload(payload: Uint8Array): GlovePartFrame | null {
    if (payload.length < 4) return null
    const partId = payload[0]
    const spec = PART_BY_NIBBLE.get(partId >> 4)
    if (!spec || (partId & 0x0f) !== 0x01) return null
    const rows = payload[2]
    const cols = payload[3]
    if (rows !== spec.rows || cols !== spec.cols) return null
    if (payload.length !== 4 + rows * cols) return null

    // column-major (x outer, y inner) -> row-major
    const values = new Uint8Array(rows * cols)
    let idx = 4
    for (let x = 0; x < cols; x++) {
      for (let y = 0; y < rows; y++) {
        values[y * cols + x] = payload[idx++]
      }
    }
    return { part: spec.key, rows, cols, values }
  }
}
