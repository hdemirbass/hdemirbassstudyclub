// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_CHARACTER, storeCharacterImage, useCharacterImage, useCharacterThumbnail,
} from '../src/client/character-store.ts'

function fakeIndexedDb(images: Map<IDBValidKey, Blob>, openedVersions: number[]): IDBFactory {
  const db = {
    objectStoreNames: { contains: (name: string) => name === 'images' },
    createObjectStore: () => ({}),
    transaction: () => {
      const target = {
        objectStore: () => ({
          put: (value: Blob, key: IDBValidKey) => { images.set(key, value) },
          get: (key: IDBValidKey) => {
            const request: Record<string, unknown> = { result: undefined }
            queueMicrotask(() => {
              request.result = images.get(key)
              ;(request.onsuccess as ((event: Event) => void) | undefined)?.(new Event('success'))
            })
            return request
          },
        }),
      }
      return new Proxy(target, {
        set(t, prop: string | symbol, value) {
          ;(t as unknown as Record<string | symbol, unknown>)[prop] = value
          if (prop === 'oncomplete' && typeof value === 'function') {
            queueMicrotask(() => (value as (event: Event) => void)(new Event('complete')))
          }
          return true
        },
      })
    },
  } as unknown as IDBDatabase
  return {
    open: (_name: string, version = 1) => {
      openedVersions.push(version)
      const request: Record<string, unknown> = { result: db, error: undefined }
      queueMicrotask(() => {
        ;(request.onsuccess as ((event: Event) => void) | undefined)?.(new Event('success'))
      })
      return request
    },
  } as unknown as IDBFactory
}

const images = new Map<IDBValidKey, Blob>()
const openedVersions: number[] = []
const blobByUrl = new Map<string, Blob>()
let seq = 0
const originalCreateUrl = URL.createObjectURL
const originalRevokeUrl = URL.revokeObjectURL
let root: Root | undefined
let host: HTMLDivElement | undefined

beforeEach(() => {
  images.clear()
  blobByUrl.clear()
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  vi.stubGlobal('indexedDB', fakeIndexedDb(images, openedVersions))
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn((blob: Blob) => {
      const url = `blob:thumb-test-${String(++seq)}`
      blobByUrl.set(url, blob)
      return url
    }),
  })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = undefined
  host?.remove()
  host = undefined
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

afterAll(() => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: originalCreateUrl })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: originalRevokeUrl })
})

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 16; i++) await new Promise(resolve => setTimeout(resolve, 5))
  })
}

describe('useCharacterThumbnail', () => {
  it('passes non-stored references (including the default SVG data URL) through unchanged', async () => {
    const ref = DEFAULT_CHARACTER.avatar!
    const seen: (string | undefined)[] = []
    function Probe(): null {
      seen.push(useCharacterThumbnail(ref))
      return null
    }
    await act(async () => { root!.render(createElement(Probe)) })
    expect(seen.at(-1)).toBe(ref)
  })

  it('falls back cleanly to the full image when canvas bitmap decoding is unavailable', async () => {
    expect(typeof createImageBitmap).not.toBe('function')
    const full = new Blob(['fake full png bytes'], { type: 'image/png' })
    const ref = await storeCharacterImage(full)
    const imgs: (string | undefined)[] = []
    function Single(): ReturnType<typeof createElement> {
      const src = useCharacterThumbnail(ref)
      imgs.push(src)
      return createElement('img', { src, alt: '' })
    }
    await act(async () => { root!.render(createElement(Single)) })
    await flush()
    const src = imgs.at(-1)
    expect(src).toBeTruthy()
    expect(blobByUrl.get(src!)).toBe(full)
    expect(images.has(`${ref}:thumb`)).toBe(false)
  })

  it('lazily backfills ${ref}:thumb once as 256x256 WebP in the existing store (version 1) and reuses it', async () => {
    const full = new Blob(['original full photo bytes'], { type: 'image/png' })
    const ref = await storeCharacterImage(full)
    const drawSizes: [number, number][] = []
    const ctx = {
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      drawImage: (_src: unknown, _sx: number, _sy: number, _sw: number, _sh: number, _dx: number, _dy: number, dw: number, dh: number) => {
        drawSizes.push([dw, dh])
      },
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (cb: BlobCallback, type?: string) {
      cb(new Blob([`webp:${type ?? ''}`], type !== undefined ? { type } : undefined))
    } as typeof HTMLCanvasElement.prototype.toBlob)
    const bitmapStub = vi.fn(async () => ({ width: 1200, height: 800, close: vi.fn() }))
    vi.stubGlobal('createImageBitmap', bitmapStub)

    const observed: (string | undefined)[] = []
    function ThumbAvatar(): ReturnType<typeof createElement> {
      const src = useCharacterThumbnail(ref)
      observed.push(src)
      return createElement('img', { src, alt: '', className: 'miniAvatar' })
    }
    await act(async () => {
      root!.render(createElement('div', null, createElement(ThumbAvatar, { key: 'one' }), createElement(ThumbAvatar, { key: 'two' })))
    })
    await flush()

    // 256x256 center-crop downscale, stored in existing 'images' store on DB v1 without touching full photo.
    expect(drawSizes).toContainEqual([256, 256])
    expect(openedVersions.length).toBeGreaterThan(0)
    expect(openedVersions.every(v => v === 1)).toBe(true)
    expect(images.get(ref)).toBe(full)
    const storedThumb = images.get(`${ref}:thumb`)
    expect(storedThumb?.type).toBe('image/webp')
    // Two avatars share one cached Promise: only one generation ran.
    expect(bitmapStub).toHaveBeenCalledTimes(1)
    expect(observed.at(-1)).toBeDefined()
    expect(blobByUrl.get(observed.at(-1)!)).toBe(storedThumb)

    // A later render with the IDB thumbnail already stored never re-decodes the full image.
    const ref2 = 'dsh-character-image:preseeded-thumb-ref'
    const preseeded = new Blob(['preseeded webp'], { type: 'image/webp' })
    images.set(ref2, full)
    images.set(`${ref2}:thumb`, preseeded)
    let secondUrl: string | undefined
    function SecondThumb(): null {
      secondUrl = useCharacterThumbnail(ref2)
      return null
    }
    await act(async () => { root!.render(createElement(SecondThumb)) })
    await flush()
    expect(blobByUrl.get(secondUrl!)).toBe(preseeded)
    expect(bitmapStub).toHaveBeenCalledTimes(1)

    // Full-image hook still resolves the untouched original photo blob.
    let fullSrc: string | undefined
    function FullOnly(): null {
      fullSrc = useCharacterImage(ref)
      return null
    }
    await act(async () => { root!.render(createElement(FullOnly)) })
    await flush()
    expect(blobByUrl.get(fullSrc!)).toBe(full)
  })
})
