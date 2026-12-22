// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CharacterStudio } from '../src/client/CharacterStudio.tsx'
import {
  DEFAULT_CHARACTER, readCharacterLibrary, saveCharacterLibrary,
  type CharacterLibrary, type TutorCharacter,
} from '../src/client/character-store.ts'
import { en, tr, type StudyStageKey } from '../src/client/locales.ts'

type StudioTranslate = Parameters<typeof CharacterStudio>[0]['t']

const t: StudioTranslate = ((key: StudyStageKey, params?: Record<string, unknown>) => {
  const template = en[key] ?? key
  if (!params) return template
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => String(params[name] ?? ''))
}) as StudioTranslate

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')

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

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('indexedDB', fakeIdb.factory)
  fakeIdb.reset()
  window.localStorage.clear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  host.remove()
  vi.unstubAllGlobals()
})

function seedLibrary(extra: readonly TutorCharacter[] = []): CharacterLibrary {
  const library: CharacterLibrary = {
    characters: [DEFAULT_CHARACTER, ...extra],
    selectedId: DEFAULT_CHARACTER.id,
    dualIds: [DEFAULT_CHARACTER.id, DEFAULT_CHARACTER.id],
    mode: 'single',
  }
  saveCharacterLibrary(library)
  return library
}

function getImportInput(): HTMLInputElement {
  const input = document.body.querySelector('input[type="file"][accept=".json,application/json"]')
  if (!(input instanceof HTMLInputElement)) throw new Error('Import input not found')
  return input
}

async function triggerImport(payload: string, name = 'export.json'): Promise<HTMLInputElement> {
  const input = getImportInput()
  const file = new File([payload], name, { type: 'application/json' })
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await new Promise(resolveTimer => setTimeout(resolveTimer, 20))
  })
  return input
}

describe('CharacterStudio portal mount', () => {
  it('mounts modal dialog inside document.body via createPortal', async () => {
    const library = seedLibrary()
    await act(async () => {
      root.render(createElement(CharacterStudio, { open: true, onClose: vi.fn(), library, t }))
    })
    expect(host.children.length).toBe(0)
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull()
  })
})

describe('CharacterStudio JSON import validation', () => {
  it('rejects invalid version and clears input.value', async () => {
    const library = seedLibrary()
    await act(async () => {
      root.render(createElement(CharacterStudio, { open: true, onClose: vi.fn(), library, t }))
    })
    const input = await triggerImport(JSON.stringify({ version: 2, characters: [] }))
    expect(document.body.textContent).toContain('Choose a valid character export file.')
    expect(input.value).toBe('')
  })

  it('rejects empty characters array', async () => {
    const library = seedLibrary()
    await act(async () => {
      root.render(createElement(CharacterStudio, { open: true, onClose: vi.fn(), library, t }))
    })
    await triggerImport(JSON.stringify({ version: 1, characters: [] }))
    expect(document.body.textContent).toContain('The character export file contains no characters.')
  })

  it('rejects invalid data URI photo format', async () => {
    const library = seedLibrary()
    await act(async () => {
      root.render(createElement(CharacterStudio, { open: true, onClose: vi.fn(), library, t }))
    })
    await triggerImport(JSON.stringify({
      version: 1,
      characters: [{
        name: 'BadPhoto',
        bio: 'Bio',
        role: 'Role',
        personality: 'Calm',
        moods: { neutral: 'https://evil.example/a.png' },
      }],
    }))
    expect(document.body.textContent).toContain('The character export contains an invalid photo.')
  })

  it('rejects imports exceeding the 20 character limit', async () => {
    const library = seedLibrary()
    await act(async () => {
      root.render(createElement(CharacterStudio, { open: true, onClose: vi.fn(), library, t }))
    })
    const tooMany = Array.from({ length: 20 }, (_, i) => ({
      name: `Tutor ${i}`, bio: 'Bio', role: 'Role', personality: 'Calm', moods: {},
    }))
    await triggerImport(JSON.stringify({ version: 1, characters: tooMany }))
    expect(document.body.textContent).toContain('The character limit is 20.')
  })

  it('stores imported image in IndexedDB and assigns a collision-safe fresh ID', async () => {
    const library = seedLibrary()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['img'], { type: 'image/png' }), { status: 200 })))
    await act(async () => {
      root.render(createElement(CharacterStudio, { open: true, onClose: vi.fn(), library, t }))
    })
    const onePxPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    const input = await triggerImport(JSON.stringify({
      version: 1,
      characters: [{
        id: DEFAULT_CHARACTER.id,
        name: 'Imported Tutor',
        bio: 'Imported bio',
        role: 'Guide',
        personality: 'Calm',
        avatar: onePxPng,
        moods: { neutral: onePxPng },
      }],
    }))
    const saved = readCharacterLibrary()
    expect(saved.characters.length).toBe(2)
    const imported = saved.characters[1]!
    expect(imported.id).not.toBe(DEFAULT_CHARACTER.id)
    expect(imported.id.startsWith('character-')).toBe(true)
    expect(fakeIdb.images.size).toBeGreaterThanOrEqual(1)
    expect(input.value).toBe('')
  })
})

describe('Brand SVG and splash HTML/CSS hygiene', () => {
  it('uses the Open Pages + Spark palette in desktop icon SVGs', () => {
    for (const rel of [
      'apps/desktop/resources/icon.svg',
      'apps/desktop/resources/icon-macos.svg',
      'apps/desktop/resources/icon-windows.svg',
    ]) {
      const svg = readFileSync(resolve(REPO_ROOT, rel), 'utf8')
      expect(svg).toContain('#252528')
      expect(svg).toContain('#F5F5F7')
      expect(svg).toContain('#0A84FF')
      expect(svg).toContain('rgba(255,255,255,.10)')
    }
  })

  it('uses the Open Pages + Spark mark in the Windows installer brand assets', () => {
    for (const rel of [
      'apps/desktop/installer/assets/brand-dark.svg',
      'apps/desktop/installer/assets/brand-light.svg',
      'apps/desktop/installer/assets/uninstaller-sidebar.svg',
      'apps/desktop/renderer/assets/welcome-brand.svg',
    ]) {
      const svg = readFileSync(resolve(REPO_ROOT, rel), 'utf8')
      // The new mark: open-pages strokes plus the spark fill (src/client/Brand.tsx paths).
      expect(svg).toContain('M3 13.5c4.7.2 7.7 2.1 9 5.1')
      expect(svg).toContain('M12 1.6l.9 2.1 2.1.9')
      expect(svg).toMatch(/#0A84FF/i)
      // No trace of the old filled open-book glyph.
      expect(svg).not.toContain('M11.58 2.2')
      expect(svg).not.toContain('M21.58 10.2')
    }
    // Flat light ink inline with the wordmark on the dark installer brand.
    expect(readFileSync(resolve(REPO_ROOT, 'apps/desktop/installer/assets/brand-dark.svg'), 'utf8')).toContain('#F5F5F7')
    // The custom installer primary action is Apple blue with #F5F5F7 text.
    const theme = readFileSync(resolve(REPO_ROOT, 'apps/desktop/installer/theme.nsh'), 'utf8')
    expect(theme).toContain('0xFF0A84FF')
    expect(theme).toContain('0xF7F5F5')
  })

  it('localizes redo as Yinele in Turkish', () => {
    expect(tr['tools.redo']).toBe('Yinele')
  })

  it('keeps apps/web/index.html splash calm with reduced-motion and no gradients', () => {
    const html = readFileSync(resolve(REPO_ROOT, 'apps/web/index.html'), 'utf8')
    expect(html).toContain('#1C1C1E')
    expect(html).toContain('STUDYCLUB')
    expect(html).toContain('180ms ease-out')
    expect(html).toContain('prefers-reduced-motion: reduce')
    expect(html).not.toContain('linear-gradient')
    expect(html).not.toContain('transition: all')
  })
})
