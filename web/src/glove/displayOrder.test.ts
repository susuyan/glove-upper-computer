import { describe, expect, it } from 'vitest'

import { DISPLAY_HANDS } from './live'

describe('DISPLAY_HANDS', () => {
  it('matches the first-person palms-up view (left hand rendered on screen-left)', () => {
    expect(DISPLAY_HANDS).toEqual(['left', 'right'])
  })
})
