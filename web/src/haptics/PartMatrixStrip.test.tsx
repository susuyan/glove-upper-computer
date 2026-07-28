import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createEmptyLive } from '../glove/live'
import { PartMatrixStrip } from './PartMatrixStrip'

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('PartMatrixStrip accessibility', () => {
  it('names interactive matrices and supports arrow navigation plus Enter', () => {
    const onCellClick = vi.fn()
    render(<PartMatrixStrip title="Left hand" live={createEmptyLive()} onCellClick={onCellClick} />)
    const thumb = screen.getByRole('button', { name: /Left hand Thumb tactile matrix/ })

    expect(thumb.getAttribute('tabindex')).toBe('0')
    fireEvent.keyDown(thumb, { key: 'ArrowRight' })
    fireEvent.keyDown(thumb, { key: 'ArrowDown' })
    expect(thumb.getAttribute('aria-label')).toContain('row 2, column 2')
    fireEvent.keyDown(thumb, { key: 'Enter' })

    expect(onCellClick).toHaveBeenCalledWith('thumb', 1, 1)
  })

  it('does not present read-only matrices as buttons', () => {
    render(<PartMatrixStrip title="Right hand" live={createEmptyLive()} />)

    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByRole('img', { name: 'Right hand Thumb tactile matrix' })).toBeTruthy()
  })

  it('redraws a visible highlight at the keyboard-selected cell', () => {
    const strokeRect = vi.fn()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillRect: vi.fn(),
      strokeRect,
    } as unknown as CanvasRenderingContext2D)
    render(<PartMatrixStrip title="Left hand" live={createEmptyLive()} onCellClick={vi.fn()} />)
    const thumb = screen.getByRole('button', { name: /Left hand Thumb tactile matrix/ })
    expect(strokeRect).toHaveBeenCalledWith(0.5, 0.5, 6, 6)
    strokeRect.mockClear()

    fireEvent.keyDown(thumb, { key: 'ArrowRight' })

    expect(strokeRect).toHaveBeenCalledWith(8.5, 0.5, 6, 6)
  })
})
