import { describe, expect, it, vi } from 'vitest'

import {
  GLOVE_CALIBRATION_CONFIRM_MESSAGE,
  GLOVE_CALIBRATION_TOTAL_SECONDS,
  calibrationCountdownLabel,
  getGloveCalibrationEndpoint,
  postGloveZeroCalibration,
  shouldSendGloveCalibration,
} from './gloveCalibration'

describe('glove calibration control', () => {
  it('keeps the operator confirmation copy and total hold time explicit', () => {
    expect(GLOVE_CALIBRATION_TOTAL_SECONDS).toBe(10)
    expect(GLOVE_CALIBRATION_CONFIRM_MESSAGE).toContain('请确定手套已完成穿戴')
    expect(GLOVE_CALIBRATION_CONFIRM_MESSAGE).toContain('保持动作10秒')
  })

  it('triggers the firmware zero calibration at 8 seconds', () => {
    expect(shouldSendGloveCalibration(7, false)).toBe(false)
    expect(shouldSendGloveCalibration(8, false)).toBe(true)
    expect(shouldSendGloveCalibration(9, true)).toBe(false)
  })

  it('formats countdown labels for the live overlay', () => {
    expect(calibrationCountdownLabel(10)).toBe('10s')
    expect(calibrationCountdownLabel(0)).toBe('Done')
  })

  it('posts the same-origin calibration endpoint', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      hands: {
        left: { ok: true, bytes: 4 },
        right: { ok: true, bytes: 4 },
      },
    }), { status: 200 }))

    const result = await postGloveZeroCalibration(fetcher)

    expect(getGloveCalibrationEndpoint()).toBe('/api/calibration/zero')
    expect(fetcher).toHaveBeenCalledWith('/api/calibration/zero', {
      method: 'POST',
      headers: { 'x-glove-control': '1' },
    })
    expect(result.ok).toBe(true)
  })

  it('preserves per-hand detail for a 207 partial response', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      ok: false,
      hands: {
        left: { ok: true, bytes: 4 },
        right: { ok: false, error: 'offline' },
      },
    }), { status: 207 }))

    await expect(postGloveZeroCalibration(fetcher)).resolves.toEqual({
      ok: false,
      hands: {
        left: { ok: true, bytes: 4 },
        right: { ok: false, error: 'offline' },
      },
    })
  })
})
