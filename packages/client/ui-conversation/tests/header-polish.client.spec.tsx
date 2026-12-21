// @vitest-environment jsdom
import { act } from 'react'
import type { ComponentProps } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { ConversationHeader } from '../src/client/skeleton/ConversationHeader.tsx'
import { ConversationSessionHeader } from '../src/client/skeleton/ConversationSession.tsx'
import type { ConversationSessionHeaderSlotProps } from '../src/client/contract/slots.ts'
import { de, en, es, fr, ja, pt, ru, tr, zh } from '../src/client/locales.ts'

const SID = 'session-polish' as SessionId

type ObserverRecord = { callback: ResizeObserverCallback; targets: Element[] }
const observers: ObserverRecord[] = []
class ResizeObserverStub {
  targets: Element[] = []
  constructor(callback: ResizeObserverCallback) { observers.push({ callback, targets: this.targets }) }
  observe(target: Element): void { this.targets.push(target) }
  unobserve(): void {}
  disconnect(): void { this.targets.length = 0 }
}

function fireResize(el: Element, inlineSize: number): void {
  const size = [{ inlineSize, blockSize: 0 }]
  const change: ResizeObserverEntry = {
    target: el, contentRect: new DOMRectReadOnly(0, 0, inlineSize, 0),
    borderBoxSize: size, contentBoxSize: size, devicePixelContentBoxSize: size,
  }
  for (const entry of observers) {
    if (entry.targets.includes(el)) entry.callback([change], undefined as never)
  }
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  observers.length = 0
})

describe('polished conversation header', () => {
  it('keeps exactly one Standard mode label on the left next to the left sidebar toggle', () => {
    const dicts = [zh, en, tr, ja, es, fr, de, ru, pt]
    expect(dicts).toHaveLength(9)
    for (const dict of dicts) {
      const t = (key: string): string => (dict as Record<string, string>)[key] ?? key
      const props = {
        sessionId: SID,
        useSession: (selector: (state: unknown) => unknown) => selector(undefined),
        useConversation: (selector: (state: unknown) => unknown) => selector(undefined),
        renderSlot: () => null,
        t,
      } as unknown as ComponentProps<typeof ConversationHeader>
      const view = render(<ConversationHeader {...props} />)
      const header = view.container.querySelector('header')!
      const leading = header.firstElementChild as HTMLElement
      expect(leading.getAttribute('class')).toContain('headerToolbarLeading')
      const toggle = within(leading).getByRole('button')
      expect(toggle.getAttribute('aria-label')).toBe(dict['header.toggleSidebar'])
      expect(toggle.getAttribute('title')).toBe(dict['header.toggleSidebar'])
      expect(toggle.querySelector('svg')).not.toBeNull()
      const standardLabels = [...header.querySelectorAll('span')].filter(el => el.className.includes('standardModeLabel'))
      expect(standardLabels).toHaveLength(1)
      expect(standardLabels[0]?.parentElement).toBe(leading)
      expect(standardLabels[0]?.textContent).toBe(dict['header.standardMode'])
      const trailing = header.lastElementChild as HTMLElement
      expect(trailing.getAttribute('class')).toContain('headerTrailingBar')
      expect(trailing.querySelector('[class*="standardModeLabel"]')).toBeNull()
      view.unmount()
    }
  })

  it('keeps Chat | Study Stage | Practice together left-to-right in the tablist while extras fold into More', () => {
    const viewTabs = [
      { id: 'study-practice', label: 'Practice' },
      { id: 'trajectory', label: 'Trajectory' },
      { id: 'study-stage', label: 'Study Stage' },
      { id: 'chat', label: 'Chat' },
      { id: 'notes', label: 'Notes' },
    ]
    const sessionHeaderProps = {
      sessionId: SID,
      hideChrome: false,
      useSessions: (selector: (state: unknown) => unknown) => selector({ byId: { [SID]: { id: SID, displayTitle: 'Study chat' } } }),
      useConversationViews: (selector: (value: unknown) => unknown) => selector(viewTabs),
      useStore: (selector: (state: unknown) => unknown) => selector({ view: 'chat' }),
      useEntryPins: (selector: (value: unknown) => unknown) => selector([]),
      useEntryActions: (selector: (value: unknown) => unknown) => selector(true),
      renderSlot: (_key: string, _owner: unknown, opts?: { fallback?: unknown }) => opts?.fallback ?? null,
      renderFactorySlot: () => null,
      open: () => {},
      useContextMenu: () => ({ getTriggerProps: () => ({}) }),
      selectView: () => {},
      setPinned: () => {},
      t: (key: string) => (en as Record<string, string>)[key] ?? key,
    } as unknown as ConversationSessionHeaderSlotProps
    render(<ConversationSessionHeader {...sessionHeaderProps} />)
    const tablist = screen.getByRole('tablist')
    const tabRow = tablist.parentElement!
    expect(tabRow).not.toBeNull()
    act(() => { fireResize(tabRow, 180) })
    expect(within(tablist).getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Chat', 'Study Stage', 'Practice'])
    // More launcher stays outside the tablist.
    expect(within(tablist).queryByRole('button')).toBeNull()
    expect(screen.getByRole('button', { name: en['session.moreViews'] }).closest('[role="tablist"]')).toBeNull()

    // When there is room, extra views follow after the fixed three on the same strip.
    act(() => { fireResize(tabRow, 1200) })
    expect(within(tablist).getAllByRole('tab').map(tab => tab.textContent))
      .toEqual(['Chat', 'Study Stage', 'Practice', 'Trajectory', 'Notes'])
    fireEvent.click(screen.getByRole('tab', { name: 'Study Stage' }))
  })
})
