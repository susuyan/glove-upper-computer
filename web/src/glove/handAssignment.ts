import type { Hand } from './live'

export const HAND_RENDER_SWAP_STORAGE_KEY = 'haptics.hand-render-swap.v1'

const swappedValuesCache = new WeakMap<object, object>()

export function swapHandValues<T>(values: Record<Hand, T>): Record<Hand, T> {
  const cached = swappedValuesCache.get(values)
  if (cached) return cached as Record<Hand, T>
  const swapped = { left: values.right, right: values.left }
  swappedValuesCache.set(values, swapped)
  return swapped
}

export function loadHandRenderSwap(storage: Pick<Storage, 'getItem'> | null = defaultStorage()): boolean {
  return storage?.getItem(HAND_RENDER_SWAP_STORAGE_KEY) === 'true'
}

export function saveHandRenderSwap(
  swapped: boolean,
  storage: Pick<Storage, 'setItem'> | null = defaultStorage(),
): void {
  storage?.setItem(HAND_RENDER_SWAP_STORAGE_KEY, String(swapped))
}

function defaultStorage(): Storage | null {
  return typeof localStorage === 'undefined' ? null : localStorage
}
