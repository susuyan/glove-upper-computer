import { renderToStaticMarkup } from 'react-dom/server'
import { RotateCcw } from 'lucide-react'
import { describe, expect, it } from 'vitest'

import { PanelIconButton } from './PanelIconButton'

describe('PanelIconButton', () => {
  it('renders an icon-only button with a matching accessible label and tooltip', () => {
    const html = renderToStaticMarkup(
      <PanelIconButton icon={RotateCcw} label="Reset Camera / 重置相机" aria-pressed disabled />,
    )

    expect(html).toContain('aria-label="Reset Camera / 重置相机"')
    expect(html).toContain('title="Reset Camera / 重置相机"')
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('disabled=""')
    expect(html).toContain('<svg')
    expect(html).not.toContain('>Reset Camera / 重置相机<')
  })
})
