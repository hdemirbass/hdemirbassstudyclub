// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getDocument: vi.fn(),
  createPdfWorker: vi.fn(),
}))

vi.mock('pdfjs-dist', () => ({
  getDocument: mocks.getDocument,
  PDFWorker: { create: mocks.createPdfWorker },
}))

vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?raw', () => ({
  default: '/* bundled fake worker source */\n',
}))

import { openPdfDocument } from '../src/client/pdf-runtime.ts'
import type { PdfDocumentSession } from '../src/client/pdf-runtime.ts'

interface CapturedDocOpts {
  readonly data?: Uint8Array
  readonly BinaryDataFactory?: new () => {
    fetch(request: { kind: string; filename: string }): Promise<Uint8Array>
  }
}

type MessageListener = (event: { data: unknown }) => void
type SimpleListener = (event: unknown) => void

class FakeWorker {
  static instances: FakeWorker[] = []
  static throwOnConstruct = false

  readonly url: string
  readonly options: unknown
  readonly terminate = vi.fn()
  private readonly listeners = new Map<string, Set<(event: never) => void>>()

  constructor(url: string, options?: unknown) {
    if (FakeWorker.throwOnConstruct) throw new Error('worker construction blocked')
    this.url = url
    this.options = options
    FakeWorker.instances.push(this)
  }

  addEventListener(type: string, listener: (event: never) => void): void {
    const set = this.listeners.get(type) ?? new Set<(event: never) => void>()
    set.add(listener)
    this.listeners.set(type, set)
  }

  removeEventListener(type: string, listener: (event: never) => void): void {
    this.listeners.get(type)?.delete(listener)
  }

  emitMessage(data: unknown): void {
    const callbacks = [...(this.listeners.get('message') ?? [])] as never as MessageListener[]
    for (const cb of callbacks) cb({ data })
  }

  emitError(err: unknown): void {
    const callbacks = [...(this.listeners.get('error') ?? [])] as never as SimpleListener[]
    for (const cb of callbacks) cb(err)
  }
}

const origCreateDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
const origRevokeDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')

const createObjectUrlMock = vi.fn(() => 'blob:fake-pdf-worker')
const revokeObjectUrlMock = vi.fn()

let bridgeDestroy: ReturnType<typeof vi.fn<(...args: unknown[]) => void>>
let loadingDestroy: ReturnType<typeof vi.fn>
let lastDocOpts: CapturedDocOpts | undefined

const fakeDocument = { numPages: 4, getPage: vi.fn() }

function mockGetDocumentResolve(doc: unknown = fakeDocument): void {
  mocks.getDocument.mockImplementation((opts: CapturedDocOpts) => {
    lastDocOpts = opts
    return {
      promise: Promise.resolve(doc),
      destroy: loadingDestroy,
    }
  })
}

async function openReady(sessionBytes = Uint8Array.from([1, 2, 3]), signal?: AbortSignal): Promise<{ session: PdfDocumentSession; worker: FakeWorker }> {
  const controller = new AbortController()
  const activeSignal = signal ?? controller.signal
  const p = openPdfDocument(sessionBytes, activeSignal)
  const worker = FakeWorker.instances[FakeWorker.instances.length - 1]
  if (worker === undefined) throw new Error('expected a FakeWorker instance after openPdfDocument')
  worker.emitMessage({ type: 'dsh-exam-pdf-ready' })
  const session = await p
  return { session, worker }
}

beforeEach(() => {
  FakeWorker.instances = []
  FakeWorker.throwOnConstruct = false
  createObjectUrlMock.mockClear()
  revokeObjectUrlMock.mockClear()
  Object.defineProperty(URL, 'createObjectURL', { value: createObjectUrlMock, configurable: true, writable: true })
  Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectUrlMock, configurable: true, writable: true })
  vi.stubGlobal('Worker', FakeWorker)

  bridgeDestroy = vi.fn<(...args: unknown[]) => void>()
  loadingDestroy = vi.fn().mockResolvedValue(undefined)
  lastDocOpts = undefined
  mocks.getDocument.mockReset()
  mocks.createPdfWorker.mockReset()
  mocks.createPdfWorker.mockReturnValue({ destroy: (...args: unknown[]) => bridgeDestroy(...args) })
  mockGetDocumentResolve()
  Reflect.deleteProperty(globalThis, '__DSH_PDFJS_ASSETS__')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(globalThis, '__DSH_PDFJS_ASSETS__')
  if (origCreateDescriptor) Object.defineProperty(URL, 'createObjectURL', origCreateDescriptor)
  else Reflect.deleteProperty(URL, 'createObjectURL')
  if (origRevokeDescriptor) Object.defineProperty(URL, 'revokeObjectURL', origRevokeDescriptor)
  else Reflect.deleteProperty(URL, 'revokeObjectURL')
})

describe('openPdfDocument local PDF.js worker session', () => {
  it('opens bytes in an owned module worker, filters ready messages, and disposes idempotently', async () => {
    const source = Uint8Array.from([10, 20, 30])
    const controller = new AbortController()
    const p = openPdfDocument(source, controller.signal)
    expect(createObjectUrlMock).toHaveBeenCalledTimes(1)
    expect(FakeWorker.instances).toHaveLength(1)
    const worker = FakeWorker.instances[0] as FakeWorker
    expect(worker.url).toBe('blob:fake-pdf-worker')
    expect(worker.options).toEqual({ type: 'module', name: 'dsh-exam-pdf' })

    worker.emitMessage('plain string data')
    worker.emitMessage(123)
    worker.emitMessage(null)
    worker.emitMessage({})
    worker.emitMessage({ type: 'some-other-ready' })
    worker.emitMessage({ type: 'dsh-exam-pdf-ready' })

    const session = await p
    expect(session.document).toBe(fakeDocument)
    expect(mocks.createPdfWorker).toHaveBeenCalledTimes(1)
    expect(mocks.getDocument).toHaveBeenCalledTimes(1)
    expect(lastDocOpts?.data).toBeInstanceOf(Uint8Array)
    expect(lastDocOpts?.data).toEqual(source)
    expect(lastDocOpts?.data).not.toBe(source)

    await Promise.all([session.dispose(), session.dispose()])
    await session.dispose()
    expect(loadingDestroy).toHaveBeenCalledTimes(1)
    expect(bridgeDestroy).toHaveBeenCalledTimes(1)
    expect(worker.terminate).toHaveBeenCalledTimes(1)
    expect(revokeObjectUrlMock).toHaveBeenCalledTimes(1)
    expect(revokeObjectUrlMock).toHaveBeenCalledWith('blob:fake-pdf-worker')
  })

  it('rejects immediately without allocating a worker when signal is already aborted', async () => {
    const controller = new AbortController()
    const reason = new Error('already stopped')
    controller.abort(reason)
    await expect(openPdfDocument(Uint8Array.from([1]), controller.signal)).rejects.toBe(reason)
    expect(createObjectUrlMock).not.toHaveBeenCalled()
    expect(FakeWorker.instances).toHaveLength(0)
  })

  it('aborts while waiting for worker ready using the DOMException fallback when signal.reason is undefined', async () => {
    const controller = new AbortController()
    Object.defineProperty(controller.signal, 'reason', { get: () => undefined, configurable: true })
    const p = openPdfDocument(Uint8Array.from([1, 2]), controller.signal)
    const worker = FakeWorker.instances[0] as FakeWorker
    controller.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError', message: 'PDF load aborted' })
    await Promise.resolve()
    expect(worker.terminate).toHaveBeenCalledTimes(1)
    expect(revokeObjectUrlMock).toHaveBeenCalledTimes(1)
    expect(loadingDestroy).not.toHaveBeenCalled()
    expect(bridgeDestroy).not.toHaveBeenCalled()
  })

  it('rejects and cleans partial resources when Worker construction fails (loading, bridge, worker undefined)', async () => {
    FakeWorker.throwOnConstruct = true
    const p = openPdfDocument(Uint8Array.from([1]), new AbortController().signal)
    await expect(p).rejects.toThrow('worker construction blocked')
    expect(FakeWorker.instances).toHaveLength(0)
    expect(revokeObjectUrlMock).toHaveBeenCalledTimes(1)
  })

  it('rejects with a typed cause when the worker emits an error event', async () => {
    const p = openPdfDocument(Uint8Array.from([1]), new AbortController().signal)
    const worker = FakeWorker.instances[0] as FakeWorker
    const cause = new Event('worker-crash')
    worker.emitError(cause)
    await expect(p).rejects.toThrow('PDF.js worker failed')
    expect(worker.terminate).toHaveBeenCalledTimes(1)
  })

  it('handles getDocument sync throw (bridge defined, loading undefined) during dispose', async () => {
    mocks.getDocument.mockImplementation(() => { throw new Error('getDocument sync failure') })
    const p = openPdfDocument(Uint8Array.from([1]), new AbortController().signal)
    FakeWorker.instances[0]?.emitMessage({ type: 'dsh-exam-pdf-ready' })
    await expect(p).rejects.toThrow('getDocument sync failure')
    expect(bridgeDestroy).toHaveBeenCalledTimes(1)
    expect(loadingDestroy).not.toHaveBeenCalled()
  })

  it('swallows loading.destroy rejections in dispose cleanup while revoking the blob URL', async () => {
    loadingDestroy.mockRejectedValueOnce(new Error('destroy failed'))
    const { session, worker } = await openReady()
    await expect(session.dispose()).resolves.toBeUndefined()
    await expect(session.dispose()).resolves.toBeUndefined()
    expect(loadingDestroy).toHaveBeenCalledTimes(1)
    expect(bridgeDestroy).toHaveBeenCalledTimes(1)
    expect(worker.terminate).toHaveBeenCalledTimes(1)
    expect(revokeObjectUrlMock).toHaveBeenCalledTimes(1)
  })

  it('passes BinaryDataFactory resolving ONLY from local bundled assets when global map is present', async () => {
    const assets = {
      cMapUrl: { 'jpx.bcmap': btoa('cmap-bytes') },
      standardFontDataUrl: { 'FoxitSans.pfb': btoa('font-bytes') },
      wasmUrl: { 'openjpeg.wasm': btoa('wasm-bytes') },
    }
    Reflect.set(globalThis, '__DSH_PDFJS_ASSETS__', assets)
    const { session } = await openReady()
    expect(lastDocOpts?.BinaryDataFactory).toBeDefined()
    const Factory = lastDocOpts?.BinaryDataFactory as new () => { fetch(r: { kind: string; filename: string }): Promise<Uint8Array> }
    const factory = new Factory()
    expect(Array.from(await factory.fetch({ kind: 'cMapUrl', filename: 'jpx.bcmap' }))).toEqual(
      Array.from(new TextEncoder().encode('cmap-bytes')),
    )
    expect(Array.from(await factory.fetch({ kind: 'standardFontDataUrl', filename: 'FoxitSans.pfb' }))).toEqual(
      Array.from(new TextEncoder().encode('font-bytes')),
    )
    expect(Array.from(await factory.fetch({ kind: 'wasmUrl', filename: 'openjpeg.wasm' }))).toEqual(
      Array.from(new TextEncoder().encode('wasm-bytes')),
    )
    // Object.hasOwn guard must ignore inherited Object.prototype keys even if named so.
    await expect(factory.fetch({ kind: 'cMapUrl', filename: 'toString' })).rejects.toThrow(
      'PDF resource not bundled: cMapUrl/toString',
    )
    await expect(factory.fetch({ kind: 'wasmUrl', filename: 'missing.wasm' })).rejects.toThrow(
      'PDF resource not bundled: wasmUrl/missing.wasm',
    )
    await session.dispose()
  })

  it('falls back to EMPTY_ASSETS when __DSH_PDFJS_ASSETS__ is undefined so fetch rejects', async () => {
    Reflect.set(globalThis, '__DSH_PDFJS_ASSETS__', undefined)
    // Use typeof check: when global var is undefined value it still exists; test truly absent below.
    Reflect.deleteProperty(globalThis, '__DSH_PDFJS_ASSETS__')
    const { session } = await openReady()
    const Factory = lastDocOpts?.BinaryDataFactory as new () => { fetch(r: { kind: string; filename: string }): Promise<Uint8Array> }
    await expect(new Factory().fetch({ kind: 'standardFontDataUrl', filename: 'any' })).rejects.toThrow(
      'PDF resource not bundled: standardFontDataUrl/any',
    )
    await session.dispose()
  })

  it('checks abortSignal.throwIfAborted after ready and after loading.promise and disposes on abort', async () => {
    const makeThrowSignal = (throwOnCalls: readonly number[]) => {
      let calls = 0
      return {
        addEventListener: (_type: string, _listener: () => void): void => {},
        throwIfAborted: (): void => {
          calls += 1
          if (throwOnCalls.includes(calls)) throw new DOMException(`abort-at-${String(calls)}`, 'AbortError')
        },
      }
    }

    const first = openPdfDocument(Uint8Array.from([1]), makeThrowSignal([2]) as never)
    FakeWorker.instances[FakeWorker.instances.length - 1]?.emitMessage({ type: 'dsh-exam-pdf-ready' })
    await expect(first).rejects.toThrow('abort-at-2')
    expect(mocks.getDocument).not.toHaveBeenCalled()
    expect(revokeObjectUrlMock).toHaveBeenCalledTimes(1)

    mocks.getDocument.mockClear()
    const second = openPdfDocument(Uint8Array.from([1]), makeThrowSignal([3]) as never)
    FakeWorker.instances[FakeWorker.instances.length - 1]?.emitMessage({ type: 'dsh-exam-pdf-ready' })
    await expect(second).rejects.toThrow('abort-at-3')
    expect(mocks.getDocument).toHaveBeenCalledTimes(1)
    expect(loadingDestroy).toHaveBeenCalledTimes(1)
    expect(bridgeDestroy).toHaveBeenCalledTimes(1)
  })

  it('rejects via the aborted race promise when abort fires while loading.promise is still pending', async () => {
    mocks.getDocument.mockImplementation(() => {
      return { promise: new Promise(() => {}), destroy: loadingDestroy }
    })
    const controller = new AbortController()
    const p = openPdfDocument(Uint8Array.from([1, 2, 3]), controller.signal)
    const worker = FakeWorker.instances[0] as FakeWorker
    worker.emitMessage({ type: 'dsh-exam-pdf-ready' })
    await vi.waitFor(() => { expect(mocks.getDocument).toHaveBeenCalledTimes(1) })
    controller.abort(new DOMException('race abort', 'AbortError'))
    await expect(p).rejects.toThrow('race abort')
    expect(loadingDestroy).toHaveBeenCalledTimes(1)
    expect(worker.terminate).toHaveBeenCalledTimes(1)
  })
})
