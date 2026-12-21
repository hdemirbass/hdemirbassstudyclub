// @vitest-environment jsdom
import { act, createElement } from 'react'
import type { ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { StudyStageView } from '../src/client/StudyStageView.tsx'
import type { StudyWorkspaceRemote } from '../src/client/StudyTools.tsx'
import { saveCharacterLibrary } from '../src/client/character-store.ts'
import { en, type StudyStageKey } from '../src/client/locales.ts'
import type { EventStore, LocaleStore } from '../src/client/replies.ts'
function avatarData(fill: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 320"><rect width="240" height="320" fill="${fill}"/></svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

vi.mock('../src/client/StudyTools.tsx', async () => {
  const React = await import('react')
  return { StudyTools: (): ReactNode => React.createElement('div', { 'data-study-tools': 'mounted' }) }
})

type Translate = Parameters<typeof StudyStageView>[0]['t']
const t: Translate = ((key: StudyStageKey, params?: Record<string, unknown>) => {
  const template = en[key] ?? key
  if (!params) return template
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => String(params[name] ?? ''))
}) as Translate

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  window.dispatchEvent(new StorageEvent('storage', { key: 'characters/library.v1' }))
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  host.remove()
  localStorage.clear()
  window.dispatchEvent(new StorageEvent('storage', { key: 'characters/library.v1' }))
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function installLibrary(mode: 'single' | 'dual' = 'single'): void {
  saveCharacterLibrary({
    characters: [
      {
        id: 'shaula', name: 'Shaula', bio: 'A calm, curious partner for your learning journey.',
        role: 'Socratic study tutor', personality: 'Patient and curious', avatar: avatarData('#c9826b'), moods: {},
      },
      {
        id: 'mira', name: 'Mira', bio: 'A patient calculus partner.', role: '', personality: 'Encouraging', avatar: avatarData('#6d8fb8'), moods: {},
      },
    ],
    selectedId: 'shaula',
    dualIds: ['shaula', 'mira'],
    mode,
  })
}

type StudyStageViewProps = Parameters<typeof StudyStageView>[0]

function makeProps(latestText?: string, mode: 'single' | 'dual' = 'single'): { props: Parameters<typeof StudyStageView>[0]; setDraft: ReturnType<typeof vi.fn> } {
  const setDraft = vi.fn()
  const entries: readonly unknown[] = latestText === undefined ? [] : [{
    type: 'event',
    event: {
      type: 'assistant/message',
      seq: 4,
      data: { message: { content: [{ type: 'text', text: latestText }] } },
    },
  }]
  const replySnapshot = { entries, revision: entries.length }
  const replies: EventStore = { getSnapshot: () => replySnapshot, subscribe: () => () => {} }
  const localeSnapshot = { active: 'en' }
  const locale: LocaleStore = { getSnapshot: () => localeSnapshot, subscribe: () => () => {} }
  const workspaceFiles = { list: vi.fn(), readBytes: vi.fn() } as unknown as StudyWorkspaceRemote
  installLibrary(mode)
  const ownerProps: Pick<StudyStageViewProps, 'inspectCall' | 'inspectRequest' | 'viewRequest' | 'openView' | 'completeViewRequest'> = {
    inspectCall: undefined,
    inspectRequest: undefined,
    viewRequest: null,
    openView: () => {},
    completeViewRequest: () => {},
  }
  return {
    props: {
      ...ownerProps,
      replies,
      locale,
      workspaceFiles,
      sessionId: 'session-view-test' as SessionId,
      inputActions: { setDraft } as never,
      t,
    } as StudyStageViewProps,
    setDraft,
  }
}

function buttonByText(scope: ParentNode, label: string): HTMLButtonElement {
  const found = Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.trim() === label)
  if (found === undefined) throw new Error(`Button not found: ${label}`)
  return found
}

describe('StudyStageView native stage', () => {
  it('renders reference header, single portrait card, one role chip, latest note, focus prompt, and details below the grid', async () => {
    const { props, setDraft } = makeProps('[mood:smiling]I\'m right here with a warm smile!')
    await act(async () => {
      root.render(createElement(StudyStageView, props))
    })

    expect(host.textContent).toContain('Study Stage')
    expect(host.textContent).toContain('Interactive tutor stage and live study tools.')
    expect(host.textContent).not.toContain('Standard mode')
    expect(host.textContent).not.toContain('tok/s')
    expect(buttonByText(host, 'Characters').querySelector('svg')).not.toBeNull()

    const singleTab = host.querySelector<HTMLButtonElement>('[role="tab"]#study-stage-single')
    const dualTab = host.querySelector<HTMLButtonElement>('[role="tab"]#study-stage-dual')
    expect(singleTab?.getAttribute('aria-selected')).toBe('true')
    expect(dualTab?.getAttribute('aria-selected')).toBe('false')

    const personas = host.querySelectorAll('[data-persona]')
    expect(personas).toHaveLength(1)
    expect(personas[0]?.getAttribute('data-persona')).toBe('shaula')
    expect(personas[0]?.getAttribute('data-mood')).toBe('smiling')
    expect(personas[0]?.querySelector('img')?.getAttribute('draggable')).toBe('false')

    const card = personas[0]?.closest('section')
    if (card === null || card === undefined) throw new Error('Persona card section not found')
    expect(card.textContent).toContain('Shaula')
    expect(card.textContent).toContain('A calm, curious partner for your learning journey.')
    expect(card.textContent).toContain("I'm right here with a warm smile!")
    expect(card.textContent).not.toContain('[mood:smiling]')
    expect(card.textContent).toContain('Socratic study tutor')
    expect(card.textContent).toContain('Smiling')
    expect(card.textContent).toContain('Latest tutor note')
    expect(card.textContent).toContain('Focus question')
    expect(card.querySelector('[data-study-tools]')).toBeNull()

    const focusInput = card.querySelector<HTMLInputElement>('#study-focus-question')
    expect(focusInput?.getAttribute('placeholder')).toBe('What should we work through first?')
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(focusInput, 'Integral of x² from 0 to 1')
      focusInput!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => { buttonByText(card, 'Use as prompt').click() })
    expect(setDraft).toHaveBeenCalledTimes(1)
    expect(String(setDraft.mock.calls[0]?.[0])).toContain('Integral of x² from 0 to 1')
    expect(String(setDraft.mock.calls[0]?.[0])).toContain('Shaula')

    const details = host.querySelector('details')
    const grid = personas[0]?.closest('[class*="mainGrid"]') ?? host.querySelector('section')?.querySelector('div.grid')
    expect(details?.textContent).toContain('Character details')
    expect(card.contains(details)).toBe(false)
    if (details !== null && grid !== null) {
      expect(details.compareDocumentPosition(grid as Node) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    }
  })

  it('shows two clean personas with portraits, mood pills, names, and bios in Dual Tutors mode', async () => {
    const { props } = makeProps(undefined, 'dual')
    await act(async () => { root.render(createElement(StudyStageView, props)) })

    const panel = host.querySelector('#study-stage-dual-panel')
    expect(panel?.getAttribute('role')).toBe('tabpanel')
    expect(panel?.getAttribute('aria-labelledby')).toBe('study-stage-dual')
    expect(panel?.querySelectorAll('[data-persona]')).toHaveLength(2)
    expect(panel?.querySelectorAll('[data-persona="shaula"]')).toHaveLength(1)
    expect(panel?.querySelectorAll('[data-persona="mira"]')).toHaveLength(1)
    // Every portrait frame carries exactly one mood badge (localized mood copy, never a raw key).
    const frames = panel?.querySelectorAll('[data-persona]') ?? []
    for (const frame of Array.from(frames)) {
      expect(frame.querySelectorAll('span')).toHaveLength(1)
      expect(frame.querySelector('span')?.textContent).toBe('Neutral')
    }
    const personaCard = panel?.closest('section')
    expect(personaCard?.textContent).toContain('Shaula')
    expect(personaCard?.textContent).toContain('Mira')
    expect(personaCard?.textContent).toContain('A calm, curious partner for your learning journey.')
    expect(personaCard?.textContent).toContain('A patient calculus partner.')
    expect(personaCard?.textContent).toContain('Neutral')

    await act(async () => { buttonByText(host, 'Single Tutor').click() })
    expect(host.querySelector('#study-stage-single-panel')?.getAttribute('aria-labelledby')).toBe('study-stage-single')
    expect(host.querySelectorAll('[data-persona]')).toHaveLength(1)
  })

  it('opens Character Studio from the Characters button and closes it cleanly', async () => {
    const { props } = makeProps()
    await act(async () => { root.render(createElement(StudyStageView, props)) })
    expect(document.getElementById('character-studio-title')).toBeNull()
    await act(async () => { buttonByText(host, 'Characters').click() })
    expect(document.getElementById('character-studio-title')).not.toBeNull()
    await act(async () => { buttonByText(document.body, 'Cancel').click() })
    expect(document.getElementById('character-studio-title')).toBeNull()
  })
})
