/**
 * Build-owned PDF.js runtime for local exam PDFs.
 * Opens an owned module Worker from the bundled worker source plus inlined PDF.js resources,
 * so PDF rendering never contacts a CDN or the network.
 */
import { getDocument, PDFWorker } from 'pdfjs-dist'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import workerSource from 'pdfjs-dist/build/pdf.worker.min.mjs?raw'

const READY_MESSAGE = 'dsh-exam-pdf-ready'

type PdfAssetKind = 'cMapUrl' | 'standardFontDataUrl' | 'wasmUrl'

/** Locally inlined base64 resources supplied by this package's tsdown `define`. */
interface PdfAssetMap {
  readonly cMapUrl: Readonly<Record<string, string>>
  readonly standardFontDataUrl: Readonly<Record<string, string>>
  readonly wasmUrl: Readonly<Record<string, string>>
}

declare const __DSH_PDFJS_ASSETS__: PdfAssetMap

const EMPTY_ASSETS: PdfAssetMap = { cMapUrl: {}, standardFontDataUrl: {}, wasmUrl: {} }

/** Create a PDF.js binary resource adapter that resolves exclusively from local bundled bytes. */
function localBinaryFactory(): new () => {
  fetch(request: { kind: PdfAssetKind; filename: string }): Promise<Uint8Array>
} {
  const assets: PdfAssetMap = typeof __DSH_PDFJS_ASSETS__ === 'undefined' ? EMPTY_ASSETS : __DSH_PDFJS_ASSETS__
  return class {
    fetch({ kind, filename }: { kind: PdfAssetKind; filename: string }): Promise<Uint8Array> {
      return Promise.resolve().then(() => {
        const bucket = assets[kind]
        const encoded = Object.hasOwn(bucket, filename) ? bucket[filename] : undefined
        if (encoded === undefined) throw new Error(`PDF resource not bundled: ${kind}/${filename}`)
        return Uint8Array.from(atob(encoded), character => character.charCodeAt(0))
      })
    }
  }
}

/** One opened PDF document and an idempotent cleanup that tears down its Worker and loading task. */
export interface PdfDocumentSession {
  readonly document: PDFDocumentProxy
  dispose(): Promise<void>
}

/**
 * Open PDF bytes in an owned module Worker and resolve when `PDFDocumentProxy` is ready.
 * Passing `signal` aborts startup and disposes resources safely on failure.
 * @param bytes - raw file bytes
 * @param signal - abort signal for cancelling the document load
 * @returns - promise resolving to the operation result
 */
export async function openPdfDocument(bytes: Uint8Array, signal: AbortSignal): Promise<PdfDocumentSession> {
  signal.throwIfAborted()
  const url = URL.createObjectURL(new Blob(
    [workerSource, `\nself.postMessage({type:${JSON.stringify(READY_MESSAGE)}});\n`],
    { type: 'text/javascript' },
  ))
  let worker: Worker | undefined
  let bridge: PDFWorker | undefined
  let loading: ReturnType<typeof getDocument> | undefined
  let disposePromise: Promise<void> | undefined
  const dispose = (): Promise<void> => {
    if (disposePromise !== undefined) return disposePromise
    disposePromise = Promise.resolve().then(async () => {
      try { await loading?.destroy() }
      finally { bridge?.destroy(); worker?.terminate(); URL.revokeObjectURL(url) }
    }).catch(() => {})
    return disposePromise
  }
  const abortSignal = signal
  const aborted = new Promise<never>((_resolve, reject) => {
    const abort = (): void => {
      reject(abortSignal.reason ?? new DOMException('PDF load aborted', 'AbortError'))
      void dispose()
    }
    abortSignal.addEventListener('abort', abort, { once: true })
  })
  try {
    worker = new Worker(url, { type: 'module', name: 'dsh-exam-pdf' })
    const port = worker
    const failed = new Promise<never>((_resolve, reject) => {
      port.addEventListener('error', event => { reject(new Error('PDF.js worker failed', { cause: event })) }, { once: true })
    })
    const ready = new Promise<void>(resolve => {
      const onMessage = (event: MessageEvent<unknown>): void => {
        if (typeof event.data === 'object' && event.data !== null && 'type' in event.data && event.data.type === READY_MESSAGE) {
          port.removeEventListener('message', onMessage)
          resolve()
        }
      }
      port.addEventListener('message', onMessage)
    })
    await Promise.race([ready, aborted, failed])
    abortSignal.throwIfAborted()
    bridge = PDFWorker.create({ port })
    loading = getDocument({
      data: bytes.slice(),
      worker: bridge,
      BinaryDataFactory: localBinaryFactory(),
      cMapPacked: true,
      useWorkerFetch: false,
      enableXfa: false,
    })
    const document = await Promise.race([loading.promise, aborted])
    abortSignal.throwIfAborted()
    return { document, dispose }
  } catch (error) {
    await dispose()
    throw error
  }
}
