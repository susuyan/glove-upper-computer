import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const hapticsCss = readFileSync(resolve('src/haptics/haptics.css'), 'utf8')

interface ContrastCase {
  name: string
  selector: string
  color: string
  foreground: string
  alpha?: number
  background: string
}

const cases: ContrastCase[] = [
  textCase('devices discovered', '.glove-dashboard-header small', 0.68, '#080b12'),
  textCase('3D fallback', '.live-preview-fallback span', 0.68, '#080b12'),
  textCase('bandwidth and Gain', '.glove-dashboard-status > header span,', 0.68, '#080b12'),
  textCase('hand labels', '.glove-dashboard-hand-statuses article > span', 0.68, '#080b12'),
  textCase('Peak values', '.glove-dashboard-hand-statuses small', 0.68, '#080b12'),
  textCase('color scale values', '.glove-dashboard-color-scale span', 0.68, '#080b12'),
  textCase('alignment handle', '.glove-alignment-drag-handle', 0.72, '#111725'),
  textCase('alignment options', '.glove-alignment-hand legend,', 0.68, '#111725'),
  textCase('matrix hand labels', '.matrix-hand-title', 0.68, '#111725'),
  textCase('matrix part labels', '.matrix-cell figcaption', 0.68, '#111725'),
  textCase('calibration status detail', '.glove-calibration-toast > span,', 0.68, '#111725'),
  textCase('device instructions', '.device-setup-header p', 0.68, '#111725'),
  textCase('device base state', '.device-state', 0.68, '#111725'),
  solidCase('device connecting state', '.device-state.connecting', '#827cff', '#111725'),
  textCase('active port path', '.device-hand-readout span', 0.78, '#111725'),
  textCase('port identity', '.device-port-details', 0.78, '#111725'),
  textCase('port identity labels', '.device-port-details dt', 0.68, '#111725'),
  textCase('touch confirmation hint', '.device-touch-hint', 0.68, '#111725'),
]

describe('haptics small-text contrast', () => {
  it.each(cases)('$name meets WCAG AA', ({ selector, color, foreground, alpha = 1, background }) => {
    expect(ruleBody(selector).replaceAll(' ', '')).toContain(`color:${color}`.replaceAll(' ', ''))
    expect(contrast(composite(foreground, background, alpha), background)).toBeGreaterThanOrEqual(4.5)
  })
})

function textCase(name: string, selector: string, alpha: number, background: string): ContrastCase {
  return {
    name,
    selector,
    color: `rgba(238, 241, 250, ${alpha})`,
    foreground: '#eef1fa',
    alpha,
    background,
  }
}

function solidCase(
  name: string,
  selector: string,
  foreground: string,
  background: string,
): ContrastCase {
  return { name, selector, color: foreground, foreground, background }
}

function ruleBody(selector: string): string {
  const start = hapticsCss.indexOf(selector)
  if (start < 0) throw new Error(`Missing selector: ${selector}`)
  const open = hapticsCss.indexOf('{', start)
  const close = hapticsCss.indexOf('}', open)
  return hapticsCss.slice(open + 1, close)
}

function composite(foreground: string, background: string, alpha: number): string {
  if (alpha === 1) return foreground
  const front = rgb(foreground)
  const back = rgb(background)
  return `#${front.map((channel, index) => (
    Math.round(channel * alpha + back[index] * (1 - alpha)).toString(16).padStart(2, '0')
  )).join('')}`
}

function contrast(foreground: string, background: string): number {
  const front = luminance(foreground)
  const back = luminance(background)
  return (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05)
}

function luminance(color: string): number {
  const [red, green, blue] = rgb(color).map((channel) => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

function rgb(color: string): [number, number, number] {
  const value = color.slice(1)
  return [0, 2, 4].map((offset) => Number.parseInt(value.slice(offset, offset + 2), 16)) as [
    number,
    number,
    number,
  ]
}
