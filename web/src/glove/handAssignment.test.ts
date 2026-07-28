import { describe, expect, it } from 'vitest'

import { HAND_RENDER_SWAP_STORAGE_KEY, loadHandRenderSwap, saveHandRenderSwap, swapHandValues } from './handAssignment'

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  }
}

describe('swapHandValues', () => {
  it('swaps the two physical sources assigned to the rendered hands', () => {
    const sources = { left: 'left-port', right: 'right-port' }
    expect(swapHandValues(sources)).toEqual({
      left: 'right-port',
      right: 'left-port',
    })
    expect(swapHandValues(sources)).toBe(swapHandValues(sources))
  })
})

describe('hand render swap storage', () => {
  it('defaults off and persists the operator setting', () => {
    const storage = memoryStorage()
    expect(loadHandRenderSwap(storage)).toBe(false)

    saveHandRenderSwap(true, storage)
    expect(loadHandRenderSwap(storage)).toBe(true)
    expect(loadHandRenderSwap(memoryStorage({ [HAND_RENDER_SWAP_STORAGE_KEY]: 'false' }))).toBe(false)
  })
})
