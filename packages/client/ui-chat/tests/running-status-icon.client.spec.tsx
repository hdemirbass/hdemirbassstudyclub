// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { RunningStatusIcon } from '../src/client/chat/RunningStatusIcon.tsx'

afterEach(cleanup)

describe('RunningStatusIcon', () => {
  it('renders one flat monochrome spark with no whale artwork, mask seat, or animation', () => {
    const view = render(<RunningStatusIcon />)
    const icon = view.container.firstElementChild!
    expect(icon.tagName).toBe('SPAN')
    expect(icon.getAttribute('aria-hidden')).toBe('true')
    expect(icon.children).toHaveLength(1)
    const svg = icon.querySelector('svg')!
    expect(svg.getAttribute('viewBox')).toBe('0 0 16 16')
    expect(svg.getAttribute('fill')).toBe('none')
    expect(svg.querySelectorAll('path')).toHaveLength(1)
    const path = svg.querySelector('path')!
    // The spark outline — explicitly not the retired whale silhouette path.
    expect(path.getAttribute('d')).toBe('M8 1.8 L9.9 6.1 L14.2 8 L9.9 9.9 L8 14.2 L6.1 9.9 L1.8 8 L6.1 6.1 Z')
    expect(path.getAttribute('stroke')).toBe('currentColor')
    expect(view.container.querySelector('animate')).toBeNull()
    expect(view.container.querySelector('[style]')).toBeNull()
    expect(view.container.querySelector('span span')).toBeNull()
  })

  it('ships no whale asset or mask styling in the Chat view stylesheet', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../src/client/chat/ChatView.module.css'), 'utf8')
    expect(css).not.toContain('running-whale')
    expect(css).not.toContain('runningWhale')
    expect(css).not.toContain('mask-image')
  })
})
