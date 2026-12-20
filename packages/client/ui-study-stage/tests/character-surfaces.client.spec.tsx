// @vitest-environment jsdom
import { act, createElement } from 'react'
import type { ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CharacterSelector } from '../src/client/CharacterSelector.tsx'
import { CharacterStudioPage } from '../src/client/StudyShortcuts.tsx'
import { StudyStageView } from '../src/client/StudyStageView.tsx'
import { TutorHeroAvatar } from '../src/client/TutorHeroAvatar.tsx'
import { readCharacterLibrary, saveCharacterLibrary } from '../src/client/character-store.ts'
import type {} from '../src/client/locales.ts'

vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const React = await import('react')
  const Button = ({ children, onClick }: { children?: ReactNode; onClick?: () => void }): ReactNode =>
    React.createElement('button', { type: 'button', onClick }, children)
  const Input = (props: Record<string, unknown>): ReactNode => React.createElement('input', props)
  const Pill = ({ children }: { children?: ReactNode }): ReactNode => React.createElement('span', null, children)
  const SegmentedTabs = (): ReactNode => React.createElement('div', null)
  const MenuSurface = ({ children, className, ...props }: { children?: ReactNode; className?: string } & Record<string, unknown>): ReactNode =>
    React.createElement('div', { ...props, className }, children)
  return { Button, Input, Pill, SegmentedTabs, MenuSurface }
})
vi.mock('../src/client/StudyTools.tsx', async () => {
  const React = await import('react')
  return { StudyTools: () => React.createElement('div', { 'data-study-tools': true }) }
})

const t = (key: string): string => key
const mockGlobalStandardProps = (): GlobalStandardProps => ({} as GlobalStandardProps)
const defaultReplies = { entries: [] as readonly unknown[], revision: 0 }
const eventStore = { getSnapshot: () => defaultReplies, subscribe: () => () => {} }
const localeSnapshot = { active: 'en' }
const localeStore = { getSnapshot: () => localeSnapshot, subscribe: () => () => {} }

function fakeIndexedDb(): IDBFactory {
  const images = new Map<IDBValidKey, Blob>()
  const names = new Set<string>()
  const db = {
    objectStoreNames: { contains: (name: string) => names.has(name) },
    createObjectStore: (name: string) => { names.add(name); return {} },
    transaction: () => {
      const transaction: Record<string, ((event?: Event) => void) | undefined> = {}
      return {
        objectStore: () => ({
          put: (value: Blob, key: IDBValidKey) => { images.set(key, value) },
          get: (key: IDBValidKey) => {
            const request: Record<string, unknown> = { result: undefined, onsuccess: undefined, onerror: undefined }
            queueMicrotask(() => {
              request.result = images.get(key)
              ;(request.onsuccess as ((event: Event) => void) | undefined)?.(new Event('success'))
            })
            return request
          },
        }),
        set oncomplete(listener: ((event?: Event) => void) | undefined) {
          transaction.oncomplete = listener
          queueMicrotask(() => listener?.(new Event('complete')))
        },
        set onerror(listener: ((event?: Event) => void) | undefined) { transaction.onerror = listener },
        set onabort(listener: ((event?: Event) => void) | undefined) { transaction.onabort = listener },
        get error() { return undefined },
      }
    },
  } as unknown as IDBDatabase
  const factory = {
    open: (_name: string, version = 1) => {
      const request: Record<string, unknown> = { result: db, error: undefined, onupgradeneeded: undefined, onsuccess: undefined, onerror: undefined, onblocked: undefined }
      queueMicrotask(() => {
        if (version > 0 && names.size === 0) (request.onupgradeneeded as ((event: Event) => void) | undefined)?.(new Event('upgradeneeded'))
        ;(request.onsuccess as ((event: Event) => void) | undefined)?.(new Event('success'))
      })
      return request
    },
  }
  return factory as unknown as IDBFactory
}

let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = undefined
  host?.remove()
  host = undefined
  localStorage.clear()
  window.dispatchEvent(new StorageEvent('storage', { key: 'characters/library.v1' }))
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Study Stage slot recovery', () => {
  it('mounts main, conversation.view, header-leading, and hero slots and stores uploaded mood photos outside localStorage', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('indexedDB', fakeIndexedDb())
    vi.stubGlobal('URL', Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:character-photo'),
      revokeObjectURL: vi.fn(),
    }))
    saveCharacterLibrary({
      characters: [{ id: 'mood-test-guide', name: 'Mood Test Guide', bio: '', role: '', personality: '', moods: {} }],
      selectedId: 'mood-test-guide',
      dualIds: ['mood-test-guide', 'mood-test-guide'],
      mode: 'single',
    })
    const errors: string[] = []
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { errors.push(args.map(String).join(' ')) })
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    const viewProps = {
      replies: eventStore,
      locale: localeStore,
      workspaceFiles: {},
      sessionId: 'session-character-test',
      inputActions: { setDraft: () => {} },
      t,
    } as Parameters<typeof StudyStageView>[0]
    await act(async () => {
      root!.render(createElement('div', null,
        createElement('section', { 'data-slot': 'main' }, createElement(CharacterStudioPage, { ...mockGlobalStandardProps(), t })),
        createElement('section', { 'data-slot': 'conversation.view' }, createElement(StudyStageView, viewProps)),
        createElement('section', { 'data-slot': 'conversation.header.leading' }, createElement(CharacterSelector, { t })),
        createElement('section', { 'data-slot': 'conversation.hero.brand.mark' }, createElement(TutorHeroAvatar, { size: 28 })),
      ))
    })
    for (const slot of ['main', 'conversation.view', 'conversation.header.leading', 'conversation.hero.brand.mark']) {
      expect(host.querySelector(`[data-slot="${slot}"]`)).not.toBeNull()
    }

    const editButtons = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-slot="main"] button'))
      .filter(button => button.textContent === 'character.edit')
    const editButton = editButtons.at(-1)
    if (editButton === undefined) throw new Error('Character Studio edit action was not mounted')
    await act(async () => { editButton.click() })

    const photoInput = host.querySelector<HTMLInputElement>('input[type="file"][data-mood="disappointed"]')
    if (photoInput === null) throw new Error('Disappointed mood photo input was not mounted')
    const photo = new File(['small png fixture'], 'disappointed.png', { type: 'image/png' })
    Object.defineProperty(photoInput, 'files', { configurable: true, value: [photo] })
    await act(async () => {
      photoInput.dispatchEvent(new Event('change', { bubbles: true }))
      await new Promise(resolve => setTimeout(resolve, 0))
    })

    const save = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-slot="main"] button'))
      .find(button => button.textContent === 'character.save')
    if (save === undefined) throw new Error('Character Studio save action was not mounted')
    await act(async () => { save.click() })
    const library = readCharacterLibrary()
    const custom = library.characters.find(character => character.name === 'Mood Test Guide')
    expect(custom?.moods.disappointed).toMatch(/^dsh-character-image:/u)
    expect(localStorage.getItem('characters/library.v1')).not.toContain('data:image/png')
    expect(errors.join('\n')).not.toMatch(/#185|Maximum update depth|Cannot set properties of null.*value|at upload/iu)
  })
})
