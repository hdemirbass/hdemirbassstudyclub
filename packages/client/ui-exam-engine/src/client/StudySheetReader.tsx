/**
 * Calm, distraction-free PDF Study Reader for question-free study sheets.
 * Page navigation, zoom, fit-to-width, last-page resume persistence, "Ask tutor about this page",
 * and a quick "Add flashcard" shortcut. NO optical answer sheet, NO countdown timer, NO grading.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-exam-engine/remote'
import type { StudySheetRecord } from '@deepseek-ai/dsh-exam-engine/types'
import type { ExamEngineKey } from './locales.ts'
import { unwrapRemote } from './pdf-model.ts'
import { cacheSheetRecord, readStoredSheetBytes } from './pdf-store.ts'
import { openPdfDocument } from './pdf-runtime.ts'
import type { PdfDocumentSession } from './pdf-runtime.ts'
import css from './PracticeView.module.css'

/** Remote face the reader needs (mocked narrowly in tests). */
export interface StudySheetReaderRemote {
  readStudySheetPdf: (request: { sessionId: ConvViewProps['sessionId']; fileName: string }) => Promise<unknown>
  saveStudySheetProgress: (request: { sessionId: ConvViewProps['sessionId']; record: StudySheetRecord }) => Promise<unknown>
}

type Translate = (key: ExamEngineKey, params?: Record<string, unknown>) => string

/** Identifying fields of one openable study sheet. */
export interface StudySheetTarget {
  readonly key: string
  readonly fileName: string
  readonly title: string
  readonly origin: StudySheetRecord['origin']
  readonly storage: 'host' | 'indexeddb'
  readonly size: number
}

export interface StudySheetReaderProps {
  readonly sheet: StudySheetTarget
  readonly sessionId: ConvViewProps['sessionId']
  readonly remote: StudySheetReaderRemote
  readonly inputActions: ConvViewProps['inputActions']
  readonly t: Translate
  readonly lastPage: number | undefined
  readonly onBack: () => void
  readonly onRecordChange: (record: StudySheetRecord) => void
  readonly onAddFlashcard: () => void
  /** Test seam for opening PDF bytes; production uses the local PDF.js runtime. */
  readonly openDocument?: ((bytes: Uint8Array, signal: AbortSignal) => Promise<PdfDocumentSession>) | undefined
  /** Optional override for reading sheet bytes (e.g. session memory cache alongside IndexedDB). */
  readonly readSheetBytes?: ((fileName: string) => Promise<Uint8Array | null>) | undefined
}

/** Render one study-sheet PDF with reading-position resume and tutor shortcuts. */
export function StudySheetReader({
  sheet, sessionId, remote, inputActions, t, lastPage, onBack, onRecordChange, onAddFlashcard, openDocument, readSheetBytes,
}: StudySheetReaderProps): ReactNode {
  const [page, setPage] = useState(() => Math.max(1, Math.floor(lastPage ?? 1)))
  const [numPages, setNumPages] = useState(1)
  const [fitWidth, setFitWidth] = useState(true)
  const [manualScale, setManualScale] = useState(1)
  const [currentScale, setCurrentScale] = useState(1)
  const [containerWidth, setContainerWidth] = useState(720)
  const [pdfState, setPdfState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading')

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const canvasViewportRef = useRef<HTMLDivElement | null>(null)
  const sessionRef = useRef<PdfDocumentSession | null>(null)
  const saveTimerRef = useRef<number | undefined>(undefined)
  const latestRef = useRef({ page, numPages })
  latestRef.current = { page, numPages }

  // Build one resume record for the current reading position.
  const recordForPage = useCallback((targetPage: number): StudySheetRecord => {
    return {
      key: sheet.key,
      fileName: sheet.fileName,
      title: sheet.title,
      origin: sheet.origin,
      size: sheet.size,
      updatedAt: Date.now(),
      lastPage: Math.min(Math.max(1, targetPage), Math.max(1, numPages)),
    }
  }, [sheet.key, sheet.fileName, sheet.title, sheet.origin, sheet.size, numPages])

  const persistPage = useCallback((targetPage: number): void => {
    const record = recordForPage(targetPage)
    void cacheSheetRecord(record)
    onRecordChange(record)
    void remote.saveStudySheetProgress({ sessionId, record }).then(() => undefined, () => undefined)
  }, [recordForPage, onRecordChange, remote, sessionId])

  // Debounced position persistence while paging; flushed once when paging stops.
  const schedulePagePersist = useCallback((): void => {
    if (saveTimerRef.current !== undefined) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = undefined
      persistPage(latestRef.current.page)
    }, 600)
  }, [persistPage])

  // Flush any pending position when leaving the reader so resume is immediate.
  const flushRef = useRef(persistPage)
  flushRef.current = persistPage
  useEffect(() => () => {
    if (saveTimerRef.current !== undefined) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = undefined
    }
    flushRef.current(latestRef.current.page)
  }, [])

  // Load sheet bytes from Host sandbox or IndexedDB and open PDF.js locally.
  const loader = openDocument ?? openPdfDocument
  useEffect(() => {
    const controller = new AbortController()
    let disposed = false
    setPdfState('loading')
    const load = async (): Promise<void> => {
      let bytes: Uint8Array | null = null
      if (readSheetBytes !== undefined) {
        bytes = await readSheetBytes(sheet.fileName)
      } else if (sheet.storage === 'indexeddb') {
        bytes = await readStoredSheetBytes(sheet.fileName)
      } else {
        try {
          const response = await remote.readStudySheetPdf({ sessionId, fileName: sheet.fileName })
          const payload = unwrapRemote<{ data: Uint8Array }>(response)
          if (payload !== undefined && payload.data !== undefined) bytes = new Uint8Array(payload.data)
        } catch { bytes = null }
        if (bytes === null) bytes = await readStoredSheetBytes(sheet.fileName)
      }
      if (controller.signal.aborted) return
      if (bytes === null || bytes.byteLength === 0) { setPdfState('missing'); return }
      try {
        const opened = await loader(bytes, controller.signal)
        if (disposed || controller.signal.aborted) { void opened.dispose(); return }
        sessionRef.current = opened
        const count = Math.max(1, opened.document.numPages)
        setNumPages(count)
        setPage(prev => Math.min(Math.max(1, prev), count))
        setPdfState('ready')
      } catch {
        if (!controller.signal.aborted) setPdfState('error')
      }
    }
    void load().catch(() => { if (!controller.signal.aborted) setPdfState('error') })
    return () => {
      disposed = true
      controller.abort()
      const active = sessionRef.current
      sessionRef.current = null
      if (active !== null) void active.dispose()
    }
  }, [sheet.fileName, sheet.storage, loader, readSheetBytes, remote, sessionId])

  // Track viewport container width for Fit width via ResizeObserver when available.
  useEffect(() => {
    const element = canvasViewportRef.current
    if (element === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(entries => {
      const first = entries[0]
      if (first !== undefined && first.contentRect.width > 0) setContainerWidth(first.contentRect.width)
    })
    observer.observe(element)
    if (element.clientWidth > 0) setContainerWidth(element.clientWidth)
    return () => observer.disconnect()
  }, [pdfState])

  // Draw the current page onto canvas, cancelling any in-flight render on change.
  useEffect(() => {
    if (pdfState !== 'ready') return
    let cancelled = false
    let task: { promise: Promise<unknown>; cancel(): void } | undefined
    const renderPage = async (): Promise<void> => {
      const session = sessionRef.current
      const canvas = canvasRef.current
      /* v8 ignore next -- sessionRef is set before pdfState becomes ready and both refs stay attached until unmount. */
      if (session === null || canvas === null) return
      try {
        const pdfPage = await session.document.getPage(page)
        if (cancelled) return
        let scale = manualScale
        if (fitWidth) {
          const unitWidth = pdfPage.getViewport({ scale: 1 }).width || 600
          scale = Math.max(0.35, Math.min(3, (containerWidth - 32) / unitWidth))
        }
        const viewport = pdfPage.getViewport({ scale })
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr))
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr))
        canvas.style.width = `${Math.max(1, Math.floor(viewport.width))}px`
        canvas.style.height = `${Math.max(1, Math.floor(viewport.height))}px`
        setCurrentScale(scale)
        const nextTask = pdfPage.render({
          canvas,
          viewport,
          ...(dpr !== 1 ? { transform: [dpr, 0, 0, dpr, 0, 0] } : {}),
        })
        task = nextTask
        await nextTask.promise
      } catch (error) {
        // Render cancellation during rapid Prev/Next/zoom is expected and silent.
        const name = typeof error === 'object' && error !== null && 'name' in error ? (error as { name?: unknown }).name : ''
        if (!cancelled && name !== 'RenderingCancelledException') setPdfState('error')
      }
    }
    void renderPage()
    return () => {
      cancelled = true
      try { task?.cancel() } catch (_cancelError) {
        // The render task already settled or rejected before cleanup ran.
      }
    }
  }, [pdfState, page, fitWidth, manualScale, containerWidth])

  const goToPage = useCallback((target: number): void => {
    const clamped = Math.max(1, Math.min(numPages, target))
    setPage(clamped)
    schedulePagePersist()
  }, [numPages, schedulePagePersist])

  const askAboutPage = useCallback(async (): Promise<void> => {
    let excerpt = ''
    const session = sessionRef.current
    if (session !== null && pdfState === 'ready') {
      try {
        const pdfPage = await session.document.getPage(page)
        const content = await pdfPage.getTextContent()
        const chunks: string[] = []
        for (const item of content.items) {
          if (typeof (item as { str?: unknown }).str === 'string') chunks.push((item as { str: string }).str)
        }
        excerpt = chunks.join(' ').replace(/\s+/g, ' ').trim().slice(0, 1400)
      } catch { excerpt = '' }
    }
    const prompt = excerpt !== ''
      ? t('sheets.askPagePrompt', { title: sheet.title, page, excerpt })
      : t('sheets.askPageFallbackPrompt', { title: sheet.title, page })
    if (inputActions !== undefined) {
      inputActions.setDraft(prompt)
      inputActions.submit()
    }
  }, [pdfState, page, t, sheet.title, inputActions])

  return (
    <section className={css.viewerWrap} aria-label={sheet.title}>
      <div className={css.viewerBar}>
        <div className={css.viewerBackGroup}>
          <button type="button" className={css.btn} onClick={onBack}>{t('sheets.backToSheets')}</button>
          <span className={css.viewerTitle}>{sheet.title}</span>
          <span className={css.tag}>{t('sheets.libraryTitle')}</span>
        </div>
      </div>

      <div className={`${css.card} ${css.readerPane}`}>
        <div className={css.pdfToolbar}>
          <div className={css.pdfToolbarGroup}>
            <button type="button" className={css.btn} disabled={pdfState !== 'ready' || page <= 1} onClick={() => goToPage(page - 1)}>
              {t('pdf.prevPage')}
            </button>
            <span className={css.pageLabel}>{t('pdf.pageIndicator', { page: pdfState === 'ready' ? page : 1, total: pdfState === 'ready' ? numPages : 0 })}</span>
            <button
              type="button"
              className={css.btn}
              disabled={pdfState !== 'ready' || page >= numPages}
              onClick={() => goToPage(page + 1)}
            >
              {t('pdf.nextPage')}
            </button>
          </div>
          <div className={css.pdfToolbarGroup}>
            <button
              type="button"
              className={css.btn}
              aria-label={t('pdf.zoomOut')}
              title={t('pdf.zoomOut')}
              disabled={pdfState !== 'ready'}
              onClick={() => { setManualScale(Math.max(0.4, Math.round(((fitWidth ? currentScale : manualScale) - 0.2) * 10) / 10)); setFitWidth(false) }}
            >
              <span aria-hidden="true">−</span>
            </button>
            <span className={css.pageLabel}>{Math.round(currentScale * 100)}%</span>
            <button
              type="button"
              className={css.btn}
              aria-label={t('pdf.zoomIn')}
              title={t('pdf.zoomIn')}
              disabled={pdfState !== 'ready'}
              onClick={() => { setManualScale(Math.min(3, Math.round(((fitWidth ? currentScale : manualScale) + 0.2) * 10) / 10)); setFitWidth(false) }}
            >
              <span aria-hidden="true">+</span>
            </button>
            <button
              type="button"
              className={css.btn}
              data-active={fitWidth}
              aria-pressed={fitWidth}
              onClick={() => setFitWidth(value => !value)}
            >
              {t('pdf.fitWidth')}
            </button>
          </div>
        </div>
        <div className={css.pdfCanvasViewport} ref={canvasViewportRef}>
          {pdfState === 'loading' && <p className={css.muted}>{t('pdf.loadingPdf')}</p>}
          {(pdfState === 'missing' || pdfState === 'error') && (
            <p className={css.muted} role="status">{pdfState === 'missing' ? t('pdf.pdfMissing') : t('pdf.pdfError')}</p>
          )}
          <canvas
            ref={canvasRef}
            className={css.pdfPageCanvas}
            data-page={page}
            hidden={pdfState !== 'ready'}
          />
        </div>
        <div className={css.sheetFooter}>
          <button type="button" className={css.btn} onClick={() => { void askAboutPage() }}>{t('sheets.askPage')}</button>
          <button type="button" className={css.btn} onClick={onAddFlashcard}>{t('sheets.addFlashcard')}</button>
        </div>
      </div>
    </section>
  )
}
