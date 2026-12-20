/** macOS sidebar column material in windowed and fullscreen states, and the open drawer's transform. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('../src/client/AppFrame.module.css', import.meta.url)), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
const column = ":global([data-platform='darwin']) .frame:not([data-sidebar-drawer]) .sidebarCol"

/**
 * Read the first rule for an exact selector, independently of CSS-module names.
 * @param selector - Selector whose declarations are inspected.
 * @param declaration - Optional declaration fragment for selectors with multiple rules.
 * @returns Whitespace-normalized declarations, or undefined when absent.
 */
function rule(selector: string, declaration = ''): string | undefined {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(([, selectors = '', body = '']) => [selectors, body.trim().replace(/\s+/g, ' ')] as const)
    .find(([selectors, body]) => body.includes(declaration) && selectors.split(',').some(value => value.trim() === selector))?.[1]
}

describe('AppFrame.module.css', () => {
  it('paints a flat solid sidebar surface with one hairline on macOS', () => {
    const material = rule(column, 'background:')
    expect(material).toBe('background: var(--dsw-specific-sidebar-fill); border-right: 0.5px solid var(--dsw-alias-border-l1);')
    expect(rule('.sidebarCol')).toContain('background: var(--dsw-specific-sidebar-fill);')
    expect(rule('.sidebarCol')).toContain('border-right: 0.5px solid var(--dsw-alias-border-l1);')
  })

  it('keeps sidebar material free of decorative gradients and uses no positioned shadow layers', () => {
    expect(rule(column, 'background:')).not.toContain('linear-gradient')
    expect(rule(column, 'background:')).not.toMatch(/position|isolation|z-index/u)
    expect(css).not.toContain('.sidebarCol::before')
  })

  it('keeps the sidebar column static without material transitions', () => {
    const material = rule(column, 'background:')
    expect(material).not.toContain('transition:')
  })

  it('leaves the open drawer untransformed so fixed descendants escape its clip', () => {
    expect(rule('.frame[data-sidebar-drawer] .sidebarCol', 'transform:')).toContain('transform: none;')
  })
})
