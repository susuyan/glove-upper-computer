import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { defaultCalibration } from '../glove/calibration'
import { createEmptyLives } from '../glove/live'
import { createInjectionOverlays } from '../glove/overlay'
import { AlignmentPanel } from './AlignmentPanel'

vi.mock('./PartMatrixStrip', () => ({
  PartMatrixStrip: ({ title }: { title: string }) => <output>{title} matrix</output>,
}))

function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() { return values.size },
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => void values.delete(key),
    setItem: (key: string, value: string) => void values.set(key, value),
  }
}

function renderAlignment(onPositionChange = vi.fn()) {
  const result = render(
    <AlignmentPanel
      lives={createEmptyLives()}
      calibration={defaultCalibration()}
      mutateCalibration={vi.fn()}
      focus={null}
      overlays={createInjectionOverlays()}
      position={{ x: 0, y: 0 }}
      onPositionChange={onPositionChange}
      onClose={vi.fn()}
    />,
  )
  return { ...result, onPositionChange }
}

function beginDrag() {
  fireEvent.pointerDown(screen.getByLabelText('Move alignment window'), {
    button: 0,
    clientX: 10,
    clientY: 20,
  })
}

beforeEach(() => {
  vi.stubGlobal('PointerEvent', MouseEvent)
  vi.stubGlobal('localStorage', memoryStorage())
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('AlignmentPanel drag lifecycle', () => {
  it('stops updating position after pointer cancellation', () => {
    const { onPositionChange } = renderAlignment()
    beginDrag()
    fireEvent.pointerMove(window, { clientX: 30, clientY: 45 })
    expect(onPositionChange).toHaveBeenCalledOnce()

    fireEvent.pointerCancel(window)
    fireEvent.pointerMove(window, { clientX: 50, clientY: 65 })

    expect(onPositionChange).toHaveBeenCalledOnce()
    fireEvent.pointerUp(window)
  })

  it('removes active drag listeners when the panel unmounts', () => {
    const { onPositionChange, unmount } = renderAlignment()
    beginDrag()
    unmount()

    fireEvent.pointerMove(window, { clientX: 30, clientY: 45 })

    expect(onPositionChange).not.toHaveBeenCalled()
    fireEvent.pointerUp(window)
  })

  it('detaches drag listeners even when saving the final position fails', () => {
    let shouldThrow = true
    const storage = memoryStorage()
    storage.setItem = () => {
      if (shouldThrow) throw new Error('storage unavailable')
    }
    vi.stubGlobal('localStorage', storage)
    const { onPositionChange } = renderAlignment()
    beginDrag()
    fireEvent.pointerMove(window, { clientX: 30, clientY: 45 })
    expect(onPositionChange).toHaveBeenCalledOnce()

    expect(() => fireEvent.pointerUp(window)).not.toThrow()
    fireEvent.pointerMove(window, { clientX: 50, clientY: 65 })

    expect(onPositionChange).toHaveBeenCalledOnce()
    shouldThrow = false
    fireEvent.pointerUp(window)
  })

  it('moves focus inside, closes with Escape, and restores the opener', () => {
    function Harness() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Open alignment</button>
          {open ? (
            <AlignmentPanel
              lives={createEmptyLives()}
              calibration={defaultCalibration()}
              mutateCalibration={vi.fn()}
              focus={null}
              overlays={createInjectionOverlays()}
              position={{ x: 0, y: 0 }}
              onPositionChange={vi.fn()}
              onClose={() => setOpen(false)}
            />
          ) : null}
        </>
      )
    }
    render(<Harness />)
    const opener = screen.getByRole('button', { name: 'Open alignment' })
    opener.focus()
    fireEvent.click(opener)

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close alignment' }))
    fireEvent.keyDown(screen.getByLabelText('Alignment controls'), { key: 'Escape' })

    expect(screen.queryByLabelText('Alignment controls')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })
})
