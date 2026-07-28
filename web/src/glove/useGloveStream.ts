import { useEffect, useRef, useState } from 'react'

import { createEmptyLives } from './live'
import type { GloveBadge, GloveLive, Hand } from './live'
import { GloveStreamDecoder } from './protocol'

export { DISPLAY_HANDS, HANDS } from './live'
export type { GloveBadge, GloveLive, Hand, HandBadge } from './live'

export type SocketState = 'connecting' | 'online' | 'offline'

const HAND_BY_PREFIX: Record<number, Hand> = { 0x00: 'right', 0x01: 'left' }

const EMPTY_BADGE: GloveBadge = {
  connected: false,
  kibps: 0,
  hands: {
    right: { online: false, cycleHz: 0, crcErrors: 0, crcDelta: 0 },
    left: { online: false, cycleHz: 0, crcErrors: 0, crcDelta: 0 },
  },
}

/**
 * Keeps live frames mutable at wire rate; React state is limited to lifecycle
 * changes and the once-per-second status badge.
 */
export function useGloveStream(url: string): {
  lives: Record<Hand, GloveLive>
  badge: GloveBadge
  socketState: SocketState
} {
  const livesRef = useRef<Record<Hand, GloveLive>>(null!)
  if (livesRef.current === null) {
    livesRef.current = createEmptyLives()
  }
  const [badge, setBadge] = useState<GloveBadge>(EMPTY_BADGE)
  const [socketState, setSocketState] = useState<SocketState>('connecting')

  useEffect(() => {
    const lives = livesRef.current
    const decoders: Record<Hand, GloveStreamDecoder> = {
      right: new GloveStreamDecoder(),
      left: new GloveStreamDecoder(),
    }
    let ws: WebSocket | null = null
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined
    let disposed = false
    let connected = false

    const connect = () => {
      if (disposed) return
      setSocketState('connecting')
      ws = new WebSocket(url)
      ws.binaryType = 'arraybuffer'
      ws.onopen = () => {
        if (disposed) return
        connected = true
        setSocketState('online')
      }
      ws.onmessage = (event) => {
        const data = new Uint8Array(event.data)
        if (data.length < 2) return
        const hand = HAND_BY_PREFIX[data[0]]
        if (!hand) return
        const live = lives[hand]
        const frames = decoders[hand].push(data.subarray(1))
        for (const frame of frames) {
          live.parts[frame.part].set(frame.values)
          if (frame.part === 'palm') live.cycles++
        }
        if (frames.length > 0) {
          live.lastFrameAt = performance.now()
          live.revision++
        }
      }
      ws.onclose = () => {
        if (disposed) return
        connected = false
        setSocketState('offline')
        setBadge((previous) => ({
          ...previous,
          connected: false,
          hands: {
            right: { ...previous.hands.right, online: false },
            left: { ...previous.hands.left, online: false },
          },
        }))
        reconnectTimer = setTimeout(connect, 2000)
      }
      ws.onerror = () => ws?.close()
    }
    connect()

    const previousCycles: Record<Hand, number> = { right: 0, left: 0 }
    const previousCrcErrors: Record<Hand, number> = { right: 0, left: 0 }
    let previousBytes = 0
    const interval = setInterval(() => {
      const now = performance.now()
      const totalBytes = decoders.right.stats.bytes + decoders.left.stats.bytes
      setBadge({
        connected,
        kibps: (totalBytes - previousBytes) / 1024,
        hands: {
          right: {
            online: connected && now - lives.right.lastFrameAt < 1500,
            cycleHz: lives.right.cycles - previousCycles.right,
            crcErrors: decoders.right.stats.crcErrors,
            crcDelta: decoders.right.stats.crcErrors - previousCrcErrors.right,
          },
          left: {
            online: connected && now - lives.left.lastFrameAt < 1500,
            cycleHz: lives.left.cycles - previousCycles.left,
            crcErrors: decoders.left.stats.crcErrors,
            crcDelta: decoders.left.stats.crcErrors - previousCrcErrors.left,
          },
        },
      })
      previousCycles.right = lives.right.cycles
      previousCycles.left = lives.left.cycles
      previousCrcErrors.right = decoders.right.stats.crcErrors
      previousCrcErrors.left = decoders.left.stats.crcErrors
      previousBytes = totalBytes
    }, 1000)

    return () => {
      disposed = true
      clearInterval(interval)
      clearTimeout(reconnectTimer)
      ws?.close()
    }
  }, [url])

  return { lives: livesRef.current, badge, socketState }
}
