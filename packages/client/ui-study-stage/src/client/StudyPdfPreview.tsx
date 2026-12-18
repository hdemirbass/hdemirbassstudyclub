/** Single-page PDF canvas backed only by the Study Stage's bundled PDF.js worker. */
import { useEffect, useState, type ReactNode, type RefObject } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { StudyStageTranslate } from './StudyStageView.tsx'
import { openStudyPdf, type StudyPdfSession } from './pdf-runtime.ts'
import css from './StudyTools.module.css'

/** Render the current PDF page; bytes remain in transient view state and the viewer has no network fallback. */
export function StudyPdfPreview({ bytes, page, canvasRef, onPageCount, t }: {
  readonly bytes: Uint8Array
  readonly page: number
  readonly canvasRef: RefObject<HTMLCanvasElement | null>
  readonly onPageCount: (count: number) => void
  readonly t: StudyStageTranslate
}): ReactNode {
  const [document, setDocument] = useState<PDFDocumentProxy>()
  const [error, setError] = useState(false)
  const [rendering, setRendering] = useState(false)

  useEffect(() => {
    const lifetime = new AbortController()
    let session: StudyPdfSession | undefined
    setDocument(undefined)
    setError(false)
    onPageCount(1)
    void openStudyPdf(bytes, lifetime.signal).then(opened => {
      if (lifetime.signal.aborted) { void opened.dispose(); return }
      session = opened
      setDocument(opened.document)
      onPageCount(opened.document.numPages)
    }).catch(() => { if (!lifetime.signal.aborted) setError(true) })
    return () => { lifetime.abort(); void session?.dispose() }
  }, [bytes, onPageCount])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!document || !canvas || page < 1 || page > document.numPages) return
    const lifetime = new AbortController()
    setRendering(true)
    setError(false)
    let pageProxy: Awaited<ReturnType<PDFDocumentProxy['getPage']>> | undefined
    let task: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | undefined
    void document.getPage(page).then(async loadedPage => {
      pageProxy = loadedPage
      if (lifetime.signal.aborted) { pageProxy.cleanup(); return }
      const viewport = loadedPage.getViewport({ scale: 1.25 })
      const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(16_777_216 / (viewport.width * viewport.height)))
      canvas.width = Math.max(1, Math.floor(viewport.width * ratio))
      canvas.height = Math.max(1, Math.floor(viewport.height * ratio))
      canvas.style.width = `${viewport.width}px`
      canvas.style.height = `${viewport.height}px`
      task = loadedPage.render({ canvas, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] })
      const cancel = (): void => { task?.cancel() }
      lifetime.signal.addEventListener('abort', cancel, { once: true })
      try {
        await task.promise
        if (!lifetime.signal.aborted) setRendering(false)
      } catch {
        if (!lifetime.signal.aborted) { setRendering(false); setError(true) }
      } finally {
        lifetime.signal.removeEventListener('abort', cancel)
        loadedPage.cleanup()
      }
    }).catch(() => { if (!lifetime.signal.aborted) { setRendering(false); setError(true) } })
    return () => { lifetime.abort(); task?.cancel() }
  }, [canvasRef, document, page])

  return <div className={css.pdfPage}>
    {rendering && <p className={css.hint} role="status">{t('tools.pdfLoading')}</p>}
    {error && <p className={css.hint} role="alert">{t('tools.pdfUnsupported')}</p>}
    <canvas ref={canvasRef} className={css.pdfCanvas} aria-label={t('tools.pageImage', { page })} />
  </div>
}
