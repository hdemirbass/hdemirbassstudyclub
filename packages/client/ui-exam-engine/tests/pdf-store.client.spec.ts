import type { PdfExamRecord } from '@deepseek-ai/dsh-exam-engine/types'
import type { StoredPdfBlob } from '../src/client/pdf-store.ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type StoreModule = typeof import('../src/client/pdf-store.ts')

interface FakeRequest {
  result?: unknown
  error: Error | null
  onsuccess?: (() => void) | null
  onerror?: (() => void) | null
  onupgradeneeded?: (() => void) | null
  onblocked?: (() => void) | null
}

interface FakeCursor {
  value: unknown
  continue: ReturnType<typeof vi.fn>
}

interface FakeStore {
  getAll: () => FakeRequest
  put: (value: unknown) => FakeRequest
  get: (key: string) => FakeRequest
  delete: (key: string) => FakeRequest
  openCursor: () => FakeRequest
}

interface FakeTx {
  error: Error | null
  onerror?: (() => void) | null
  onabort?: (() => void) | null
  objectStore: (name: string) => FakeStore
}

interface FakeDb {
  objectStoreNames: { contains: (name: string) => boolean }
  createObjectStore: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
  onversionchange?: (() => void) | null
  transaction: (name: string, mode: string) => FakeTx
}

interface Behavior {
  openKind: 'ok' | 'error' | 'errorNull' | 'blocked'
  containsExisting: boolean
  txThrows: boolean
  reqFire: 'success' | 'reqError' | 'reqErrorNull' | 'txError' | 'txErrorNull' | 'txAbort' | 'txAbortNull'
  cursorFire: 'steps' | 'reqError' | 'reqErrorNull' | 'txError' | 'txErrorNull' | 'txAbort' | 'txAbortNull'
  getAllResult: unknown
  getResult: unknown
  cursorValues: readonly unknown[]
}

const defaultBehavior = (): Behavior => ({
  openKind: 'ok',
  containsExisting: false,
  txThrows: false,
  reqFire: 'success',
  cursorFire: 'steps',
  getAllResult: [],
  getResult: undefined,
  cursorValues: [],
})

let behavior = defaultBehavior()
let lastDb: FakeDb | undefined
let openCalls = 0
let mod: StoreModule

const makeRecord = (key: string): PdfExamRecord => ({
  key, fileName: `${key}.pdf`, title: 'Cached', category: 'Other', origin: 'indexeddb',
  size: 100, status: 'not-started', updatedAt: 42,
})

function setupFakeIndexedDb(): { open: ReturnType<typeof vi.fn> } {
  const factory = {
    open: vi.fn((_name: string, _version: number): FakeRequest => {
      openCalls += 1
      const req: FakeRequest = { error: null }
      const created: string[] = []
      const fakeDb: FakeDb = {
        objectStoreNames: {
          contains: (name: string) => behavior.containsExisting || created.includes(name),
        },
        createObjectStore: vi.fn((name: string) => { created.push(name) }),
        close: vi.fn(),
        transaction: (name: string, _mode: string): FakeTx => {
          if (behavior.txThrows) throw new Error(`transaction unavailable for ${name}`)
          const tx: FakeTx = {
            error: null,
            objectStore: (_storeName: string): FakeStore => {
              const startRequest = (kind: string, computeResult: () => unknown): FakeRequest => {
                const r: FakeRequest = { error: null }
                queueMicrotask(() => {
                  if (behavior.reqFire === 'success') {
                    r.result = computeResult()
                    r.onsuccess?.()
                    return
                  }
                  const useTx = behavior.reqFire.startsWith('tx')
                  const isAbort = behavior.reqFire.startsWith('txAbort')
                  const target = useTx ? tx : r
                  target.error = behavior.reqFire.endsWith('Null') ? null : new Error(`failure in ${kind}`)
                  if (isAbort) tx.onabort?.()
                  else if (useTx) tx.onerror?.()
                  else r.onerror?.()
                })
                return r
              }
              return {
                getAll: () => startRequest('getAll', () => behavior.getAllResult),
                put: value => startRequest('put', () => value),
                get: () => startRequest('get', () => behavior.getResult),
                delete: () => startRequest('delete', () => undefined),
                openCursor: () => {
                  const cursorReq: FakeRequest = { error: null }
                  if (behavior.cursorFire !== 'steps') {
                    queueMicrotask(() => {
                      const mode = behavior.cursorFire
                      const useTx = mode.startsWith('tx')
                      const isAbort = mode.startsWith('txAbort')
                      const target = useTx ? tx : cursorReq
                      target.error = mode.endsWith('Null') ? null : new Error(`cursor failure: ${mode}`)
                      if (isAbort) tx.onabort?.()
                      else if (useTx) tx.onerror?.()
                      else cursorReq.onerror?.()
                    })
                    return cursorReq
                  }
                  let index = 0
                  const step = (): void => {
                    queueMicrotask(() => {
                      if (index >= behavior.cursorValues.length) {
                        cursorReq.result = null
                        cursorReq.onsuccess?.()
                        return
                      }
                      const value = behavior.cursorValues[index]
                      index += 1
                      const cursor: FakeCursor = {
                        value,
                        continue: vi.fn(() => { step() }),
                      }
                      cursorReq.result = cursor
                      cursorReq.onsuccess?.()
                    })
                  }
                  step()
                  return cursorReq
                },
              }
            },
          }
          return tx
        },
      }
      lastDb = fakeDb
      queueMicrotask(() => {
        req.result = fakeDb
        if (behavior.openKind === 'ok') {
          req.onupgradeneeded?.()
          req.onsuccess?.()
        } else if (behavior.openKind === 'error') {
          req.error = new Error('open failed detail')
          req.onerror?.()
        } else if (behavior.openKind === 'errorNull') {
          req.error = null
          req.onerror?.()
        } else {
          req.onblocked?.()
        }
      })
      return req
    }),
  }
  vi.stubGlobal('indexedDB', factory)
  return factory
}

beforeEach(async () => {
  behavior = defaultBehavior()
  lastDb = undefined
  openCalls = 0
  vi.resetModules()
  setupFakeIndexedDb()
  mod = await import('../src/client/pdf-store.ts')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('IndexedDB availability and open lifecycle', () => {
  it('detects global indexedDB presence including null and undefined', () => {
    expect(mod.hasIndexedDb()).toBe(true)
    vi.stubGlobal('indexedDB', null)
    expect(mod.hasIndexedDb()).toBe(false)
    vi.stubGlobal('indexedDB', undefined)
    expect(mod.hasIndexedDb()).toBe(false)
  })

  it('rejects and degrades cleanly when indexedDB is undefined or null and retries after openPromise reset', async () => {
    vi.stubGlobal('indexedDB', undefined)
    expect(await mod.listStoredPdfs()).toEqual([])
    expect(openCalls).toBe(0)

    vi.stubGlobal('indexedDB', null)
    expect(await mod.saveStoredPdf(storedEntry('null.pdf'))).toBe(false)

    setupFakeIndexedDb()
    expect(await mod.listStoredPdfs()).toEqual([])
    expect(openCalls).toBe(1)
  })

  it('reuses the cached openDatabase promise across sequential and concurrent calls', async () => {
    const results = await Promise.all([mod.listStoredPdfs(), mod.listCachedPdfRecords()])
    expect(results).toEqual([[], []])
    expect(openCalls).toBe(1)
    await mod.listStoredPdfs()
    expect(openCalls).toBe(1)
  })

  it('skips createObjectStore when object stores already exist and calls db.close on versionchange', async () => {
    behavior.containsExisting = true
    expect(await mod.listStoredPdfs()).toEqual([])
    expect(lastDb?.createObjectStore).not.toHaveBeenCalled()
    lastDb?.onversionchange?.()
    expect(lastDb?.close).toHaveBeenCalledTimes(1)
  })

  it('handles open error with an Error instance or null error, and open blocked', async () => {
    behavior.openKind = 'error'
    expect(await mod.listStoredPdfs()).toEqual([])
    behavior.openKind = 'errorNull'
    expect(await mod.listStoredPdfs()).toEqual([])
    behavior.openKind = 'blocked'
    expect(await mod.listStoredPdfs()).toEqual([])
  })
})

function storedEntry(fileName: string): StoredPdfBlob {
  return {
    fileName,
    title: 'Title',
    category: 'YKS/TYT',
    size: 5,
    updatedAt: 99,
    blob: mod.pdfBytesToBlob(Uint8Array.from([37, 80, 68, 70, 45])),
  }
}

describe('PDF blob operations in IndexedDB', () => {
  it('saves, lists (filtering malformed rows), reads bytes, and deletes stored PDFs', async () => {
    const entry = storedEntry('a.pdf')
    expect(await mod.saveStoredPdf(entry)).toBe(true)

    behavior.getAllResult = [
      entry,
      { fileName: 123, blob: entry.blob },
      { fileName: 'no-blob.pdf', blob: undefined },
      null,
      undefined,
      { fileName: 'b.pdf', title: 'B', category: 'Other', size: 1, updatedAt: 5, blob: entry.blob },
    ]
    const listed = await mod.listStoredPdfs()
    expect(listed).toHaveLength(2)
    expect(listed.map(r => r.fileName)).toEqual(['a.pdf', 'b.pdf'])

    const bytes = Uint8Array.from([37, 80, 68, 70, 45, 50])
    behavior.getResult = { ...entry, blob: new Blob([bytes]) }
    const got = await mod.readStoredPdfBytes('a.pdf')
    expect(got).toBeInstanceOf(Uint8Array)
    expect(Array.from(got ?? [])).toEqual(Array.from(bytes))

    behavior.getResult = undefined
    expect(await mod.readStoredPdfBytes('missing.pdf')).toBeNull()
    behavior.getResult = { fileName: 'a.pdf' }
    expect(await mod.readStoredPdfBytes('a.pdf')).toBeNull()

    expect(await mod.deleteStoredPdf('a.pdf')).toBe(true)
  })

  it('returns failure fallbacks when withStore requests or transactions fail', async () => {
    behavior.reqFire = 'reqError'
    expect(await mod.saveStoredPdf(storedEntry('x.pdf'))).toBe(false)
    expect(await mod.deleteStoredPdf('x.pdf')).toBe(false)
    expect(await mod.listStoredPdfs()).toEqual([])
    expect(await mod.readStoredPdfBytes('x.pdf')).toBeNull()

    behavior.reqFire = 'reqErrorNull'
    expect(await mod.saveStoredPdf(storedEntry('x.pdf'))).toBe(false)
    expect(await mod.listStoredPdfs()).toEqual([])

    behavior.reqFire = 'txError'
    expect(await mod.saveStoredPdf(storedEntry('x.pdf'))).toBe(false)
    behavior.reqFire = 'txErrorNull'
    expect(await mod.listStoredPdfs()).toEqual([])

    behavior.reqFire = 'txAbort'
    expect(await mod.deleteStoredPdf('x.pdf')).toBe(false)
    behavior.reqFire = 'txAbortNull'
    expect(await mod.readStoredPdfBytes('x.pdf')).toBeNull()

    behavior.txThrows = true
    behavior.reqFire = 'success'
    expect(await mod.saveStoredPdf(storedEntry('x.pdf'))).toBe(false)
  })

  it('iterates openCursor metas filtering invalid values and resolves all collected entries', async () => {
    behavior.cursorValues = [
      { fileName: 'one.pdf', title: 'One', category: 'YKS/AYT', size: 10, updatedAt: 1, blob: new Blob(['x']) },
      { fileName: 'two.pdf', title: 'Two', category: 'IELTS', size: 20, updatedAt: 2, blob: new Blob(['y']) },
      { fileName: 99, title: 'BadType' },
      { title: 'NoName' },
      null,
      undefined,
    ]
    const metas = await mod.listStoredPdfMetas()
    expect(metas).toEqual([
      { fileName: 'one.pdf', title: 'One', category: 'YKS/AYT', size: 10, updatedAt: 1 },
      { fileName: 'two.pdf', title: 'Two', category: 'IELTS', size: 20, updatedAt: 2 },
    ])

    behavior.cursorValues = []
    expect(await mod.listStoredPdfMetas()).toEqual([])
  })

  it('degrades listStoredPdfMetas to empty array on cursor request, tx, abort, and transaction failures', async () => {
    behavior.cursorValues = [{ fileName: 'one.pdf' }]
    for (const fire of ['reqError', 'reqErrorNull', 'txError', 'txErrorNull', 'txAbort', 'txAbortNull'] as const) {
      behavior.cursorFire = fire
      expect(await mod.listStoredPdfMetas()).toEqual([])
    }
    behavior.txThrows = true
    behavior.cursorFire = 'steps'
    expect(await mod.listStoredPdfMetas()).toEqual([])
  })
})

describe('cached PDF records in IndexedDB', () => {
  it('lists, filters, caches, and deletes cached records', async () => {
    const rec = makeRecord('k1')
    expect(await mod.cachePdfRecord(rec)).toBe(true)

    behavior.getAllResult = [
      rec,
      { key: 123, fileName: 'f.pdf' },
      { key: 'k2' },
      { key: 'k3', fileName: 456 },
      null,
      { key: 'k4', fileName: 'ok.pdf' },
    ]
    const rows = await mod.listCachedPdfRecords()
    expect(rows.map(r => r.key)).toEqual(['k1', 'k4'])

    expect(await mod.deleteCachedPdfRecord('k1')).toBe(true)

    behavior.reqFire = 'reqError'
    expect(await mod.cachePdfRecord(rec)).toBe(false)
    expect(await mod.deleteCachedPdfRecord('k1')).toBe(false)
    expect(await mod.listCachedPdfRecords()).toEqual([])
  })

  it('wraps Uint8Array bytes into an application/pdf Blob without aliasing input', async () => {
    const input = Uint8Array.from([1, 2, 3])
    const blob = mod.pdfBytesToBlob(input)
    expect(blob.type).toBe('application/pdf')
    input[0] = 99
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
  })
})
