/**
 * Split-screen local PDF exam viewer with an auto-saving Optical Answer Sheet.
 * Left: PDF.js canvas from Host or IndexedDB bytes (Prev/Next, zoom, Fit width, Ask tutor about this page).
 * Right: pre-start setup -> timed sheet (countdown/stopwatch, YKS option) -> answer key -> results & review.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { TypertClientRemote } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-exam-engine/remote'
import type {
  ExamCategory, ExamOrigin, ExamStorageKind, LibraryExamSummary, PdfExamConfig, PdfExamProgress, PdfExamRecord,
  PdfExamResult, PracticeState,
} from '@deepseek-ai/dsh-exam-engine/types'
import type { ExamEngineKey } from './locales.ts'
import {
  choiceLetters, choiceRangeLabel, clampDurationMinutes, clampQuestionCount, countAnswered, DEFAULT_DURATION_MINUTES,
  DEFAULT_QUESTION_COUNT, gradeOpticalAnswers, hasCompleteAnswerKey, isChoiceLetter, MAX_DURATION_MINUTES,
  MAX_QUESTION_COUNT, MIN_DURATION_MINUTES, MIN_QUESTION_COUNT, normalizeChoiceCount, parseAnswerKey,
} from './optical.ts'
import { examOriginForRow, formatNet, formatTimer } from './pdf-model.ts'
import { cachePdfRecord, readStoredPdfBytes } from './pdf-store.ts'
import { openPdfDocument } from './pdf-runtime.ts'
import type { PdfDocumentSession } from './pdf-runtime.ts'
import css from './PracticeView.module.css'

type RemoteFace = TypertClientRemote['examEngine']
type Translate = (key: ExamEngineKey, params?: Record<string, unknown>) => string

export interface PdfExamViewerProps {
  readonly row: LibraryExamSummary
  readonly sessionId: ConvViewProps['sessionId']
  readonly remote: RemoteFace
  readonly inputActions: ConvViewProps['inputActions']
  readonly t: Translate
  readonly onBack: () => void
  readonly onRecordChange: (record: PdfExamRecord, hostState?: PracticeState) => void
  readonly history?: PdfExamRecord['history']
  /** Test seam for opening PDF bytes; production uses the local PDF.js runtime. */
  readonly openDocument?: ((bytes: Uint8Array, signal: AbortSignal) => Promise<PdfDocumentSession>) | undefined
  /** Optional override for reading PDF bytes (e.g. session memory cache alongside IndexedDB). */
  readonly readPdfBytes?: ((fileName: string, storage: ExamStorageKind) => Promise<Uint8Array | null>) | undefined
}

type SheetMode = 'setup' | 'active' | 'key' | 'review'

function initialConfigFor(row: LibraryExamSummary): PdfExamConfig {
  if (row.config !== undefined) return row.config
  return {
    questionCount: row.questionCount > 0 ? row.questionCount : DEFAULT_QUESTION_COUNT,
    choiceCount: 5,
    timerMode: 'countdown',
    durationSeconds: DEFAULT_DURATION_MINUTES * 60,
    yksPenalty: true,
  }
}

function initialModeFor(row: LibraryExamSummary): SheetMode {
  if (row.status === 'completed' && row.lastResult !== undefined) return 'review'
  if (row.status === 'in-progress') return 'active'
  return 'setup'
}

function unwrapValue<T>(response: unknown): T | undefined {
  if (typeof response !== 'object' || response === null) return undefined
  const record = response as Record<string, unknown>
  if (record.ok === false) return undefined
  if ('value' in record && record.value !== undefined) return record.value as T
  return response as T
}

/** Build a clean `PdfExamRecord` suitable for Host schema validation and IndexedDB cloning. */
function reviewBubbleMark(chosen: string | undefined, keyLetter: string | undefined): string {
  if (chosen === undefined) return '—'
  return chosen === keyLetter ? '✓' : '✗'
}

function reviewBubbleState(chosen: string | undefined, keyLetter: string | undefined): string {
  if (chosen === undefined) return 'blank'
  return chosen === keyLetter ? 'correct' : 'wrong'
}

function buildRecordFrom(
  row: LibraryExamSummary,
  config: PdfExamConfig,
  status: PdfExamRecord['status'],
  now: number,
  extras: { progress?: PdfExamProgress; lastResult?: PdfExamResult; history?: PdfExamRecord['history'] },
): PdfExamRecord {
  const origin: ExamOrigin = examOriginForRow(row)
  const key = row.storage === 'indexeddb' && !row.key.startsWith('idb:') ? `idb:${row.fileName}` : row.key
  return {
    key,
    fileName: row.fileName,
    title: row.title,
    category: row.category,
    origin,
    size: row.size,
    status,
    updatedAt: now,
    config,
    ...(extras.progress !== undefined ? { progress: extras.progress } : {}),
    ...(extras.lastResult !== undefined ? { lastResult: extras.lastResult } : {}),
    ...(extras.history !== undefined ? { history: extras.history } : {}),
  }
}

/** Render one PDF document on a canvas (and re-render on page / scale / container width changes). */
export function PdfExamViewer({
  row, sessionId, remote, inputActions, t, onBack, onRecordChange, openDocument, readPdfBytes, history,
}: PdfExamViewerProps): ReactNode {
  const initialMode = useMemo(() => initialModeFor(row), [row])
  const initialProgress = row.progress
  const initialResult = row.status === 'completed' ? row.lastResult : undefined

  const [mode, setMode] = useState<SheetMode>(initialMode)
  const [config, setConfig] = useState<PdfExamConfig>(() => initialConfigFor(row))
  const [durationMinutes, setDurationMinutes] = useState<number>(() => {
    const secs = initialConfigFor(row).durationSeconds
    return Math.max(MIN_DURATION_MINUTES, Math.round(secs / 60))
  })
  const [answers, setAnswers] = useState<Record<string, string>>(() => ({ ...initialProgress?.answers }))
  const [flags, setFlags] = useState<readonly number[]>(() => [...(initialProgress?.flags ?? [])])
  const [activeQuestion, setActiveQuestion] = useState(1)
  const [elapsedSeconds, setElapsedSeconds] = useState(() => Math.max(0, Math.floor(initialProgress?.elapsedSeconds ?? 0)))
  const [paused, setPaused] = useState(() => initialMode === 'active' ? Boolean(initialProgress?.paused) : false)
  const [timeUp, setTimeUp] = useState(false)
  const [page, setPage] = useState(() => Math.max(1, Math.floor(initialProgress?.page ?? 1)))
  const [numPages, setNumPages] = useState(1)
  const [fitWidth, setFitWidth] = useState(true)
  const [manualScale, setManualScale] = useState(1)
  const [currentScale, setCurrentScale] = useState(1)
  const [containerWidth, setContainerWidth] = useState(720)
  const [pdfState, setPdfState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading')
  const [pdfErrorDetail, setPdfErrorDetail] = useState(false)
  const [lastResult, setLastResult] = useState<PdfExamResult | undefined>(initialResult)
  const [historyCache, setHistoryCache] = useState<PdfExamRecord['history']>(history)

  const [keyTab, setKeyTab] = useState<'paste' | 'tap'>('paste')
  const [pasteText, setPasteText] = useState('')
  const [keyMap, setKeyMap] = useState<Record<string, string>>(() => ({ ...initialResult?.answerKey }))
  const [keyFeedback, setKeyFeedback] = useState<'idle' | 'incomplete' | 'valid'>('idle')
  const [pasteError, setPasteError] = useState(false)
  const [scoringBusy, setScoringBusy] = useState(false)

  const elapsedRef = useRef(elapsedSeconds)
  elapsedRef.current = elapsedSeconds
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const canvasViewportRef = useRef<HTMLDivElement | null>(null)
  const sessionRef = useRef<PdfDocumentSession | null>(null)
  const rowRefs = useRef<Record<number, HTMLDivElement | null>>({})
  const durationMinutesText = `${durationMinutes}`

  const questionCount = config.questionCount
  const choiceCount = config.choiceCount
  const letters = useMemo(() => choiceLetters(choiceCount), [choiceCount])
  const answeredCount = useMemo(() => countAnswered(answers, questionCount, choiceCount), [answers, questionCount, choiceCount])

  const remainingSeconds = Math.max(0, config.durationSeconds - elapsedSeconds)
  const clockSeconds = config.timerMode === 'countdown' ? remainingSeconds : elapsedSeconds

  const latestRef = useRef({
    answers, flags, page, elapsedSeconds, paused, timeUp, config, lastResult, historyCache,
  })
  latestRef.current = {
    answers, flags, page, elapsedSeconds, paused, timeUp, config, lastResult, historyCache,
  }
  const saveTimerRef = useRef<number | undefined>(undefined)
  const dirtyStatusRef = useRef<PdfExamRecord['status'] | undefined>(undefined)

  // Persist progress in IndexedDB cache and mirror to Workspace Host via `savePdfExamProgress`
  // (Host accepts both `host:` and `idb:` keys; failures degrade cleanly to IndexedDB cache).
  const writeProgress = useCallback((
    status: PdfExamRecord['status'],
    overrides: {
      readonly answers?: Record<string, string>
      readonly flags?: readonly number[]
      readonly elapsed?: number
      readonly pausedNow?: boolean
      readonly currentPage?: number
      readonly nextConfig?: PdfExamConfig
    } = {},
    notifyParent = true,
  ): PdfExamRecord => {
    const current = latestRef.current
    const now = Date.now()
    const progress: PdfExamProgress = {
      answers: overrides.answers ?? current.answers,
      flags: overrides.flags ?? current.flags,
      page: overrides.currentPage ?? current.page,
      elapsedSeconds: overrides.elapsed ?? current.elapsedSeconds,
      paused: overrides.pausedNow ?? current.paused,
      startedAt: initialProgress?.startedAt ?? now,
      updatedAt: now,
    }
    const record = buildRecordFrom(row, overrides.nextConfig ?? current.config, status, now, {
      progress,
      ...(current.lastResult !== undefined ? { lastResult: current.lastResult } : {}),
      ...(current.historyCache !== undefined ? { history: current.historyCache } : {}),
    })
    void cachePdfRecord(record)
    if (notifyParent) onRecordChange(record)
    void remote.savePdfExamProgress({ sessionId, record }).then(response => {
      const updatedState = unwrapValue<PracticeState>(response)
      if (notifyParent && updatedState !== undefined) onRecordChange(record, updatedState)
    }).catch(() => undefined)
    return record
  }, [row, initialProgress, onRecordChange, remote, sessionId])

  const writeRef = useRef(writeProgress)
  writeRef.current = writeProgress

  const clearSaveTimer = useCallback((): void => {
    if (saveTimerRef.current !== undefined) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = undefined
    }
  }, [])

  const flushProgress = useCallback((): void => {
    clearSaveTimer()
    const status = dirtyStatusRef.current
    if (status === undefined) return
    dirtyStatusRef.current = undefined
    writeRef.current(status)
  }, [clearSaveTimer])

  const scheduleProgressSave = useCallback((status: PdfExamRecord['status']): void => {
    dirtyStatusRef.current = status
    clearSaveTimer()
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = undefined
      const pending = dirtyStatusRef.current
      dirtyStatusRef.current = undefined
      /* v8 ignore next -- dirtyStatusRef is always cleared together with clearSaveTimer, so a firing timer has a pending status. */
      if (pending !== undefined) writeRef.current(pending)
    }, 600)
  }, [clearSaveTimer])

  // Flush any debounced pending snapshot when leaving the viewer so library rows show Resume right away.
  const flushOnLeaveRef = useRef(flushProgress)
  flushOnLeaveRef.current = flushProgress
  useEffect(() => () => { flushOnLeaveRef.current() }, [])

  const handleBack = useCallback((): void => {
    if (mode === 'active') {
      dirtyStatusRef.current = undefined
      clearSaveTimer()
      writeRef.current('in-progress')
    } else {
      flushProgress()
    }
    onBack()
  }, [mode, clearSaveTimer, onBack, flushProgress])

  // Live timer: only advances while actively taking the sheet and not paused.
  useEffect(() => {
    if (mode !== 'active' || paused || timeUp) return
    const handle = window.setInterval(() => {
      const nextElapsed = elapsedRef.current + 1
      elapsedRef.current = nextElapsed
      if (config.timerMode === 'countdown' && nextElapsed >= config.durationSeconds) {
        elapsedRef.current = config.durationSeconds
        setElapsedSeconds(config.durationSeconds)
        setTimeUp(true)
        setPaused(true)
        writeRef.current('in-progress', { elapsed: config.durationSeconds, pausedNow: true })
      } else {
        setElapsedSeconds(nextElapsed)
      }
    }, 1000)
    return () => window.clearInterval(handle)
  }, [mode, paused, timeUp, config.timerMode, config.durationSeconds])

  // Periodic timer checkpoint every 5 seconds while running (without parent re-render churn on ticks).
  useEffect(() => {
    if (mode !== 'active' || paused || timeUp) return
    const handle = window.setInterval(() => {
      writeRef.current('in-progress', { elapsed: elapsedRef.current, pausedNow: false }, false)
    }, 5000)
    return () => window.clearInterval(handle)
  }, [mode, paused, timeUp])

  // Load PDF bytes from Host sandbox or IndexedDB and open PDF.js locally.
  const loader = openDocument ?? openPdfDocument
  useEffect(() => {
    const controller = new AbortController()
    let disposed = false
    setPdfState('loading')
    setPdfErrorDetail(false)
    const load = async (): Promise<void> => {
      let bytes: Uint8Array | null = null
      if (readPdfBytes !== undefined) {
        bytes = await readPdfBytes(row.fileName, row.storage)
      } else if (row.storage === 'indexeddb') {
        bytes = await readStoredPdfBytes(row.fileName)
      } else {
        try {
          const response = await remote.readExamPdf({ sessionId, fileName: row.fileName })
          const payload = unwrapValue<{ data: Uint8Array }>(response)
          if (payload !== undefined && payload.data !== undefined) bytes = new Uint8Array(payload.data)
        } catch { bytes = null }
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
  }, [row.fileName, row.storage, loader, readPdfBytes, remote, sessionId])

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
        setPdfErrorDetail(false)
      } catch (error) {
        // Render cancellation during rapid Prev/Next/zoom is expected and silent.
        const name = typeof error === 'object' && error !== null && 'name' in error ? (error as { name?: unknown }).name : ''
        if (!cancelled && name !== 'RenderingCancelledException') setPdfErrorDetail(true)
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

  const goToPdfPage = useCallback((target: number): void => {
    const nextPage = Math.max(1, Math.min(numPages, target))
    setPage(nextPage)
    if (mode === 'active') scheduleProgressSave('in-progress')
  }, [numPages, mode, scheduleProgressSave])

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
      ? t('pdf.askPagePrompt', { title: row.title, page, excerpt })
      : t('pdf.askPageFallbackPrompt', { title: row.title, page })
    if (inputActions !== undefined) {
      inputActions.setDraft(prompt)
      inputActions.submit()
    }
  }, [pdfState, page, t, row.title, inputActions])

  const chooseLetter = useCallback((question: number, letter: string): void => {
    if (mode !== 'active' || paused || timeUp || !isChoiceLetter(letter, choiceCount)) return
    setActiveQuestion(question)
    const next = { ...latestRef.current.answers, [String(question)]: letter }
    latestRef.current = { ...latestRef.current, answers: next }
    setAnswers(next)
    scheduleProgressSave('in-progress')
  }, [mode, paused, timeUp, choiceCount, scheduleProgressSave])

  const clearActive = useCallback((): void => {
    if (mode !== 'active' || paused || timeUp) return
    const activeKey = String(activeQuestion)
    const next = Object.fromEntries(Object.entries(answers).filter(([key]) => key !== activeKey))
    latestRef.current = { ...latestRef.current, answers: next }
    setAnswers(next)
    scheduleProgressSave('in-progress')
  }, [mode, paused, timeUp, answers, activeQuestion, scheduleProgressSave])

  const toggleFlag = useCallback((question: number): void => {
    if (mode !== 'active' || paused || timeUp) return
    const next = flags.includes(question) ? flags.filter(item => item !== question) : [...flags, question].sort((a, b) => a - b)
    latestRef.current = { ...latestRef.current, flags: next }
    setFlags(next)
    scheduleProgressSave('in-progress')
  }, [mode, paused, timeUp, flags, scheduleProgressSave])

  const togglePause = useCallback((): void => {
    if (mode !== 'active' || timeUp) return
    const nextPaused = !paused
    clearSaveTimer()
    dirtyStatusRef.current = undefined
    setPaused(nextPaused)
    writeRef.current('in-progress', { pausedNow: nextPaused, elapsed: elapsedRef.current })
  }, [mode, timeUp, paused, clearSaveTimer])

  const jumpToQuestion = useCallback((question: number): void => {
    setActiveQuestion(question)
    const rowNode = rowRefs.current[question]
    if (rowNode !== null && rowNode !== undefined && typeof rowNode.scrollIntoView === 'function') {
      rowNode.scrollIntoView({ block: 'nearest' })
    }
  }, [])

  const beginSession = useCallback((): void => {
    setAnswers({})
    setFlags([])
    setActiveQuestion(1)
    setKeyMap({})
    setPasteText('')
    setPasteError(false)
    latestRef.current = { ...latestRef.current, answers: {}, flags: [] }
    const cleanCount = clampQuestionCount(config.questionCount)
    const cleanDuration = config.timerMode === 'countdown' ? clampDurationMinutes(durationMinutes) * 60 : config.durationSeconds
    const nextConfig: PdfExamConfig = {
      questionCount: cleanCount,
      choiceCount: normalizeChoiceCount(choiceCount),
      timerMode: config.timerMode,
      durationSeconds: cleanDuration,
      yksPenalty: config.yksPenalty,
    }
    setConfig(nextConfig)
    setDurationMinutes(Math.round(cleanDuration / 60))
    setMode('active')
    setPaused(false)
    setTimeUp(false)
    elapsedRef.current = 0
    setElapsedSeconds(0)
    writeRef.current('in-progress', { answers: {}, flags: [], elapsed: 0, pausedNow: false, nextConfig })
  }, [config, durationMinutes, choiceCount])

  const finishScoring = useCallback(async (): Promise<void> => {
    if (!hasCompleteAnswerKey(keyMap, questionCount, choiceCount)) {
      setKeyFeedback('incomplete')
      return
    }
    setScoringBusy(true)
    try {
      const cleanKeyMap = Object.fromEntries(
        Array.from({ length: questionCount }, (_, index) => [String(index + 1), keyMap[String(index + 1)] as string]),
      )
      let gradedResult: PdfExamResult | undefined
      let hostState: PracticeState | undefined
      try {
        const response = await remote.gradePdfExam({
          sessionId,
          key: row.key,
          fileName: row.fileName,
          title: row.title,
          category: row.category,
          origin: examOriginForRow(row),
          size: row.size,
          config,
          answers,
          answerKey: cleanKeyMap,
        })
        const payload = unwrapValue<{ state: PracticeState; result: PdfExamResult }>(response)
        if (payload !== undefined && payload.result !== undefined) {
          gradedResult = payload.result
          hostState = payload.state
        }
      } catch { gradedResult = undefined }

      const now = Date.now()
      const priorHistory = historyCache ?? history ?? []
      let effectiveHistory: PdfExamRecord['history']
      if (gradedResult === undefined) {
        const graded = gradeOpticalAnswers({
          questionCount, choiceCount, yksPenalty: config.yksPenalty, answers, answerKey: cleanKeyMap,
        })
        gradedResult = {
          correct: graded.correct,
          wrong: graded.wrong,
          blank: graded.blank,
          net: graded.net,
          wrongItems: graded.wrongItems,
          blankItems: graded.blankItems,
          answers,
          answerKey: cleanKeyMap,
          resolvedItems: [],
          category: row.category as ExamCategory,
          completedAt: now,
        }
        effectiveHistory = [...priorHistory, {
          completedAt: now, correct: gradedResult.correct, wrong: gradedResult.wrong,
          blank: gradedResult.blank, net: gradedResult.net,
        }].slice(-30)
        const record = buildRecordFrom(row, config, 'completed', now, { lastResult: gradedResult, history: effectiveHistory })
        void cachePdfRecord(record)
        void remote.savePdfExamProgress({ sessionId, record }).catch(() => undefined)
        onRecordChange(record)
      } else {
        const hostRecord = (hostState?.pdfExams ?? []).find(item => item.key === row.key)
        effectiveHistory = hostRecord?.history ?? [...priorHistory, {
          completedAt: gradedResult.completedAt, correct: gradedResult.correct,
          wrong: gradedResult.wrong, blank: gradedResult.blank, net: gradedResult.net,
        }].slice(-30)
        const record = hostRecord ?? buildRecordFrom(row, config, 'completed', now, { lastResult: gradedResult, history: effectiveHistory })
        onRecordChange(record, hostState)
      }
      setHistoryCache(effectiveHistory)
      setLastResult(gradedResult)
      setPaused(true)
      setMode('review')
    } finally {
      setScoringBusy(false)
    }
  }, [keyMap, questionCount, choiceCount, remote, sessionId, row, config, answers, historyCache, history, onRecordChange])

  const startNewAttempt = useCallback((): void => {
    setAnswers({})
    setFlags([])
    setActiveQuestion(1)
    elapsedRef.current = 0
    setElapsedSeconds(0)
    setPaused(false)
    setTimeUp(false)
    setKeyMap({})
    setPasteText('')
    setKeyFeedback('idle')
    setPasteError(false)
    setMode('setup')
  }, [])

  const handlePasteChange = useCallback((value: string): void => {
    setPasteText(value)
    setKeyFeedback('idle')
    if (value.trim() === '') { setKeyMap({}); setPasteError(false); return }
    const parsed = parseAnswerKey(value, questionCount, choiceCount)
    setPasteError(parsed.error !== undefined)
    setKeyMap(parsed.key)
  }, [questionCount, choiceCount])

  const validateKeyNow = useCallback((): void => {
    if (keyTab === 'paste' && pasteText.trim() !== '') {
      const parsed = parseAnswerKey(pasteText, questionCount, choiceCount)
      if (parsed.error !== undefined && parsed.error !== 'empty') {
        setPasteError(true)
        setKeyFeedback('incomplete')
        return
      }
      setPasteError(false)
      setKeyMap(parsed.key)
      setKeyFeedback(hasCompleteAnswerKey(parsed.key, questionCount, choiceCount) ? 'valid' : 'incomplete')
      return
    }
    setPasteError(false)
    setKeyFeedback(hasCompleteAnswerKey(keyMap, questionCount, choiceCount) ? 'valid' : 'incomplete')
  }, [keyTab, pasteText, questionCount, choiceCount, keyMap])

  const keyFilled = countAnswered(keyMap, questionCount, choiceCount)

  // Group rows by category once in render (cheap for <=200 items) without extra hooks in loops.
  const reviewMode = mode === 'review'
  const reviewResult = lastResult ?? row.lastResult

  const renderSetup = (): ReactNode => (
    <div className={css.setupForm}>
      <h3 className={css.cardTitle}>{t('pdf.setupHeading')}</h3>
      <div className={css.fieldStack}>
        <label className={css.fieldLabel} htmlFor="pdf-setup-count">{t('pdf.setupQuestionCount')}</label>
        <input
          id="pdf-setup-count"
          type="number"
          className={css.input}
          min={MIN_QUESTION_COUNT}
          max={MAX_QUESTION_COUNT}
          value={config.questionCount}
          onChange={event => {
            const nextCount = clampQuestionCount(Number(event.currentTarget.value))
            setConfig(prev => ({ ...prev, questionCount: nextCount }))
          }}
        />
      </div>
      <div className={css.fieldStack}>
        <span className={css.fieldLabel}>{t('pdf.setupChoiceCount')}</span>
        <div className={css.togglePair} role="group" aria-label={t('pdf.setupChoiceCount')}>
          {[4, 5].map(count => (
            <button
              key={count}
              type="button"
              className={css.btn}
              data-active={choiceCount === count}
              aria-pressed={choiceCount === count}
              onClick={() => setConfig(prev => ({ ...prev, choiceCount: count }))}
            >
              {choiceRangeLabel(count)}
            </button>
          ))}
        </div>
      </div>
      <div className={css.fieldStack}>
        <span className={css.fieldLabel}>{t('pdf.setupTimerMode')}</span>
        <div className={css.togglePair} role="group" aria-label={t('pdf.setupTimerMode')}>
          <button
            type="button"
            className={css.btn}
            data-active={config.timerMode === 'countdown'}
            aria-pressed={config.timerMode === 'countdown'}
            onClick={() => setConfig(prev => ({ ...prev, timerMode: 'countdown' }))}
          >
            {t('pdf.timerCountdown')}
          </button>
          <button
            type="button"
            className={css.btn}
            data-active={config.timerMode === 'stopwatch'}
            aria-pressed={config.timerMode === 'stopwatch'}
            onClick={() => setConfig(prev => ({ ...prev, timerMode: 'stopwatch' }))}
          >
            {t('pdf.timerStopwatch')}
          </button>
        </div>
      </div>
      {config.timerMode === 'countdown' && (
        <div className={css.fieldStack}>
          <label className={css.fieldLabel} htmlFor="pdf-setup-minutes">{t('pdf.setupDurationMinutes')}</label>
          <input
            id="pdf-setup-minutes"
            type="number"
            className={css.input}
            min={MIN_DURATION_MINUTES}
            max={MAX_DURATION_MINUTES}
            value={durationMinutesText}
            onChange={event => setDurationMinutes(clampDurationMinutes(Number(event.currentTarget.value)))}
          />
        </div>
      )}
      <label className={css.checkRow}>
        <input
          type="checkbox"
          checked={config.yksPenalty}
          onChange={event => {
            const nextPenalty = event.currentTarget.checked
            setConfig(prev => ({ ...prev, yksPenalty: nextPenalty }))
          }}
        />
        <span>{t('pdf.yksRule')}</span>
      </label>
      <button type="button" className={css.btn} data-active="true" onClick={beginSession}>{t('pdf.beginExam')}</button>
    </div>
  )

  const renderKeyStep = (): ReactNode => (
    <div className={css.setupForm}>
      <h3 className={css.cardTitle}>{t('pdf.keyHeading')}</h3>
      <div className={css.togglePair} role="group" aria-label={t('pdf.keyHeading')}>
        <button
          type="button"
          className={css.btn}
          data-active={keyTab === 'paste'}
          aria-pressed={keyTab === 'paste'}
          onClick={() => setKeyTab('paste')}
        >
          {t('pdf.keyTabPaste')}
        </button>
        <button
          type="button"
          className={css.btn}
          data-active={keyTab === 'tap'}
          aria-pressed={keyTab === 'tap'}
          onClick={() => setKeyTab('tap')}
        >
          {t('pdf.keyTabTap')}
        </button>
      </div>
      {keyTab === 'paste' ? (
        <div className={css.fieldStack}>
          <label className={css.fieldLabel} htmlFor="pdf-answer-key-input">{t('pdf.keyPasteLabel')}</label>
          <textarea
            id="pdf-answer-key-input"
            className={css.textarea}
            value={pasteText}
            placeholder={t('pdf.keyPastePlaceholder')}
            onChange={event => handlePasteChange(event.currentTarget.value)}
          />
        </div>
      ) : (
        <div className={css.fieldStack}>
          <p className={css.muted}>{t('pdf.keyTapHint')}</p>
          <div className={css.bubbleRows}>
            {Array.from({ length: questionCount }, (_, index) => {
              const question = index + 1
              return (
                <div className={css.keyRow} key={question}>
                  <span className={css.bubbleNum}>{question}</span>
                  <div className={css.bubbles}>
                    {letters.map(letter => (
                      <button
                        key={letter}
                        type="button"
                        className={css.bubble}
                        data-selected={keyMap[String(question)] === letter}
                        aria-pressed={keyMap[String(question)] === letter}
                        aria-label={t('pdf.bubbleAriaLabel', { number: question, letter })}
                        onClick={() => {
                          setKeyMap(prev => ({ ...prev, [String(question)]: letter }))
                          setKeyFeedback('idle')
                          setPasteError(false)
                        }}
                      >
                        {letter}
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
      <p className={css.muted}>{t('pdf.keyFilled', { filled: keyFilled, total: questionCount })}</p>
      {pasteError && <p className={css.muted} role="alert">{t('pdf.keyPasteError')}</p>}
      {keyFeedback === 'incomplete' && (
        <p className={css.notice} role="status">
          {t('pdf.keyMissingNotice', { missing: questionCount - keyFilled, total: questionCount })}
        </p>
      )}
      {keyFeedback === 'valid' && (
        <p className={css.notice} role="status">{t('pdf.keyValidNotice')}</p>
      )}
    </div>
  )

  const renderActiveSheet = (): ReactNode => (
    <div className={css.sheetScroll}>
      {timeUp && <p className={css.notice} role="status">{t('pdf.timeUpBanner')}</p>}
      {!timeUp && paused && <p className={css.notice} role="status">{t('pdf.pausedBanner')}</p>}
      <p className={css.muted}>{t('pdf.answeredProgress', { answered: answeredCount, total: questionCount })}</p>
      <div className={css.gridJump} role="group" aria-label={t('pdf.questionGridLabel')}>
        {Array.from({ length: questionCount }, (_, index) => {
          const question = index + 1
          const chosen = answers[String(question)]
          const isAnswered = isChoiceLetter(chosen, choiceCount)
          const flagged = flags.includes(question)
          return (
            <button
              key={question}
              type="button"
              className={css.jumpCell}
              data-answered={isAnswered}
              data-current={activeQuestion === question}
              aria-label={t('pdf.jumpToQuestion', { number: question })}
              onClick={() => jumpToQuestion(question)}
            >
              {question}
              {flagged && <span className={css.flagDot} aria-hidden="true" />}
            </button>
          )
        })}
      </div>
      <div className={css.sheetActions}>
        <span className={css.fieldLabel}>{t('pdf.activeQuestion', { number: activeQuestion })}</span>
        <div className={css.actionsRow}>
          <button type="button" className={css.btn} disabled={paused || timeUp} onClick={clearActive}>{t('pdf.clearAnswer')}</button>
          <button
            type="button"
            className={css.btn}
            data-active={flags.includes(activeQuestion)}
            aria-pressed={flags.includes(activeQuestion)}
            disabled={paused || timeUp}
            onClick={() => toggleFlag(activeQuestion)}
          >
            {t('pdf.flagQuestion')}
          </button>
        </div>
      </div>
      <div className={css.bubbleRows}>
        {Array.from({ length: questionCount }, (_, index) => {
          const question = index + 1
          const chosen = answers[String(question)]
          return (
            <div
              key={question}
              ref={node => { rowRefs.current[question] = node }}
              className={css.bubbleRow}
              data-question={question}
              data-current={activeQuestion === question}
              role="group"
              aria-label={t('pdf.activeQuestion', { number: question })}
            >
              <span className={css.bubbleNum} onClick={() => { if (!paused && !timeUp) setActiveQuestion(question) }}>{question}</span>
              <div className={css.bubbles}>
                {letters.map(letter => (
                  <button
                    key={letter}
                    type="button"
                    className={css.bubble}
                    data-selected={chosen === letter}
                    aria-pressed={chosen === letter}
                    aria-label={t('pdf.bubbleAriaLabel', { number: question, letter })}
                    disabled={paused || timeUp}
                    onClick={() => chooseLetter(question, letter)}
                  >
                    {letter}
                  </button>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )

  const renderReviewSheet = (): ReactNode => {
    /* v8 ignore next -- mode review is reached only from initial completed results or finishScoring with a computed result. */
    if (reviewResult === undefined) return <div className={css.sheetScroll}><p className={css.muted}>{t('mistakes.empty')}</p></div>
    return (
      <div className={css.sheetScroll}>
        <div className={css.resultGrid}>
          <div className={css.resultBox}><span className={css.resultValue}>{reviewResult.correct}</span><span className={css.resultLabel}>{t('pdf.correctLabel')}</span></div>
          <div className={css.resultBox}><span className={css.resultValue}>{reviewResult.wrong}</span><span className={css.resultLabel}>{t('pdf.wrongLabel')}</span></div>
          <div className={css.resultBox}><span className={css.resultValue}>{reviewResult.blank}</span><span className={css.resultLabel}>{t('pdf.blankLabel')}</span></div>
          <div className={css.resultBox}><span className={css.resultValue}>{formatNet(reviewResult.net)}</span><span className={css.resultLabel}>{t('pdf.netLabel')}</span></div>
        </div>
        {config.yksPenalty && <p className={css.muted}>{t('pdf.yksPenaltyOn')}</p>}
        <div className={css.bubbleRows}>
          {Array.from({ length: questionCount }, (_, index) => {
            const question = index + 1
            const chosen = reviewResult.answers[String(question)]
            const keyLetter = reviewResult.answerKey[String(question)]
            const mark = reviewBubbleMark(chosen, keyLetter)
            return (
              <div
                key={question}
                className={css.bubbleRow}
                data-question={question}
                data-review={reviewBubbleState(chosen, keyLetter)}
                role="group"
                aria-label={t('pdf.activeQuestion', { number: question })}
              >
                <span className={css.bubbleNum}>{question}</span>
                <div className={css.bubbles}>
                  {letters.map(letter => (
                    <button
                      key={letter}
                      type="button"
                      className={css.bubble}
                      data-selected={chosen === letter}
                      data-key={keyLetter === letter}
                      disabled
                      tabIndex={-1}
                      aria-label={t('pdf.bubbleAriaLabel', { number: question, letter })}
                    >
                      {letter}
                    </button>
                  ))}
                </div>
                <span className={css.muted}>{mark}</span>
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <section className={css.viewerWrap} aria-label={row.title}>
      <div className={css.viewerBar}>
        <div className={css.viewerBackGroup}>
          <button type="button" className={css.btn} onClick={handleBack}>{t('pdf.backToLibrary')}</button>
          <span className={css.viewerTitle}>{row.title}</span>
        </div>
        {reviewMode && <span className={css.tag}>{t('pdf.reviewModeLabel')}</span>}
      </div>

      <div className={css.pdfSplit}>
        <div className={`${css.card} ${css.pdfPane}`}>
          <div className={css.pdfToolbar}>
            <div className={css.pdfToolbarGroup}>
              <button type="button" className={css.btn} disabled={pdfState !== 'ready' || page <= 1} onClick={() => goToPdfPage(page - 1)}>
                {t('pdf.prevPage')}
              </button>
              <span className={css.pageLabel}>{t('pdf.pageIndicator', { page: pdfState === 'ready' ? page : 1, total: pdfState === 'ready' ? numPages : 0 })}</span>
              <button
                type="button"
                className={css.btn}
                disabled={pdfState !== 'ready' || page >= numPages}
                onClick={() => goToPdfPage(page + 1)}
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
            {pdfErrorDetail && pdfState === 'ready' && <p className={css.muted}>{t('pdf.pdfError')}</p>}
            <canvas
              ref={canvasRef}
              className={css.pdfPageCanvas}
              data-page={page}
              hidden={pdfState !== 'ready'}
            />
          </div>
          <div className={css.sheetFooter}>
            <button type="button" className={css.btn} onClick={() => void askAboutPage()}>{t('pdf.askPage')}</button>
          </div>
        </div>

        <div className={`${css.card} ${css.sheetPane}`}>
          {(mode === 'active' || mode === 'key') && (
            <div className={css.sheetTimerBar}>
              <span className={css.timerText} data-testid="pdf-timer">{formatTimer(clockSeconds)}</span>
              {mode === 'active' && (
                <button type="button" className={css.btn} disabled={timeUp} onClick={togglePause}>
                  {paused ? t('pdf.resumeTimer') : t('pdf.pause')}
                </button>
              )}
            </div>
          )}

          {mode === 'setup' && renderSetup()}
          {mode === 'active' && renderActiveSheet()}
          {mode === 'key' && (
            <div className={css.sheetScroll}>{renderKeyStep()}</div>
          )}
          {mode === 'review' && renderReviewSheet()}

          <div className={css.sheetFooter}>
            {mode === 'active' && (
              <button
                type="button"
                className={css.btn}
                data-active="true"
                onClick={() => {
                  if (dirtyStatusRef.current !== undefined) flushProgress()
                  setMode('key')
                  setKeyFeedback('idle')
                }}
              >
                {t('finish')}
              </button>
            )}
            {mode === 'key' && (
              <>
                <button type="button" className={css.btn} onClick={() => setMode('active')}>{t('pdf.backToSheet')}</button>
                <button type="button" className={css.btn} disabled={scoringBusy} onClick={validateKeyNow}>
                  {t('pdf.validateKey')}
                </button>
                <button
                  type="button"
                  className={css.btn}
                  data-active="true"
                  disabled={scoringBusy}
                  onClick={() => { void finishScoring() }}
                >
                  {t('pdf.finishScoring')}
                </button>
              </>
            )}
            {mode === 'review' && (
              <>
                <button type="button" className={css.btn} data-active="true" onClick={startNewAttempt}>{t('pdf.newAttempt')}</button>
                <button type="button" className={css.btn} onClick={handleBack}>{t('pdf.backToLibrary')}</button>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}

