import { useEffect, useRef } from 'react'
import type { MouseEvent } from 'react'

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
      const drawKey = `${live.revision}|${overlay?.revision ?? ''}|${focusKey}`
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
          }
        }
      })
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [live, hand, calibration])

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
            onClick={handleCellClick(spec)}
          />
          <figcaption>{spec.label}</figcaption>
        </figure>
      ))}
    </div>
  )
}
