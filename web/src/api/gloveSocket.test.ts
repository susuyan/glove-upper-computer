import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { gloveWebSocketUrl } from './gloveSocket'
import { useGloveStream } from '../glove/useGloveStream'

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
