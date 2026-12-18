/** Study Stage's build-owned PDF.js worker and worker-only document loader. */
import { getDocument, PDFWorker } from 'pdfjs-dist'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import workerSource from 'pdfjs-dist/build/pdf.worker.min.mjs?raw'

const READY = 'dsh-study-pdf-ready'

/** Locally inlined PDF.js CMaps, standard fonts, and WASM; the build supplies this constant. */
interface PdfAssets { readonly cMapUrl: Readonly<Record<string, string>>; readonly standardFontDataUrl: Readonly<Record<string, string>>; readonly wasmUrl: Readonly<Record<string, string>> }
declare const __DSH_STUDY_PDFJS_ASSETS__: PdfAssets

/** Return the PDF.js binary resource adapter without any URL/network fallback. */
function binaryFactory(): new () => { fetch(request: { kind: keyof PdfAssets; filename: string }): Promise<Uint8Array> } {
  const assets = __DSH_STUDY_PDFJS_ASSETS__
  return class {
    async fetch({ kind, filename }: { kind: keyof PdfAssets; filename: string }): Promise<Uint8Array> {
      const encoded = assets[kind][filename]
      if (encoded === undefined) throw new Error(`PDF.js asset is not bundled: ${kind}/${filename}`)
      return Uint8Array.from(atob(encoded), character => character.charCodeAt(0))
    }
  }
}

/** One opened document and an idempotent teardown. */
export interface StudyPdfSession {
  readonly document: PDFDocumentProxy
  dispose(): Promise<void>
}

/** Create one owned module Worker and one PDF.js document from authorized workspace bytes. */
export async function openStudyPdf(bytes: Uint8Array, signal: AbortSignal): Promise<StudyPdfSession> {
  signal.throwIfAborted()
  const url = URL.createObjectURL(new Blob([workerSource, `\nself.postMessage({type:${JSON.stringify(READY)}});\n`], { type: 'text/javascript' }))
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
  let rejectAbort: ((reason: unknown) => void) | undefined
  const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = reject })
  const abort = (): void => {
    rejectAbort?.(signal.reason ?? new DOMException('PDF loading was aborted', 'AbortError'))
    void dispose()
  }
  signal.addEventListener('abort', abort, { once: true })
  try {
    worker = new Worker(url, { type: 'module', name: 'dsh-study-pdf' })
    const ready = Promise.withResolvers<void>()
    const onMessage = (event: MessageEvent<unknown>): void => {
      if (typeof event.data === 'object' && event.data !== null && 'type' in event.data && event.data.type === READY) ready.resolve()
    }
    worker.addEventListener('message', onMessage)
    await Promise.race([ready.promise, aborted, new Promise<never>((_resolve, reject) => {
      worker?.addEventListener('error', event => reject(event.error ?? new Error('PDF.js worker failed')), { once: true })
    })])
    worker.removeEventListener('message', onMessage)
    signal.throwIfAborted()
    bridge = PDFWorker.create({ port: worker })
    loading = getDocument({
      data: bytes.slice(), worker: bridge, BinaryDataFactory: binaryFactory(),
      cMapPacked: true, useWorkerFetch: false, enableXfa: false, stopAtErrors: true,
    })
    const document = await loading.promise
    signal.throwIfAborted()
    return { document, dispose }
  } catch (error) {
    await dispose()
    throw error
  } finally { signal.removeEventListener('abort', abort) }
}
