import { describe, expect, it } from 'vitest'

import { GloveStreamDecoder, crc16 } from './protocol'

// Thumb example frame from 触觉手套协议.docx §6:
// part_id=0x11, rows=6, cols=4, data = 0x01..0x18, CRC=0xFE49
const THUMB_FRAME = Uint8Array.from([
  0x3c, 0x3c, 0x02, 0x00, 0x1c, 0x00,
  0x11, 0x01, 0x06, 0x04,
  0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c,
  0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18,
  0x49, 0xfe, 0x3e, 0x3e,
])

describe('crc16', () => {
  it('matches the reference vectors from the protocol doc', () => {
    expect(crc16(Uint8Array.from([0x01, 0x00]))).toBe(0x9001)
    expect(crc16(Uint8Array.from([0x01, 0x01]))).toBe(0x50c0)
    expect(crc16(Uint8Array.from([0x00]))).toBe(0x0000)
    expect(crc16(Uint8Array.from([0x01]))).toBe(0xc0c1)
  })
})

describe('GloveStreamDecoder', () => {
  it('decodes the documented thumb frame with column-major unpacking', () => {
    const dec = new GloveStreamDecoder()
    const frames = dec.push(THUMB_FRAME)
    expect(frames).toHaveLength(1)
    const f = frames[0]
    expect(f.part).toBe('thumb')
    expect(f.rows).toBe(6)
    expect(f.cols).toBe(4)
    // matrix[y][x]: column x=0 carries bytes 01..06, x=1 carries 07..0C ...
    expect(f.values[0 * 4 + 0]).toBe(0x01)
    expect(f.values[5 * 4 + 0]).toBe(0x06)
    expect(f.values[0 * 4 + 1]).toBe(0x07)
    expect(f.values[5 * 4 + 3]).toBe(0x18)
    expect(dec.stats.frames).toBe(1)
  })

  it('handles frames split across arbitrary chunk boundaries', () => {
    const dec = new GloveStreamDecoder()
    const all = [
      ...dec.push(THUMB_FRAME.slice(0, 5)),
      ...dec.push(THUMB_FRAME.slice(5, 21)),
      ...dec.push(THUMB_FRAME.slice(21)),
    ]
    expect(all).toHaveLength(1)
    expect(all[0].part).toBe('thumb')
  })

  it('resynchronizes after garbage bytes', () => {
    const dec = new GloveStreamDecoder()
    const noisy = new Uint8Array(7 + THUMB_FRAME.length)
    noisy.set([0x00, 0x3c, 0x12, 0xff, 0x3e, 0x3e, 0x3c])
    noisy.set(THUMB_FRAME, 7)
    const frames = dec.push(noisy)
    expect(frames).toHaveLength(1)
  })

  it('drops corrupt frames and counts CRC errors', () => {
    const bad = THUMB_FRAME.slice()
    bad[12] ^= 0xff // corrupt one sensor byte
    const dec = new GloveStreamDecoder()
    expect(dec.push(bad)).toHaveLength(0)
    expect(dec.stats.crcErrors).toBe(1)
    // stream recovers on the next good frame
    expect(dec.push(THUMB_FRAME)).toHaveLength(1)
  })
})
