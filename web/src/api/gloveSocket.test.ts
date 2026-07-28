import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { gloveWebSocketUrl } from './gloveSocket'
import { useGloveStream } from '../glove/useGloveStream'
import { crc16 } from '../glove/protocol'

class FakeWebSocket {
  static instances: FakeWebSocket[] = []

  readonly url: string
  binaryType = ''
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onopen: (() => void) | null = null

  constructor(url: string) {
    this.url = url
    FakeWebSocket.instances.push(this)
  }

  close() {
    this.onclose?.()
  }

  open() {
    this.onopen?.()
  }

  message(data: Uint8Array) {
    this.onmessage?.(new MessageEvent('message', { data: data.buffer }))
  }
}

function thumbFrame(value: number): Uint8Array {
  const payload = Uint8Array.from([0x11, 0x01, 0x06, 0x04, ...Array(24).fill(value)])
  const crc = crc16(payload)
  return Uint8Array.from([
    0x3c, 0x3c, 0x02, 0x00, payload.length, 0x00,
    ...payload,
    crc & 0xff, crc >>> 8,
    0x3e, 0x3e,
  ])
}

afterEach(() => {
  vi.useRealTimers()
  FakeWebSocket.instances = []
  vi.unstubAllGlobals()
})

describe('gloveWebSocketUrl', () => {
  it('uses ws on an HTTP origin', () => {
    expect(gloveWebSocketUrl({ protocol: 'http:', host: 'capture.local:18780' } as Location))
      .toBe('ws://capture.local:18780/ws/gloves')
  })

  it('uses wss on an HTTPS origin', () => {
    expect(gloveWebSocketUrl({ protocol: 'https:', host: 'capture.example.com' } as Location))
      .toBe('wss://capture.example.com/ws/gloves')
  })
})

describe('useGloveStream', () => {
  it('routes interleaved split frames to independent live hand decoders without rerendering', () => {
    vi.stubGlobal('WebSocket', FakeWebSocket)
    let renders = 0
    const { result, unmount } = renderHook(() => {
      renders++
      return useGloveStream('ws://capture.local/ws/gloves')
    })
    const socket = FakeWebSocket.instances[0]
    const rightFrame = thumbFrame(17)
    const leftFrame = thumbFrame(231)

    act(() => socket.open())
    const rendersBeforeFrames = renders
    act(() => {
      socket.message(Uint8Array.from([0x00, ...rightFrame.slice(0, 15)]))
      socket.message(Uint8Array.from([0x01, ...leftFrame]))
      socket.message(Uint8Array.from([0x00, ...rightFrame.slice(15)]))
    })

    expect(result.current.lives.right.parts.thumb[0]).toBe(17)
    expect(result.current.lives.left.parts.thumb[0]).toBe(231)
    expect(result.current.lives.right.revision).toBe(1)
    expect(result.current.lives.left.revision).toBe(1)
    expect(renders).toBe(rendersBeforeFrames)

    unmount()
  })

  it('clears the badge immediately on close and reconnects after two seconds', () => {
    vi.useFakeTimers()
    vi.stubGlobal('WebSocket', FakeWebSocket)

    const { result, unmount } = renderHook(() => useGloveStream('ws://capture.local/ws/gloves'))
    const first = FakeWebSocket.instances[0]
    expect(result.current.socketState).toBe('connecting')
    expect(first.binaryType).toBe('arraybuffer')

    act(() => first.open())
    expect(result.current.socketState).toBe('online')

    act(() => first.close())
    expect(result.current.socketState).toBe('offline')
    expect(result.current.badge.connected).toBe(false)

    act(() => vi.advanceTimersByTime(1_999))
    expect(FakeWebSocket.instances).toHaveLength(1)
    act(() => vi.advanceTimersByTime(1))
    expect(FakeWebSocket.instances).toHaveLength(2)
    expect(result.current.socketState).toBe('connecting')

    unmount()
  })
})
