import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { CalibrationDialog } from './CalibrationDialog'
import type { CalibrationState } from './CalibrationDialog'

afterEach(cleanup)

describe('CalibrationDialog', () => {
  it('moves focus inside, cancels on Escape, and restores the opener', () => {
    function Harness() {
      const [state, setState] = useState<CalibrationState>({ phase: 'idle' })
      return (
        <>
          <button type="button" onClick={() => setState({ phase: 'confirm' })}>Open calibration</button>
          <CalibrationDialog
            state={state}
            onConfirm={() => undefined}
            onCancel={() => setState({ phase: 'idle' })}
          />
        </>
      )
    }
    render(<Harness />)
    const opener = screen.getByRole('button', { name: 'Open calibration' })
    opener.focus()
    fireEvent.click(opener)

    const dialog = screen.getByRole('dialog')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.keyDown(dialog, { key: 'Escape' })

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })
})
