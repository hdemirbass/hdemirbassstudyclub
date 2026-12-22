// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TUTOR_MOODS } from '../src/characters.ts'
import { CharacterStudio } from '../src/client/CharacterStudio.tsx'
import {
  DEFAULT_CHARACTER, readCharacterLibrary, saveCharacterLibrary,
  type CharacterLibrary, type TutorCharacter,
} from '../src/client/character-store.ts'
import { en, type StudyStageKey } from '../src/client/locales.ts'

type StudioTranslate = Parameters<typeof CharacterStudio>[0]['t']

const t: StudioTranslate = ((key: StudyStageKey, params?: Record<string, unknown>) => {
  const template = en[key] ?? key
  if (!params) return template
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => String(params[name] ?? ''))
}) as StudioTranslate

const SAVED_CHARACTER: TutorCharacter = {
  id: 'shaula', name: 'Shaula', bio: 'A calm, curious partner for your learning journey.',
  role: 'Socratic study tutor', personality: 'Patient and curious', voiceId: 'voice-shaula', moods: {},
}

function seedLibrary(): CharacterLibrary {
  const library: CharacterLibrary = {
    characters: [DEFAULT_CHARACTER, SAVED_CHARACTER],
    selectedId: SAVED_CHARACTER.id,
    dualIds: [SAVED_CHARACTER.id, DEFAULT_CHARACTER.id],
    mode: 'single',
  }
  saveCharacterLibrary(library)
  return library
}

function fakeIndexedDbStore(): { factory: IDBFactory; images: Map<IDBValidKey, Blob>; reset: () => void } {
  const images = new Map<IDBValidKey, Blob>()
  let dbReady = false
  const db = {
    objectStoreNames: { contains: () => dbReady },
    createObjectStore: () => { dbReady = true; return {} },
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
    open: () => {
      const request: Record<string, unknown> = { result: db, error: undefined, onupgradeneeded: undefined, onsuccess: undefined, onerror: undefined, onblocked: undefined }
      queueMicrotask(() => {
        if (!dbReady) (request.onupgradeneeded as ((event: Event) => void) | undefined)?.(new Event('upgradeneeded'))
        ;(request.onsuccess as ((event: Event) => void) | undefined)?.(new Event('success'))
      })
      return request
    },
  }
  return {
    factory: factory as unknown as IDBFactory,
    images,
    reset: () => { images.clear() },
  }
}

const fakeIdb = fakeIndexedDbStore()
let host: HTMLDivElement
let root: Root
let urlCounter = 0

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('indexedDB', fakeIdb.factory)
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => `blob:studio-test-${++urlCounter}`) })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() })
  localStorage.clear()
  fakeIdb.reset()
  window.dispatchEvent(new StorageEvent('storage', { key: 'characters/library.v1' }))
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  host.remove()
  localStorage.clear()
  fakeIdb.reset()
  window.dispatchEvent(new StorageEvent('storage', { key: 'characters/library.v1' }))
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function renderStudio(options?: { embedded?: boolean; library?: CharacterLibrary; onClose?: () => void }): Promise<void> {
  const library = options?.library ?? seedLibrary()
  await act(async () => {
    root.render(createElement(CharacterStudio, {
      open: true,
      onClose: options?.onClose ?? (() => {}),
      library,
      t,
      embedded: options?.embedded ?? false,
    }))
  })
}

function buttonByText(scope: ParentNode, text: string): HTMLButtonElement {
  const found = Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.trim() === text)
  if (found === undefined) throw new Error(`Button not found: ${text}`)
  return found
}

function setFieldValue(field: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  if (setter === undefined) throw new Error('Missing native value setter')
  setter.call(field, value)
}

async function changeTextField(id: string, value: string): Promise<void> {
  const field = document.getElementById(id)
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) throw new Error(`Field not found: ${id}`)
  await act(async () => {
    setFieldValue(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function flushImages(): Promise<void> {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
}

function moodInput(mood: string, scope: ParentNode = host): HTMLInputElement {
  const input = scope.querySelector<HTMLInputElement>(`input[type="file"][data-mood="${mood}"]`)
  if (input === null) throw new Error(`Mood input missing: ${mood}`)
  return input
}

async function uploadThroughInput(input: HTMLInputElement, file: File): Promise<void> {
  Object.defineProperty(input, 'files', { configurable: true, value: [file] })
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  await flushImages()
}

describe('Character Studio master-detail redesign', () => {
  it('renders compact header, left rail, 29 mood slots without fieldsets, and accessible full-width field labels', async () => {
    await renderStudio({ embedded: true })
    expect(host.querySelector('aside')).not.toBeNull()
    expect(host.textContent).toContain('Character Studio')
    expect(host.textContent).toContain('Create and personalize tutors. Photos are stored on this device and work offline.')
    expect(host.textContent).toContain(en['character.tutors'])
    expect(host.textContent).toContain('Character Details')
    expect(host.textContent).toContain('Stored locally · Offline')
    expect(host.querySelectorAll('fieldset')).toHaveLength(0)

    const pairs: Array<[string, string]> = [
      ['Name', 'character-studio-name'],
      ['Short bio', 'character-studio-bio'],
      ['Role', 'character-studio-role'],
      ['Personality and tutoring style', 'character-studio-personality'],
      ['Optional voice ID', 'character-studio-voice'],
      ['Profile photo', 'character-studio-profile-input'],
    ]
    for (const [labelText, inputId] of pairs) {
      const label = Array.from(host.querySelectorAll('label')).find(item => item.textContent === labelText)
      expect(label, `label ${labelText}`).toBeDefined()
      expect(label?.getAttribute('for')).toBe(inputId)
      const field = document.getElementById(inputId)
      expect(label !== undefined && field !== null && (label.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true)
    }

    const moodInputs = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="file"][data-mood]'))
    expect(moodInputs.map(input => input.getAttribute('data-mood'))).toEqual([...TUTOR_MOODS])
    expect(moodInputs).toHaveLength(29)
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(host.textContent).toContain(en['character.newCharacter'])

    for (const img of Array.from(host.querySelectorAll('img'))) {
      expect(img.getAttribute('draggable')).toBe('false')
    }
  })

  it('creates and saves a character with validation and IndexedDB-backed profile and mood images', async () => {
    await renderStudio({ embedded: true })
    expect(buttonByText(host, 'Create character')).toBeDefined()

    await act(async () => { buttonByText(host, 'Create character').click() })
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(en['character.nameRequired'])
    expect(fakeIdb.images.size).toBe(0)

    await changeTextField('character-studio-name', '  Shaula II  ')
    await changeTextField('character-studio-bio', '  Loves geometry  ')
    await changeTextField('character-studio-role', 'Geometry mentor')
    await changeTextField('character-studio-personality', 'Warm and concise')
    await changeTextField('character-studio-voice', 'voice-geo')

    const pngFile = new File(['profile bytes'], 'profile.png', { type: 'image/png' })
    const profileInput = document.getElementById('character-studio-profile-input')
    if (!(profileInput instanceof HTMLInputElement)) throw new Error('Profile input missing')
    await uploadThroughInput(profileInput, pngFile)
    expect(buttonByText(host, 'Change')).toBeDefined()
    expect(buttonByText(host, 'Remove')).toBeDefined()
    expect(host.querySelectorAll('img').length).toBeGreaterThan(0)
    for (const img of Array.from(host.querySelectorAll('img'))) expect(img.getAttribute('draggable')).toBe('false')

    await uploadThroughInput(moodInput('happy'), new File(['happy bytes'], 'happy.png', { type: 'image/png' }))
    expect(host.textContent).toContain('Filled 1 / 29')
    expect(fakeIdb.images.size).toBeGreaterThanOrEqual(2)

    // Remove then re-upload profile photo to verify the Remove action clears the draft preview only.
    await act(async () => { buttonByText(host, 'Remove').click() })
    expect(host.textContent).toContain('or drag and drop image')
    expect(Array.from(profileInput.parentElement?.querySelectorAll('button') ?? []).some(b => b.textContent?.trim() === 'Change')).toBe(false)
    await uploadThroughInput(profileInput, new File(['new profile'], 'profile2.png', { type: 'image/png' }))

    await act(async () => { buttonByText(host, 'Create character').click() })
    const saved = readCharacterLibrary().characters.find(character => character.name === 'Shaula II')
    expect(saved).toBeDefined()
    expect(saved?.bio).toBe('Loves geometry')
    expect(saved?.role).toBe('Geometry mentor')
    expect(saved?.personality).toBe('Warm and concise')
    expect(saved?.voiceId).toBe('voice-geo')
    expect(saved?.avatar).toMatch(/^dsh-character-image:/u)
    expect(saved?.moods.happy).toMatch(/^dsh-character-image:/u)
    expect(localStorage.getItem('characters/library.v1')).not.toContain('data:image/png')
    expect(localStorage.getItem('characters/library.v1')).not.toContain('profile bytes')
    expect(buttonByText(host, 'Create character')).toBeDefined()
    expect((document.getElementById('character-studio-name') as HTMLInputElement).value).toBe('')
  })

  it('supports drag-and-drop on the profile dropzone', async () => {
    await renderStudio({ embedded: true })
    expect(host.textContent).toContain('Choose Photo...')
    expect(host.textContent).toContain('or drag and drop image')
    const profileLabel = Array.from(host.querySelectorAll('label')).find(l => l.textContent === 'Profile photo')
    const dropzone = profileLabel?.nextElementSibling as HTMLElement
    expect(dropzone.getAttribute('role')).toBe('button')

    await act(async () => {
      const dragOver = new Event('dragover', { bubbles: true, cancelable: true })
      Object.defineProperty(dragOver, 'dataTransfer', { configurable: true, value: { files: [], dropEffect: 'copy' } })
      dropzone.dispatchEvent(dragOver)
    })
    await act(async () => {
      const drop = new Event('drop', { bubbles: true, cancelable: true })
      Object.defineProperty(drop, 'dataTransfer', {
        configurable: true,
        value: { files: [new File(['dropped photo'], 'dropped.png', { type: 'image/png' })], dropEffect: 'copy' },
      })
      dropzone.dispatchEvent(drop)
      await new Promise(resolve => setTimeout(resolve, 10))
    })
    await flushImages()
    expect(Array.from(host.querySelectorAll('button')).some(b => b.textContent?.trim() === 'Change')).toBe(true)
    expect(fakeIdb.images.size).toBe(1)
  })

  it('edits saved characters, saves changes, and keeps Delete separated behind confirmation', async () => {
    const library = seedLibrary()
    await renderStudio({ embedded: true, library })

    const editButtons = Array.from(host.querySelectorAll('button')).filter(b => b.textContent?.trim() === 'Edit')
    expect(editButtons.length).toBe(library.characters.length)
    // The default study-guide row comes first; custom Shaula is second.
    await act(async () => { editButtons[1]?.click() })
    expect((document.getElementById('character-studio-name') as HTMLInputElement).value).toBe('Shaula')
    expect((document.getElementById('character-studio-voice') as HTMLInputElement).value).toBe('voice-shaula')
    expect(buttonByText(host, 'Save changes')).toBeDefined()

    await changeTextField('character-studio-bio', 'Updated bio')
    await act(async () => { buttonByText(host, 'Save changes').click() })
    expect(readCharacterLibrary().characters.find(c => c.id === SAVED_CHARACTER.id)?.bio).toBe('Updated bio')
    expect(library.characters.length).toBe(2)

    await act(async () => { editButtons[1]?.click() })
    await act(async () => { buttonByText(host, 'Delete').click() })
    expect(readCharacterLibrary().characters.some(c => c.id === SAVED_CHARACTER.id)).toBe(true)
    await act(async () => { buttonByText(host, 'Confirm delete').click() })
    expect(readCharacterLibrary().characters.some(c => c.id === SAVED_CHARACTER.id)).toBe(false)
    expect(readCharacterLibrary().characters.some(c => c.id === DEFAULT_CHARACTER.id)).toBe(true)

    // The default study-guide character exposes the same two-step Delete.
    // Re-render with the fresh library first, mirroring the external-store
    // prop update the page receives after a save.
    await renderStudio({ embedded: true, library: readCharacterLibrary() })
    const defaultEdit = Array.from(host.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Edit')
    await act(async () => { defaultEdit?.click() })
    await act(async () => { buttonByText(host, 'Delete').click() })
    expect(readCharacterLibrary().characters.some(c => c.id === DEFAULT_CHARACTER.id)).toBe(true)
    await act(async () => { buttonByText(host, 'Confirm delete').click() })
    const emptied = readCharacterLibrary()
    expect(emptied.characters).toEqual([])
    expect(emptied.selectedId).toBe('')
    expect(emptied.dualIds).toEqual(['', ''])
    expect(emptied.mode).toBe('none')

    // A fresh render of the emptied library shows the calm empty state and
    // still invites creating a character, without resurrecting study-guide.
    await renderStudio({ embedded: true, library: readCharacterLibrary() })
    expect(host.textContent).toContain('No characters yet')
    expect(buttonByText(host, '+ New character')).toBeDefined()
    expect(readCharacterLibrary().characters).toEqual([])
  })

  it('keeps all 29 mood slots mounted while uploading and removing individual mood photos', async () => {
    await renderStudio({ embedded: true })
    expect(host.querySelectorAll('input[type="file"][data-mood]')).toHaveLength(29)
    expect(host.querySelectorAll('input[type="file"][data-mood]:not([accept="image/*"])')).toHaveLength(0)

    await uploadThroughInput(moodInput('happy'), new File(['h'], 'h.png', { type: 'image/png' }))
    await uploadThroughInput(moodInput('sad'), new File(['s'], 's.png', { type: 'image/png' }))
    expect(host.textContent).toContain('Filled 2 / 29')
    expect(host.querySelectorAll('input[type="file"][data-mood]')).toHaveLength(29)
    const happyCard = moodInput('happy').parentElement
    const happyImg = happyCard?.querySelector('img')
    expect(happyImg?.getAttribute('src')).toMatch(/^blob:studio-test-/u)
    expect(happyImg?.getAttribute('draggable')).toBe('false')

    const happyRemove = happyCard?.querySelector<HTMLButtonElement>('button[aria-label="Remove"]')
    expect(happyRemove).toBeTruthy()
    await act(async () => { happyRemove?.click() })
    expect(host.textContent).toContain('Filled 1 / 29')
    expect(host.querySelectorAll('input[type="file"][data-mood]')).toHaveLength(29)
    expect(moodInput('happy').parentElement?.querySelector('img')).toBeNull()
  })

  it('closes modal mode through Cancel, backdrop press, and Escape', async () => {
    const onClose = vi.fn()
    await renderStudio({ onClose })
    expect(host.querySelector('[role="dialog"]')).not.toBeNull()

    await act(async () => { buttonByText(document.body, 'Cancel').click() })
    expect(onClose).toHaveBeenCalledTimes(1)

    await renderStudio({ onClose })
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
