import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'

import { heatCss } from '../glove/colormap'
import type { HandCalibration } from '../glove/calibration'
import type { Hand } from '../glove/live'
import { GLOVE_PARTS } from '../glove/protocol'
import type { GlovePartKey, GlovePartSpec } from '../glove/protocol'
import type { GloveLive } from '../glove/useGloveStream'
import { sampleBinding } from '../glove/binding'
import { cellFromCanvasPoint, dominantTaxel } from './hapticsInspect'
import type { TaxelInspect } from './hapticsInspect'
import { matrixCellBinding } from './matrixDisplay'

const CELL = 8 // px per sensor cell
const FOCUS_COLOR = '#ffffff'
const INJECT_COLOR = '#22d3ee'
const KEYBOARD_COLOR = '#facc15'

interface Props {
  title: string
  live: GloveLive
  /** cell currently inspected on the hand model (this hand only) */
  focus?: TaxelInspect | null
  /** calibration injection overlay for this hand; lit cells get a marker */
  injected?: GloveLive
  /** Applies the same physical-to-visual mapping as the 3D hand model. */
  hand?: Hand
  calibration?: HandCalibration
  /** present in calibration mode: clicking a cell toggles its injection */
  onCellClick?: (part: GlovePartKey, row: number, col: number) => void
}

/** Raw per-part matrices, useful to verify decode orientation at a glance. */
export function PartMatrixStrip({ title, live, focus, injected, hand, calibration, onCellClick }: Props) {
  const canvasRefs = useRef<(HTMLCanvasElement | null)[]>([])
  const focusRef = useRef(focus)
  focusRef.current = focus
  const injectedRef = useRef(injected)
  injectedRef.current = injected
  const [keyboardCells, setKeyboardCells] = useState<
    Partial<Record<GlovePartKey, { row: number; col: number }>>
  >({})
  const keyboardKey = GLOVE_PARTS.map((part) => {
    const cell = keyboardCells[part.key] ?? { row: 0, col: 0 }
    return `${part.key}:${cell.row}:${cell.col}`
  }).join('|')
  const interactive = onCellClick !== undefined

  useEffect(() => {
    let raf = 0
    let lastDrawKey = ''
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const currentFocus = focusRef.current
      const overlay = injectedRef.current
      const focusKey = currentFocus
        ? `${currentFocus.part}:${currentFocus.row}:${currentFocus.col}`
        : ''
      const drawKey = `${live.revision}|${overlay?.revision ?? ''}|${focusKey}|${keyboardKey}`
      if (drawKey === lastDrawKey) return
      lastDrawKey = drawKey
      GLOVE_PARTS.forEach((spec, idx) => {
        const canvas = canvasRefs.current[idx]
        const ctx = canvas?.getContext('2d')
        if (!canvas || !ctx) return
        const values = live.parts[spec.key]
        const injectedValues = overlay?.parts[spec.key]
        for (let y = 0; y < spec.rows; y++) {
          for (let x = 0; x < spec.cols; x++) {
            const binding = hand && calibration ? matrixCellBinding(spec.key, y, x, hand, calibration) : null
            const taxel = binding ? dominantTaxel(binding) : { row: y, col: x }
            const value = binding ? sampleBinding(values, binding) : values[y * spec.cols + x]
            ctx.fillStyle = heatCss(value)
            ctx.fillRect(x * CELL, y * CELL, CELL - 1, CELL - 1)
            if (injectedValues && (binding ? sampleBinding(injectedValues, binding) : injectedValues[y * spec.cols + x]) > 0) {
              ctx.strokeStyle = INJECT_COLOR
              ctx.strokeRect(x * CELL + 0.5, y * CELL + 0.5, CELL - 2, CELL - 2)
            }
            if (currentFocus && currentFocus.part === spec.key && taxel.row === currentFocus.row && taxel.col === currentFocus.col) {
              ctx.strokeStyle = FOCUS_COLOR
              ctx.strokeRect(x * CELL + 0.5, y * CELL + 0.5, CELL - 2, CELL - 2)
            }
            const keyboardCell = keyboardCells[spec.key] ?? { row: 0, col: 0 }
            if (interactive && keyboardCell.row === y && keyboardCell.col === x) {
              ctx.strokeStyle = KEYBOARD_COLOR
              ctx.strokeRect(x * CELL + 0.5, y * CELL + 0.5, CELL - 2, CELL - 2)
            }
          }
        }
      })
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [live, hand, calibration, interactive, keyboardKey])

  const handleCellClick = (spec: GlovePartSpec) => (ev: MouseEvent<HTMLCanvasElement>) => {
    if (!onCellClick) return
    const rect = ev.currentTarget.getBoundingClientRect()
    const cell = cellFromCanvasPoint(
      (ev.clientX - rect.left) / rect.width,
      (ev.clientY - rect.top) / rect.height,
      spec,
    )
    if (!cell) return
    const taxel = hand && calibration
      ? dominantTaxel(matrixCellBinding(spec.key, cell.row, cell.col, hand, calibration))
      : cell
    onCellClick(spec.key, taxel.row, taxel.col)
  }

  const activateKeyboardCell = (spec: GlovePartSpec, row: number, col: number) => {
    if (!onCellClick) return
    const taxel = hand && calibration
      ? dominantTaxel(matrixCellBinding(spec.key, row, col, hand, calibration))
      : { row, col }
    onCellClick(spec.key, taxel.row, taxel.col)
  }

  const handleCellKeyDown = (spec: GlovePartSpec) => (event: KeyboardEvent<HTMLCanvasElement>) => {
    if (!onCellClick) return
    const current = keyboardCells[spec.key] ?? { row: 0, col: 0 }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      activateKeyboardCell(spec, current.row, current.col)
      return
    }
    const movement = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    }[event.key]
    if (!movement) return
    event.preventDefault()
    setKeyboardCells((cells) => ({
      ...cells,
      [spec.key]: {
        row: Math.max(0, Math.min(spec.rows - 1, current.row + movement[0])),
        col: Math.max(0, Math.min(spec.cols - 1, current.col + movement[1])),
      },
    }))
  }

  return (
    <div className="matrix-strip">
      <div className="matrix-hand-title">{title}</div>
      {GLOVE_PARTS.map((spec, idx) => (
        <figure key={spec.key} className="matrix-cell">
          <canvas
            ref={(el) => {
              canvasRefs.current[idx] = el
            }}
            width={spec.cols * CELL}
            height={spec.rows * CELL}
            className={onCellClick ? 'matrix-clickable' : undefined}
            role={onCellClick ? 'button' : 'img'}
            tabIndex={onCellClick ? 0 : undefined}
            aria-label={onCellClick
              ? `${title} ${spec.label} tactile matrix, row ${(keyboardCells[spec.key]?.row ?? 0) + 1}, column ${(keyboardCells[spec.key]?.col ?? 0) + 1}`
              : `${title} ${spec.label} tactile matrix`}
            onClick={handleCellClick(spec)}
            onKeyDown={handleCellKeyDown(spec)}
          />
          <figcaption>{spec.label}</figcaption>
        </figure>
      ))}
    </div>
  )
}
