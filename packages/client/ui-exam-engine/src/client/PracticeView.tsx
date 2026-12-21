/**
 * Study Practice: four localized panels (Overview | Flashcards | Exams | Mistakes) with
 * a real Host-backed PDF exam library, optical PDF sessions, an AnkiDroid TSV bridge,
 * and a persistent Mistake Notebook fed by graded optical sheets.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TypertClientRemote } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-exam-engine/remote'
import type {
  ExamCategory, ExamPack, ExamQuestion, ExamStorageKind, LibraryExamSummary, ListExamLibraryResponse, PdfExamRecord,
  PracticeState, ReviewGrade, UploadExamPdfResponse,
} from '@deepseek-ai/dsh-exam-engine/types'
import type { ExamEngineKey } from './locales.ts'
import {
  bytesToBase64, categoryLabelKey, DAILY_FLASHCARD_GOAL, examOriginForRow, filterLibraryRows, flashcardsToTsv, formatNet,
  LIBRARY_FILTERS, looksLikePdfBytes, mergeLibraryRows, mergePdfExamRecords, netPolylinePoints, netTrendScores,
  readBrowserFileBytes, resolvedPdfMistakes, rowBadgeLabelKey, rowPrimaryAction, rowStatusDetail, uniqueUploadName,
  unresolvedPdfMistakes, weakCategories,
} from './pdf-model.ts'
import type { IndexedDbPdfMeta, LibraryFilter, RowStatusDetail, UnresolvedMistake } from './pdf-model.ts'
import { EXAM_CATEGORIES } from './optical.ts'
import {
  cachePdfRecord, deleteCachedPdfRecord, deleteStoredPdf, listCachedPdfRecords, listStoredPdfMetas, pdfBytesToBlob,
  readStoredPdfBytes, saveStoredPdf,
} from './pdf-store.ts'
import { samplePacks } from './samples.ts'
import { parseExamPack } from './validation.ts'
import { targetedWhyPrompt } from './why-prompt.ts'
import { PdfExamViewer } from './PdfExamViewer.tsx'
import css from './PracticeView.module.css'

/** Generated Host API face carried by the Remote gateway. */
export type ExamEngineRemote = TypertClientRemote['examEngine']

/** Per-session view dependencies. */
export interface ExamPracticeInjected { readonly remote: ExamEngineRemote }

type Props = ConvViewProps & InjectFace<ExamPracticeInjected> & PropsLocale<'examEngine'>
type TabValue = 'overview' | 'flashcards' | 'exams' | 'mistakes'
type PlayMode = 'exam' | 'class'
interface PackAnswer { readonly choice: number | null; readonly correct: boolean }

const TAB_ORDER: readonly TabValue[] = ['overview', 'flashcards', 'exams', 'mistakes']

const EMPTY_STATE: PracticeState = {
  xp: 0, dailyXp: 0, dailyStreak: 0, hearts: 5, lastActiveDate: '', flashcards: [], exams: [], pdfExams: [],
}

function tabLocaleKey(tab: TabValue): ExamEngineKey {
  if (tab === 'flashcards') return 'tab.flashcards'
  if (tab === 'exams') return 'tab.exams'
  if (tab === 'mistakes') return 'tab.mistakes'
  return 'tab.overview'
}

function tabDomId(tab: TabValue): string {
  return `study-practice-tab-${tab}`
}

function panelDomId(tab: TabValue): string {
  return `study-practice-panel-${tab}`
}

function filterLocaleKey(filter: LibraryFilter): ExamEngineKey {
  switch (filter) {
    case 'not-started': return 'pdf.filterNotStarted'
    case 'in-progress': return 'pdf.filterInProgress'
    case 'completed': return 'pdf.filterCompleted'
    default: return 'pdf.filterAll'
  }
}

/** Unwrap Typert `{ ok, value }` envelopes while also tolerating direct mock return values in tests. */
function unwrapRemote<T>(response: unknown): T | undefined {
  if (typeof response !== 'object' || response === null) return undefined
  const record = response as Record<string, unknown>
  if (record.ok === false) return undefined
  if ('value' in record && record.value !== undefined) return record.value as T
  return response as T
}

function localRecordFromRow(
  row: LibraryExamSummary,
  title: string,
  category: ExamCategory,
  history?: PdfExamRecord['history'],
): PdfExamRecord {
  return {
    key: row.key,
    fileName: row.fileName,
    title,
    category,
    origin: examOriginForRow(row),
    size: row.size,
    status: row.status,
    updatedAt: Date.now(),
    ...(row.config !== undefined ? { config: row.config } : {}),
    ...(row.progress !== undefined ? { progress: row.progress } : {}),
    ...(row.lastResult !== undefined ? { lastResult: row.lastResult } : {}),
    ...(history !== undefined ? { history } : {}),
  }
}

/** Simple monochrome heart indicator (filled grey or muted outline). */
function HeartGlyph({ filled }: { filled: boolean }): ReactNode {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 20.2 3.9 12.8C1.8 10.7 1.8 7.4 3.8 5.4c2-1.9 5.2-1.9 7.2.2l1 1 1-1c2-2.1 5.2-2.1 7.2-.2 2 2 2 5.3 0 7.4Z"
        fill={filled ? '#8E8E93' : 'none'}
        stroke={filled ? '#8E8E93' : '#636366'}
        strokeWidth="1.5"
      />
    </svg>
  )
}

/** Render the Study Practice session view in four localized tabs. */
export function ExamPracticeView({ remote, sessionId, inputActions, t }: Props): ReactNode {
  const [tab, setTab] = useState<TabValue>('overview')
  const [state, setState] = useState<PracticeState | undefined>(undefined)
  const [noticeText, setNoticeText] = useState('')
  const [noticeKind, setNoticeKind] = useState<'info' | 'error'>('info')

  const [hostSummaries, setHostSummaries] = useState<readonly LibraryExamSummary[]>([])
  const [sandboxAvailable, setSandboxAvailable] = useState<boolean | undefined>(undefined)
  const [folderLabel, setFolderLabel] = useState('')
  const [idbMetas, setIdbMetas] = useState<readonly IndexedDbPdfMeta[]>([])
  const [localRecords, setLocalRecords] = useState<readonly PdfExamRecord[]>([])

  const [overviewFilter, setOverviewFilter] = useState<LibraryFilter>('all')
  const [overviewQuery, setOverviewQuery] = useState('')
  const [examsFilter, setExamsFilter] = useState<LibraryFilter>('all')
  const [examsQuery, setExamsQuery] = useState('')

  const [editingKey, setEditingKey] = useState<string | undefined>(undefined)
  const [editDraft, setEditDraft] = useState<{ title: string; category: ExamCategory }>({ title: '', category: 'Other' })
  const [confirmKey, setConfirmKey] = useState<string | undefined>(undefined)
  const [pdfOpenKey, setPdfOpenKey] = useState<string | null>(null)

  // Flashcards
  const [front, setFront] = useState('')
  const [back, setBack] = useState('')
  const [tags, setTags] = useState('')
  const [showBack, setShowBack] = useState(false)
  const [cardIndex, setCardIndex] = useState(0)
  const [reviewedToday, setReviewedToday] = useState(0)

  // Existing JSON exam pack runner
  const [activePack, setActivePack] = useState<ExamPack | undefined>(undefined)
  const [playMode, setPlayMode] = useState<PlayMode>('exam')
  const [questionIndex, setQuestionIndex] = useState(0)
  const [reviewIndex, setReviewIndex] = useState(0)
  const [packReviewOpen, setPackReviewOpen] = useState(false)
  const [packAnswers, setPackAnswers] = useState<Record<number, PackAnswer>>({})
  const [packFinished, setPackFinished] = useState(false)
  const [questionSeconds, setQuestionSeconds] = useState(0)
  const [examSeconds, setExamSeconds] = useState(0)

  const pdfInputRef = useRef<HTMLInputElement | null>(null)
  const jsonInputRef = useRef<HTMLInputElement | null>(null)
  const pdfBlobsInSession = useRef(new Map<string, Uint8Array>())
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])

  const tExam = useCallback(
    (key: ExamEngineKey, params?: Record<string, unknown>) => t(key, params),
    [t],
  )

  const loadLibrary = useCallback(async (): Promise<void> => {
    try {
      const response = await remote.listExamLibrary({ sessionId })
      const data = unwrapRemote<ListExamLibraryResponse>(response)
      if (data !== undefined && Array.isArray(data.exams)) {
        setHostSummaries(data.exams)
        setSandboxAvailable(data.sandboxAvailable)
        setFolderLabel(typeof data.folderLabel === 'string' ? data.folderLabel : '')
      } else {
        setHostSummaries([])
        setSandboxAvailable(false)
      }
    } catch {
      setHostSummaries([])
      setSandboxAvailable(false)
    }
  }, [remote, sessionId])

  useEffect(() => {
    let alive = true
    void remote.get({ sessionId }).then(response => {
      if (!alive) return
      const data = unwrapRemote<PracticeState>(response)
      if (data !== undefined) setState(data)
      else setState(EMPTY_STATE)
    }).catch(() => {
      if (!alive) return
      setState(EMPTY_STATE)
      setNoticeKind('error')
      setNoticeText(tExam('error.load'))
    })
    void loadLibrary()
    void listStoredPdfMetas().then(metas => { if (alive) setIdbMetas(metas) })
    void listCachedPdfRecords().then(records => { if (alive) setLocalRecords(prev => mergePdfExamRecords(records, prev)) })
    return () => { alive = false }
  }, [remote, sessionId, loadLibrary, tExam])

  const mergedRecords = useMemo(
    () => mergePdfExamRecords(state?.pdfExams ?? [], localRecords),
    [state?.pdfExams, localRecords],
  )

  const mergedRows = useMemo(() => mergeLibraryRows({
    hostSummaries,
    indexedDbPdfs: idbMetas,
    records: mergedRecords,
    samplePacks,
    customPacks: (state?.exams ?? []).filter(pack => !samplePacks.some(sample => sample.id === pack.id)),
  }), [hostSummaries, idbMetas, mergedRecords, state?.exams])

  const overviewRows = useMemo(
    () => filterLibraryRows(mergedRows, overviewFilter, overviewQuery),
    [mergedRows, overviewFilter, overviewQuery],
  )
  const examsLibraryRows = useMemo(
    () => filterLibraryRows(mergedRows, examsFilter, examsQuery),
    [mergedRows, examsFilter, examsQuery],
  )

  const unresolvedMistakes = useMemo(() => unresolvedPdfMistakes(mergedRecords), [mergedRecords])
  const resolvedMistakes = useMemo(() => resolvedPdfMistakes(mergedRecords), [mergedRecords])
  const weakTopics = useMemo(() => weakCategories(mergedRecords, 4), [mergedRecords])
  const trendScores = useMemo(() => netTrendScores(mergedRecords), [mergedRecords])
  const pdfOpenRow = useMemo(
    () => (pdfOpenKey === null ? undefined : mergedRows.find(item => item.key === pdfOpenKey)),
    [pdfOpenKey, mergedRows],
  )

  const dueCards = useMemo(
    () => (state?.flashcards ?? []).filter(card => card.dueAt <= Date.now()),
    [state?.flashcards],
  )
  const activeDueCard = dueCards.length > 0 ? dueCards[Math.min(cardIndex, dueCards.length - 1)] : undefined

  const heartsCount = Math.max(0, Math.min(5, state?.hearts ?? 5))
  const dailyStreak = Math.max(0, state?.dailyStreak ?? 0)
  const goalRatio = Math.min(1, reviewedToday / DAILY_FLASHCARD_GOAL)

  const handleRecordChange = useCallback((record: PdfExamRecord, hostState?: PracticeState): void => {
    setLocalRecords(prev => [...prev.filter(item => item.key !== record.key), record])
    if (hostState !== undefined) setState(hostState)
    else {
      setState(prev => {
        if (prev === undefined) return { ...EMPTY_STATE, pdfExams: [record] }
        return { ...prev, pdfExams: [...(prev.pdfExams ?? []).filter(item => item.key !== record.key), record] }
      })
    }
  }, [])

  const readPdfBytesForRow = useCallback(async (fileName: string, storage: ExamStorageKind): Promise<Uint8Array | null> => {
    const memoryCopy = pdfBlobsInSession.current.get(fileName)
    if (memoryCopy !== undefined) return memoryCopy
    if (storage === 'indexeddb') {
      const stored = await readStoredPdfBytes(fileName)
      if (stored !== null) return stored
    }
    const response = await remote.readExamPdf({ sessionId, fileName }).catch(() => undefined)
    const payload = unwrapRemote<{ data: Uint8Array }>(response)
    if (payload !== undefined && payload.data !== undefined) return new Uint8Array(payload.data)
    return await readStoredPdfBytes(fileName)
  }, [remote, sessionId])

  const switchTab = useCallback((next: TabValue): void => {
    setTab(next)
    setPdfOpenKey(null)
    if (next !== 'exams') setActivePack(undefined)
    setEditingKey(undefined)
    setConfirmKey(undefined)
  }, [])

  const onTabListKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>): void => {
    const current = TAB_ORDER.indexOf(tab)
    let next: number | undefined
    if (event.key === 'ArrowRight') next = (current + 1) % TAB_ORDER.length
    else if (event.key === 'ArrowLeft') next = (current + TAB_ORDER.length - 1) % TAB_ORDER.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = TAB_ORDER.length - 1
    if (next === undefined) return
    event.preventDefault()
    const targetTab = TAB_ORDER[next]
    /* v8 ignore next -- next is modulo TAB_ORDER.length, so TAB_ORDER[next] always exists */
    if (targetTab === undefined) return
    switchTab(targetTab)
    tabRefs.current[next]?.focus()
  }, [tab, switchTab])

  // Flashcards handlers
  const saveFlashcard = useCallback((): void => {
    const cleanFront = front.trim()
    const cleanBack = back.trim()
    if (!cleanFront || !cleanBack) return
    void remote.saveFlashcard({
      sessionId,
      front: cleanFront,
      back: cleanBack,
      tags: tags.split(',').map(tag => tag.trim()).filter(Boolean).slice(0, 12),
    }).then(response => {
      const data = unwrapRemote<PracticeState>(response)
      if (data !== undefined) {
        setState(data)
        setNoticeKind('info')
        setNoticeText('')
        setFront(''); setBack(''); setTags('')
      } else {
        setNoticeKind('error')
        setNoticeText(tExam('error.save'))
      }
    }).catch(() => {
      setNoticeKind('error')
      setNoticeText(tExam('error.save'))
    })
  }, [front, back, tags, remote, sessionId, tExam])

  const gradeCard = useCallback((grade: ReviewGrade): void => {
    /* v8 ignore next -- grade buttons render only while activeDueCard is defined */
    if (activeDueCard === undefined) return
    setShowBack(false)
    setCardIndex(index => (index + 1) % Math.max(1, dueCards.length))
    setReviewedToday(count => count + 1)
    void remote.reviewFlashcard({ sessionId, cardId: activeDueCard.id, grade }).then(response => {
      const data = unwrapRemote<PracticeState>(response)
      if (data !== undefined) setState(data)
    }).catch(() => {
      setNoticeKind('error')
      setNoticeText(tExam('error.save'))
    })
  }, [activeDueCard, dueCards.length, remote, sessionId, tExam])

  const reviewDueCards = useCallback((): void => {
    setCardIndex(0)
    setShowBack(false)
    switchTab('flashcards')
  }, [switchTab])

  const exportTsv = useCallback((): void => {
    const cards = state?.flashcards ?? []
    if (cards.length === 0) {
      setNoticeKind('info')
      setNoticeText(tExam('tsv.empty'))
      return
    }
    const tsvText = flashcardsToTsv(cards)
    const blob = new Blob([tsvText], { type: 'text/tab-separated-values;charset=utf-8' })
    if (typeof URL.createObjectURL !== 'function') return
    const url = URL.createObjectURL(blob)
    try {
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = 'ankidroid-flashcards.tsv'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
    } finally {
      URL.revokeObjectURL(url)
    }
    setNoticeKind('info')
    setNoticeText('')
  }, [state?.flashcards, tExam])

  // PDF upload with Host -> IndexedDB fallback
  const handlePdfUpload = useCallback(async (files: FileList | readonly File[] | null | undefined): Promise<void> => {
    if (files === null || files === undefined) return
    const list = Array.from(files)
    if (list.length === 0) return
    let anySaved = false
    let anyFailed = false
    let anySessionOnly = false
    for (const file of list) {
      let bytes: Uint8Array
      try { bytes = await readBrowserFileBytes(file) } catch { anyFailed = true; continue }
      const pdfName = file.name.toLowerCase().endsWith('.pdf')
      if (!pdfName || !looksLikePdfBytes(bytes)) { anyFailed = true; continue }

      let savedOnHost = false
      try {
        const response = await remote.uploadExamPdf({
          sessionId,
          fileName: file.name,
          dataBase64: bytesToBase64(bytes),
          title: file.name,
          category: 'Other',
        })
        const payload = unwrapRemote<UploadExamPdfResponse>(response)
        if (payload !== undefined && payload.exam !== undefined) {
          savedOnHost = true
          if (payload.state !== undefined) setState(payload.state)
        }
      } catch { savedOnHost = false }

      if (savedOnHost) {
        pdfBlobsInSession.current.set(file.name, bytes)
        await loadLibrary()
        anySaved = true
      } else {
        const taken = new Set<string>([
          ...hostSummaries.map(item => item.fileName),
          ...idbMetas.map(item => item.fileName),
        ])
        const targetName = uniqueUploadName(file.name, taken)
        const now = Date.now()
        const storedMeta: IndexedDbPdfMeta = {
          fileName: targetName,
          title: targetName,
          category: 'Other',
          size: bytes.byteLength,
          updatedAt: now,
        }
        pdfBlobsInSession.current.set(targetName, bytes)
        const savedInIdb = await saveStoredPdf({ ...storedMeta, blob: pdfBytesToBlob(bytes) })
        if (!savedInIdb) anySessionOnly = true
        const record: PdfExamRecord = {
          key: `idb:${targetName}`,
          fileName: targetName,
          title: targetName,
          category: 'Other',
          origin: 'indexeddb',
          size: bytes.byteLength,
          status: 'not-started',
          updatedAt: now,
        }
        await cachePdfRecord(record)
        void remote.savePdfExamProgress({ sessionId, record }).catch(() => undefined)
        setIdbMetas(prev => [...prev.filter(item => item.fileName !== targetName), storedMeta])
        handleRecordChange(record)
        anySaved = true
      }
    }
    setNoticeKind(anyFailed && !anySaved ? 'error' : 'info')
    let uploadNotice = ''
    if (anyFailed) uploadNotice = tExam('pdf.uploadError')
    else if (anySessionOnly) uploadNotice = tExam('pdf.sessionOnlyNotice')
    else uploadNotice = tExam('pdf.uploadedNotice')
    setNoticeText(uploadNotice)
    if (pdfInputRef.current !== null) pdfInputRef.current.value = ''
  }, [remote, sessionId, hostSummaries, idbMetas, loadLibrary, handleRecordChange, tExam])

  // JSON import inside collapsed Advanced disclosure
  const importExam = useCallback(async (file: File | undefined): Promise<void> => {
    if (file === undefined) return
    try {
      const rawText = typeof file.text === 'function'
        ? await file.text()
        : new TextDecoder().decode(await file.arrayBuffer())
      const exam = parseExamPack(JSON.parse(rawText))
      if (exam === undefined) {
        setNoticeKind('error')
        setNoticeText(tExam('error.import'))
        return
      }
      const response = await remote.saveExam({ sessionId, exam })
      const nextState = unwrapRemote<PracticeState>(response)
      if (nextState !== undefined) {
        setState(nextState)
        setNoticeKind('info')
        setNoticeText(tExam('loaded'))
        setTab('exams')
      } else {
        setNoticeKind('error')
        setNoticeText(tExam('error.import'))
      }
    } catch {
      setNoticeKind('error')
      setNoticeText(tExam('error.read'))
    }
    if (jsonInputRef.current !== null) jsonInputRef.current.value = ''
  }, [remote, sessionId, tExam])

  // Metadata editing and confirmed deletion
  const beginEditMetadata = useCallback((row: LibraryExamSummary): void => {
    setConfirmKey(undefined)
    setEditingKey(prev => (prev === row.key ? undefined : row.key))
    setEditDraft({ title: row.title, category: row.category })
  }, [])

  const saveMetadata = useCallback(async (row: LibraryExamSummary): Promise<void> => {
    const cleanTitle = editDraft.title.trim().slice(0, 160) || row.title
    const cleanCategory = editDraft.category
    const priorHistory = mergedRecords.find(record => record.key === row.key)?.history
    const updated = localRecordFromRow(row, cleanTitle, cleanCategory, priorHistory)
    setEditingKey(undefined)
    handleRecordChange(updated)
    if (row.storage === 'indexeddb') {
      setIdbMetas(prev => prev.map(item => item.fileName === row.fileName ? { ...item, title: cleanTitle, category: cleanCategory } : item))
    }
    void cachePdfRecord(updated)
    const response = await remote.updateExamMetadata({
      sessionId, key: row.key, title: cleanTitle, category: cleanCategory,
    }).catch(() => undefined)
    const nextState = unwrapRemote<PracticeState>(response)
    if (nextState !== undefined) setState(nextState)
  }, [editDraft, handleRecordChange, mergedRecords, remote, sessionId])

  const confirmDelete = useCallback(async (row: LibraryExamSummary): Promise<void> => {
    const isHostFile = row.storage === 'host' && row.key.startsWith('host:')
    let hostDeleted = !isHostFile
    let hostNext: PracticeState | undefined
    try {
      const response = await remote.deleteExamFile({ sessionId, key: row.key, fileName: row.fileName })
      const nextState = unwrapRemote<PracticeState>(response)
      if (nextState !== undefined) {
        hostDeleted = true
        hostNext = nextState
      }
    } catch { hostDeleted = !isHostFile }
    if (!hostDeleted) {
      setConfirmKey(undefined)
      setNoticeKind('error')
      setNoticeText(tExam('error.save'))
      return
    }
    if (hostNext !== undefined) setState(hostNext)
    await deleteStoredPdf(row.fileName)
    await deleteCachedPdfRecord(row.key)
    pdfBlobsInSession.current.delete(row.fileName)
    setLocalRecords(prev => prev.filter(item => item.key !== row.key))
    setIdbMetas(prev => prev.filter(item => row.storage !== 'indexeddb' || item.fileName !== row.fileName))
    setHostSummaries(prev => prev.filter(item => item.key !== row.key))
    setState(prev => prev === undefined ? prev : {
      ...prev,
      pdfExams: (prev.pdfExams ?? []).filter(item => item.key !== row.key),
    })
    setConfirmKey(undefined)
    setEditingKey(undefined)
    /* v8 ignore next -- the PDF viewer replaces library rows while pdfOpenKey points at a row */
    if (pdfOpenKey === row.key) setPdfOpenKey(null)
    setNoticeKind('info')
    setNoticeText(tExam('pdf.deletedNotice'))
  }, [remote, sessionId, pdfOpenKey, tExam])

  // Mistake Notebook actions
  const askWhyPdfMistake = useCallback((item: UnresolvedMistake): void => {
    const chosenValue = item.chosen !== undefined ? item.chosen : tExam('mistakes.kindBlank')
    const correctValue = item.correct !== undefined ? item.correct : ''
    const prompt = tExam('mistakes.askWhyPrompt', {
      exam: item.examTitle,
      number: item.question,
      chosen: chosenValue,
      correct: correctValue,
    })
    if (inputActions !== undefined) {
      inputActions.setDraft(prompt)
      inputActions.submit()
    }
  }, [tExam, inputActions])

  const setMistakeResolved = useCallback(async (item: UnresolvedMistake, resolved: boolean): Promise<void> => {
    const sourceRecord = mergedRecords.find(record => record.key === item.key)
    /* v8 ignore next -- mistake items are derived from mergedRecords entries with a defined lastResult */
    if (sourceRecord === undefined || sourceRecord.lastResult === undefined) return
    const previousResolved = new Set(sourceRecord.lastResult.resolvedItems ?? [])
    if (resolved) previousResolved.add(item.question)
    else previousResolved.delete(item.question)
    const updated: PdfExamRecord = {
      ...sourceRecord,
      updatedAt: Math.max(Date.now(), sourceRecord.updatedAt + 1),
      lastResult: { ...sourceRecord.lastResult, resolvedItems: [...previousResolved].sort((a, b) => a - b) },
    }
    const response = await remote.setPdfMistakeResolved({
      sessionId, key: item.key, question: item.question, resolved,
    }).catch(() => undefined)
    const nextState = unwrapRemote<PracticeState>(response)
    if (nextState !== undefined) {
      const hostRecord = (nextState.pdfExams ?? []).find(record => record.key === item.key) ?? updated
      handleRecordChange(hostRecord, nextState)
      void cachePdfRecord(hostRecord)
      return
    }
    handleRecordChange(updated)
    void cachePdfRecord(updated)
  }, [mergedRecords, remote, sessionId, handleRecordChange])

  // JSON exam pack runner (preserves the existing startPack flow, timers, and recordAnswer)
  const startPack = useCallback((pack: ExamPack, mode: PlayMode): void => {
    if (pack.questions.length === 0) {
      setNoticeKind('error')
      setNoticeText(tExam('error.no.questions'))
      return
    }
    setTab('exams')
    setPdfOpenKey(null)
    setActivePack(pack)
    setPlayMode(mode)
    setQuestionIndex(0)
    setPackAnswers({})
    setPackFinished(false)
    setPackReviewOpen(false)
    setExamSeconds(pack.durationSeconds)
    setQuestionSeconds(pack.questions[0]?.timeLimitSeconds ?? pack.questionTimeSeconds)
    setNoticeKind('info')
    setNoticeText('')
  }, [tExam])

  const currentPackQuestion = activePack?.questions[questionIndex]

  const answerPackQuestion = useCallback((choice: number | null): void => {
    if (currentPackQuestion === undefined || packAnswers[questionIndex] !== undefined || packFinished) return
    const correct = choice === currentPackQuestion.answerIndex
    setPackAnswers(previous => ({ ...previous, [questionIndex]: { choice, correct } }))
    void remote.recordAnswer({ sessionId, correct }).then(response => {
      const nextState = unwrapRemote<PracticeState>(response)
      if (nextState !== undefined) setState(nextState)
    }).catch(() => {})
  }, [currentPackQuestion, packAnswers, questionIndex, packFinished, remote, sessionId])

  useEffect(() => {
    if (activePack === undefined || packFinished) return
    const interval = window.setInterval(() => {
      setQuestionSeconds(value => Math.max(0, value - 1))
      if (playMode === 'exam') setExamSeconds(value => Math.max(0, value - 1))
    }, 1000)
    return () => window.clearInterval(interval)
  }, [activePack, packFinished, playMode])

  useEffect(() => {
    if (activePack === undefined || packFinished || currentPackQuestion === undefined) return
    if (playMode === 'exam' && examSeconds === 0) { setPackFinished(true); return }
    if (questionSeconds === 0) answerPackQuestion(null)
  }, [activePack, packFinished, currentPackQuestion, playMode, examSeconds, questionSeconds, answerPackQuestion])

  const nextPackQuestion = useCallback((): void => {
    /* v8 ignore next -- next/finish buttons render only while activePack is set */
    if (activePack === undefined) return
    if (questionIndex + 1 >= activePack.questions.length) { setPackFinished(true); return }
    const next = questionIndex + 1
    setQuestionIndex(next)
    setQuestionSeconds(activePack.questions[next]?.timeLimitSeconds ?? activePack.questionTimeSeconds)
  }, [activePack, questionIndex])

  const packWrongQuestions = useMemo(() => Object.entries(packAnswers)
    .filter(([, answer]) => !answer.correct)
    .map(([index, answer]) => ({ index: Number(index), answer }))
    .sort((left, right) => left.index - right.index), [packAnswers])

  const askWhyJson = useCallback((question: ExamQuestion, answer: PackAnswer): void => {
    if (inputActions !== undefined) {
      inputActions.setDraft(targetedWhyPrompt(tExam, question, answer))
      inputActions.submit()
    }
  }, [inputActions, tExam])

  const formatClock = (totalSeconds: number): string => {
    const safe = Math.max(0, Math.floor(totalSeconds))
    return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`
  }

  // Row action handlers
  const runRowPrimary = useCallback((row: LibraryExamSummary): void => {
    if (row.kind === 'json') {
      if (row.pack !== undefined) startPack(row.pack, 'exam')
      return
    }
    setEditingKey(undefined)
    setConfirmKey(undefined)
    setPdfOpenKey(row.key)
  }, [startPack])

  const statusDetailContent = (detail: RowStatusDetail): string => {
    if (detail.kind === 'in-progress') return tExam('pdf.statusInProgress', { answered: detail.answered, total: detail.total })
    if (detail.kind === 'completed') return tExam('pdf.statusCompleted', { net: formatNet(detail.net) })
    return tExam('pdf.statusNotStarted', { count: detail.total })
  }

  const renderControls = (
    idPrefix: string,
    currentFilter: LibraryFilter,
    onFilterChange: (next: LibraryFilter) => void,
    query: string,
    onQueryChange: (next: string) => void,
  ): ReactNode => (
    <div className={css.controlsRow}>
      <input
        id={`${idPrefix}-search`}
        type="search"
        className={css.input}
        placeholder={tExam('pdf.searchPlaceholder')}
        aria-label={tExam('pdf.searchLabel')}
        value={query}
        onChange={event => onQueryChange(event.currentTarget.value)}
      />
      <div className={css.chipRow} role="group" aria-label={tExam('pdf.libraryTitle')}>
        {LIBRARY_FILTERS.map(filterValue => (
          <button
            key={filterValue}
            type="button"
            className={css.chip}
            data-active={currentFilter === filterValue}
            aria-pressed={currentFilter === filterValue}
            onClick={() => onFilterChange(filterValue)}
          >
            {tExam(filterLocaleKey(filterValue))}
          </button>
        ))}
      </div>
    </div>
  )

  const renderRow = (row: LibraryExamSummary, compact: boolean): ReactNode => {
    const primary = rowPrimaryAction(row)
    let primaryCopy = tExam('pdf.startAction')
    if (primary === 'review') primaryCopy = tExam('pdf.reviewAction')
    else if (primary === 'resume') primaryCopy = tExam('pdf.resumeAction')
    else if (!compact && row.kind === 'json') primaryCopy = tExam('start.exam')
    const pack = row.pack
    return (
      <div className={css.libraryRowWrap} key={row.key} data-exam-key={row.key}>
        <div className={css.libraryRow}>
          <div className={css.libraryMeta}>
            <div className={css.libraryNameLine}>
              <span className={css.libraryName}>{row.title}</span>
              <span className={css.sourceBadge}>{tExam(rowBadgeLabelKey(row))}</span>
            </div>
            <span className={css.librarySub}>{statusDetailContent(rowStatusDetail(row))}</span>
          </div>
          <div className={css.libraryActions}>
            {row.kind === 'pdf' && (
              <>
                <button type="button" className={css.btnQuiet} onClick={() => beginEditMetadata(row)}>
                  {tExam('pdf.editAction')}
                </button>
                <button
                  type="button"
                  className={css.btnQuiet}
                  onClick={() => {
                    setEditingKey(undefined)
                    setConfirmKey(prev => (prev === row.key ? undefined : row.key))
                  }}
                >
                  {tExam('pdf.deleteAction')}
                </button>
              </>
            )}
            {!compact && row.kind === 'json' && pack !== undefined && (
              <button type="button" className={css.btn} onClick={() => startPack(pack, 'class')}>{tExam('start.class')}</button>
            )}
            <button type="button" className={css.btn} onClick={() => runRowPrimary(row)}>{primaryCopy}</button>
          </div>
        </div>

        {editingKey === row.key && row.kind === 'pdf' && (
          <div className={css.inlinePanel}>
            <div className={css.fieldGrid}>
              <div className={css.fieldStack}>
                <label className={css.fieldLabel} htmlFor={`edit-title-${row.key}`}>{tExam('pdf.metaTitle')}</label>
                <input
                  id={`edit-title-${row.key}`}
                  className={css.input}
                  value={editDraft.title}
                  placeholder={tExam('pdf.metaTitlePlaceholder')}
                  onChange={event => {
                    const title = event.currentTarget.value
                    setEditDraft(prev => ({ ...prev, title }))
                  }}
                />
              </div>
              <div className={css.fieldStack}>
                <label className={css.fieldLabel} htmlFor={`edit-cat-${row.key}`}>{tExam('pdf.metaCategory')}</label>
                <select
                  id={`edit-cat-${row.key}`}
                  className={css.select}
                  value={editDraft.category}
                  onChange={event => {
                    const category = event.currentTarget.value as ExamCategory
                    setEditDraft(prev => ({ ...prev, category }))
                  }}
                >
                  {EXAM_CATEGORIES.map(category => (
                    <option key={category} value={category}>{tExam(categoryLabelKey(category))}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className={css.actionsRow}>
              <button type="button" className={css.btn} onClick={() => void saveMetadata(row)}>{tExam('pdf.saveMeta')}</button>
              <button type="button" className={css.btnQuiet} onClick={() => setEditingKey(undefined)}>{tExam('pdf.cancel')}</button>
            </div>
          </div>
        )}

        {confirmKey === row.key && row.kind === 'pdf' && (
          <div className={css.confirmBox}>
            <span className={css.confirmTitle}>{tExam('pdf.deleteConfirmTitle', { title: row.title })}</span>
            <span className={css.confirmBody}>{tExam('pdf.deleteConfirmBody')}</span>
            <div className={css.confirmActions}>
              <button type="button" className={css.btn} data-active="true" onClick={() => void confirmDelete(row)}>
                {tExam('pdf.confirmDelete')}
              </button>
              <button type="button" className={css.btnQuiet} onClick={() => setConfirmKey(undefined)}>
                {tExam('pdf.cancel')}
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  const activeTab = tab
  const activeTabIndex = Math.max(0, TAB_ORDER.indexOf(activeTab))

  const handlePdfViewerBack = useCallback((): void => { setPdfOpenKey(null); void loadLibrary() }, [loadLibrary])
  /* v8 ignore next -- bundled sample packs keep mergedRows non-empty */
  const libraryEmptyCopy = mergedRows.length === 0 ? tExam('pdf.libraryEmpty') : tExam('pdf.emptyFiltered')
  const flashcardEmptyCopy = (state?.flashcards.length ?? 0) === 0 ? tExam('empty.flashcards') : tExam('flashcards.caughtUp')

  const renderPackStage = (pack: ExamPack): ReactNode => {
    if (packFinished) {
      if (!packReviewOpen) {
        return (
          <>
            <h4 className={css.questionTitle}>{tExam('result.title')}</h4>
            <p className={css.muted}>{tExam('score')}: {Object.values(packAnswers).filter(item => item.correct).length} / {pack.questions.length}</p>
            <p className={css.muted}>{tExam('result.message', { correct: Object.values(packAnswers).filter(item => item.correct).length, total: pack.questions.length })}</p>
            <div className={css.actionsRow}>
              <button
                type="button"
                className={css.btn}
                disabled={packWrongQuestions.length === 0}
                onClick={() => { setPackReviewOpen(true); setReviewIndex(0) }}
              >
                {tExam('review.open')} ({packWrongQuestions.length})
              </button>
              <button type="button" className={css.btn} onClick={() => setActivePack(undefined)}>{tExam('tab.exams')}</button>
            </div>
          </>
        )
      }
      if (packWrongQuestions.length === 0) return <p className={css.muted}>{tExam('review.empty')}</p>
      const entry = packWrongQuestions[reviewIndex]
      /* v8 ignore next -- reviewIndex is clamped to the packWrongQuestions bounds */
      if (entry === undefined) return <p className={css.muted}>{tExam('review.empty')}</p>
      const question = pack.questions[entry.index]
      /* v8 ignore next -- review entries reference question indices recorded from this pack */
      if (question === undefined) return <p className={css.muted}>{tExam('review.empty')}</p>
      const chosenOption = entry.answer.choice !== null ? question.options[entry.answer.choice] : undefined
      const chosenText = chosenOption ?? tExam('wrong')
      const correctText = question.options[question.answerIndex]
      return (
        <div className={css.formStack}>
          <span className={css.tag}>{tExam('tab.review')}</span>
          <h4 className={css.questionTitle}>{question.prompt}</h4>
          <p className={css.muted}>{tExam('your.answer')}: {chosenText}</p>
          <p className={css.muted}>{tExam('correct.answer')}: {correctText}</p>
          <div className={css.actionsRow}>
            <button type="button" className={css.btn} onClick={() => askWhyJson(question, entry.answer)}>{tExam('ask.why')}</button>
            <button type="button" className={css.btn} disabled={reviewIndex <= 0} onClick={() => setReviewIndex(i => Math.max(0, i - 1))}>{tExam('pdf.prevPage')}</button>
            <button type="button" className={css.btn} disabled={reviewIndex + 1 >= packWrongQuestions.length} onClick={() => setReviewIndex(i => Math.min(packWrongQuestions.length - 1, i + 1))}>{tExam('next')}</button>
          </div>
        </div>
      )
    }
    /* v8 ignore next -- questionIndex advances only while another question exists and resets on start */
    if (currentPackQuestion === undefined) return null
    const currentAnswer = packAnswers[questionIndex]
    return (
      <>
        <div className={css.actionsRow}>
          <span className={css.tag}>{tExam('question', { current: questionIndex + 1, total: pack.questions.length })}</span>
          <span className={css.tag}>{tExam('section')}: {currentPackQuestion.section}</span>
          <span className={css.tag}>{tExam('question.timer')}: {formatClock(questionSeconds)}</span>
        </div>
        <div className={css.goalTrack} aria-hidden="true">
          <div
            className={css.neutralBarFill}
            style={{ transform: `scaleX(${Math.min(1, (questionIndex + 1) / Math.max(1, pack.questions.length))})` }}
          />
        </div>
        <h4 className={css.questionTitle}>{currentPackQuestion.prompt}</h4>
        <div className={css.optionsGrid}>
          {currentPackQuestion.options.map((option, index) => {
            const recorded = packAnswers[questionIndex]
            return (
              <button
                key={option}
                type="button"
                className={`${css.btn} ${css.optionBtn}`}
                data-active={recorded?.choice === index}
                data-correct={recorded !== undefined && index === currentPackQuestion.answerIndex}
                data-wrong={recorded !== undefined && recorded.choice === index && !recorded.correct}
                disabled={recorded !== undefined}
                onClick={() => answerPackQuestion(index)}
              >
                {index + 1}. {option}
              </button>
            )
          })}
        </div>
        {currentAnswer !== undefined && currentAnswer.correct === false && (
          <div className={css.inlinePanel}>
            <p className={css.muted}>
              {tExam('your.answer')}: {currentAnswer.choice === null
                ? tExam('wrong')
                : currentPackQuestion.options[currentAnswer.choice]}
            </p>
            <p className={css.muted}>{tExam('correct.answer')}: {currentPackQuestion.options[currentPackQuestion.answerIndex]}</p>
            <div className={css.actionsRow}>
              <button type="button" className={css.btn} onClick={() => askWhyJson(currentPackQuestion, currentAnswer as PackAnswer)}>{tExam('ask.why')}</button>
            </div>
          </div>
        )}
        {packAnswers[questionIndex] !== undefined && (
          <div className={css.actionsRow}>
            <button type="button" className={css.btn} data-active="true" onClick={nextPackQuestion}>
              {questionIndex + 1 === pack.questions.length ? tExam('finish') : tExam('next')}
            </button>
          </div>
        )}
      </>
    )
  }

  const renderMainPanel = (): ReactNode => {
    if (pdfOpenRow !== undefined) {
      return (
          <PdfExamViewer
            key={pdfOpenRow.key}
            row={pdfOpenRow}
            sessionId={sessionId}
            remote={remote}
            inputActions={inputActions}
            t={tExam}
            onBack={handlePdfViewerBack}
            onRecordChange={handleRecordChange}
            readPdfBytes={readPdfBytesForRow}
            history={mergedRecords.find(record => record.key === pdfOpenRow.key)?.history}
          />
      )
    }
    if (activePack !== undefined) {
      const pack = activePack
      return (
          <section className={css.card} aria-label={pack.title}>
            <div className={css.cardHead}>
              <h3 className={css.cardTitle}>{pack.title}</h3>
              <div className={css.actionsRow}>
                <span className={css.tag}>
                  {playMode === 'exam' ? `${tExam('exam.timer')}: ${formatClock(examSeconds)}` : tExam('pack.class')}
                </span>
                <button type="button" className={css.btn} onClick={() => { setActivePack(undefined); setPackReviewOpen(false) }}>
                  {tExam('pdf.backToLibrary')}
                </button>
              </div>
            </div>
            <div className={css.runnerPanel}>
              {renderPackStage(pack)}
            </div>
          </section>
      )
    }
    return (
      <>

            {activeTab === 'overview' && (
              <>
                <div className={css.statGrid}>
                  <div className={css.statTile}>
                    <span className={css.statLabel}>{tExam('xp')}</span>
                    <strong className={css.statValue}>{state?.xp ?? 0}</strong>
                  </div>
                  <div className={css.statTile}>
                    <span className={css.statLabel}>{tExam('streak')}</span>
                    <strong className={css.statValue}>
                      {dailyStreak} {tExam(dailyStreak === 1 ? 'streak.unitOne' : 'streak.unitMany')}
                    </strong>
                  </div>
                  <div className={css.statTile}>
                    <span className={css.statLabel}>{tExam('hearts')}</span>
                    <div className={css.heartsRow} role="img" aria-label={tExam('hearts')}>
                      {[0, 1, 2, 3, 4].map(slot => <HeartGlyph key={slot} filled={slot < heartsCount} />)}
                    </div>
                  </div>
                  <div className={css.statTile}>
                    <span className={css.statLabel}>{tExam('due')}</span>
                    <strong className={css.statValue}>{dueCards.length}</strong>
                  </div>
                </div>

                <div className={css.overviewBody}>
                  <section className={css.card} aria-label={tExam('pdf.libraryTitle')}>
                    <div className={css.cardHead}>
                      <h3 className={css.cardTitle}>{tExam('pdf.libraryTitle')}</h3>
                      <div className={css.cardTools}>
                        <button type="button" className={css.btn} onClick={() => pdfInputRef.current?.click()}>
                          <span aria-hidden="true">+</span>
                          <span>{tExam('pdf.addPdf')}</span>
                        </button>
                        <button
                          type="button"
                          className={css.iconBtn}
                          aria-label={tExam('pdf.refreshLabel')}
                          title={tExam('pdf.refreshLabel')}
                          onClick={() => { void loadLibrary() }}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                            <path d="M21 3v6h-6" />
                          </svg>
                        </button>
                      </div>
                    </div>

                    {renderControls('overview-pdf', overviewFilter, setOverviewFilter, overviewQuery, setOverviewQuery)}

                    {sandboxAvailable === false && (
                      <div className={css.controlsRow}>
                        <p className={css.muted}>{tExam('pdf.folderFallbackNote')}</p>
                        {folderLabel !== '' && <p className={css.muted}>{tExam('pdf.libraryHint', { folder: folderLabel })}</p>}
                      </div>
                    )}

                    <div className={css.libraryList}>
                      {overviewRows.length === 0
                        ? <div className={css.emptyState}>{libraryEmptyCopy}</div>
                        : overviewRows.map(row => renderRow(row, true))}
                    </div>

                    <div className={css.trendBlock}>
                      <h3 className={css.cardTitle}>{tExam('pdf.trendTitle')}</h3>
                      {trendScores.length >= 2 ? (
                        <>
                          <svg className={css.trendSvg} viewBox="0 0 360 64" role="img" aria-label={tExam('pdf.trendLabel')} preserveAspectRatio="none">
                            <polyline
                              fill="none"
                              stroke="#0A84FF"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              points={netPolylinePoints(trendScores, 360, 64, 6)}
                            />
                          </svg>
                          <span className={css.trendCaption}>
                            {tExam('pdf.trendCaption', { from: formatNet(trendScores[0] as number), to: formatNet(trendScores[trendScores.length - 1] as number) })}
                          </span>
                        </>
                      ) : (
                        <p className={css.muted}>{tExam('pdf.trendEmpty')}</p>
                      )}
                    </div>
                  </section>

                  <div className={css.rightStack}>
                    <section className={css.card} aria-label={tExam('tab.flashcards')}>
                      <div className={css.cardHead}>
                        <h3 className={css.cardTitle}>{tExam('tab.flashcards')}</h3>
                        <span className={css.tag}>{tExam('anki.ready')}</span>
                      </div>
                      <div className={css.cardBody}>
                        <p className={css.dueBig}>{tExam('dueToday', { count: dueCards.length })}</p>
                        <div className={css.goalRow}>
                          <span>{tExam('dailyGoal')}</span>
                          <span>{reviewedToday} / {DAILY_FLASHCARD_GOAL}</span>
                        </div>
                        <div
                          className={css.goalTrack}
                          role="progressbar"
                          aria-valuemin={0}
                          aria-valuemax={DAILY_FLASHCARD_GOAL}
                          aria-valuenow={Math.min(reviewedToday, DAILY_FLASHCARD_GOAL)}
                        >
                          <div className={css.goalBarFill} style={{ transform: `scaleX(${goalRatio})` }} />
                        </div>
                        <button type="button" className={css.reviewCta} onClick={reviewDueCards}>{tExam('start.flashcards')}</button>
                      </div>
                      <button type="button" className={css.subTextBtn} onClick={exportTsv}>{tExam('export.tsv')}</button>
                    </section>

                    <section className={css.card} aria-label={tExam('notebook.title')}>
                      <div className={css.cardHead}>
                        <h3 className={css.cardTitle}>{tExam('notebook.title')}</h3>
                      </div>
                      <div className={css.cardBody}>
                        <p className={css.notebookCount}>{tExam('notebook.unresolved', { count: unresolvedMistakes.length })}</p>
                        {weakTopics.length > 0 && (
                          <div>
                            {weakTopics.map(item => (
                              <div className={css.mistakeCatRow} key={item.category}>
                                <span>{tExam(categoryLabelKey(item.category))}</span>
                                <span className={css.countPill}>{item.count}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className={css.notebookFooter}>
                        <button type="button" className={`${css.btn} ${css.fullBtn}`} onClick={() => switchTab('mistakes')}>
                          {tExam('notebook.review')}
                        </button>
                      </div>
                    </section>
                  </div>
                </div>
              </>
            )}

            {activeTab === 'flashcards' && (
              <div className={css.twoCol}>
                <section className={css.card} aria-label={tExam('tab.flashcards')}>
                  <div className={css.cardHead}>
                    <h3 className={css.cardTitle}>{tExam('tab.flashcards')}</h3>
                    {activeDueCard !== undefined && (
                      <span className={css.tag}>{tExam('card.count', { current: Math.min(cardIndex + 1, dueCards.length), total: dueCards.length })}</span>
                    )}
                  </div>
                  <div className={css.cardBody}>
                    {dueCards.length === 0 ? (
                      <p className={css.muted}>{flashcardEmptyCopy}</p>
                    ) : activeDueCard !== undefined && (
                      <>
                        <p className={css.questionTitle}>{activeDueCard.front}</p>
                        {showBack && <p className={css.muted}>{tExam('back')}: {activeDueCard.back}</p>}
                        {!showBack && (
                          <div className={css.actionsRow}>
                            <button type="button" className={css.btn} onClick={() => setShowBack(true)}>{tExam('show.answer')}</button>
                          </div>
                        )}
                        {showBack && (
                          <div className={css.actionsRow}>
                            <button type="button" className={css.btn} onClick={() => gradeCard('again')}>{tExam('grade.again')}</button>
                            <button type="button" className={css.btn} onClick={() => gradeCard('hard')}>{tExam('grade.hard')}</button>
                            <button type="button" className={css.btn} onClick={() => gradeCard('good')}>{tExam('grade.good')}</button>
                          </div>
                        )}
                      </>
                    )}
                    <div className={css.actionsRow}>
                      <button type="button" className={css.btn} onClick={exportTsv}>{tExam('export.tsv')}</button>
                    </div>
                  </div>
                </section>

                <section className={css.card} aria-label={tExam('save.card')}>
                  <div className={css.cardHead}>
                    <h3 className={css.cardTitle}>{tExam('save.card')}</h3>
                  </div>
                  <div className={css.formStack}>
                    <div className={css.fieldStack}>
                      <label className={css.fieldLabel} htmlFor="practice-card-front">{tExam('front')}</label>
                      <input
                        id="practice-card-front"
                        className={css.input}
                        placeholder={tExam('front.placeholder')}
                        value={front}
                        onChange={event => setFront(event.currentTarget.value)}
                      />
                    </div>
                    <div className={css.fieldStack}>
                      <label className={css.fieldLabel} htmlFor="practice-card-back">{tExam('back')}</label>
                      <input
                        id="practice-card-back"
                        className={css.input}
                        placeholder={tExam('back.placeholder')}
                        value={back}
                        onChange={event => setBack(event.currentTarget.value)}
                      />
                    </div>
                    <div className={css.fieldStack}>
                      <label className={css.fieldLabel} htmlFor="practice-card-tags">{tExam('tags')}</label>
                      <input
                        id="practice-card-tags"
                        className={css.input}
                        placeholder={tExam('tags.placeholder')}
                        value={tags}
                        onChange={event => setTags(event.currentTarget.value)}
                      />
                    </div>
                    <div className={css.actionsRow}>
                      <button type="button" className={css.btn} disabled={!front.trim() || !back.trim()} onClick={saveFlashcard}>
                        {tExam('save.card')}
                      </button>
                    </div>
                  </div>
                  {state !== undefined && state.flashcards.length > 0 && (
                    <div className={css.formStack}>
                      <div className={css.pillList}>
                        {state.flashcards.slice(0, 12).map(card => (
                          <div className={css.miniRow} key={card.id}>
                            <span>{card.front}</span>
                            <span className={css.sourceBadge}>{card.tags.slice(0, 2).join(', ')}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              </div>
            )}

            {activeTab === 'exams' && (
              <>
                <section className={css.card} aria-label={tExam('exams.libraryTitle')}>
                  <div className={css.cardHead}>
                    <h3 className={css.cardTitle}>{tExam('exams.libraryTitle')}</h3>
                    <div className={css.cardTools}>
                      <button type="button" className={css.btn} onClick={() => pdfInputRef.current?.click()}>
                        <span aria-hidden="true">+</span>
                        <span>{tExam('pdf.addPdf')}</span>
                      </button>
                      <button
                        type="button"
                        className={css.iconBtn}
                        aria-label={tExam('pdf.refreshLabel')}
                        title={tExam('pdf.refreshLabel')}
                        onClick={() => { void loadLibrary() }}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                          <path d="M21 3v6h-6" />
                        </svg>
                      </button>
                    </div>
                  </div>
                  {renderControls('exams-library', examsFilter, setExamsFilter, examsQuery, setExamsQuery)}
                  <div className={css.libraryList}>
                    {examsLibraryRows.length === 0
                      ? <div className={css.emptyState}>{libraryEmptyCopy}</div>
                      : examsLibraryRows.map(row => renderRow(row, false))}
                  </div>
                </section>

                <details className={css.disclosure}>
                  <summary className={css.disclosureSummary}>{tExam('pdf.advancedImport')}</summary>
                  <div id="advanced-json-import-body" className={css.disclosureBody}>
                    <div className={css.actionsRow}>
                      <button type="button" className={css.btn} onClick={() => jsonInputRef.current?.click()}>{tExam('import')}</button>
                    </div>
                    <p className={css.muted}>{tExam('import.hint')}</p>
                    <input
                      ref={jsonInputRef}
                      type="file"
                      accept="application/json,.json"
                      className={css.hiddenFile}
                      aria-label={tExam('import')}
                      onChange={event => { void importExam(event.currentTarget.files?.[0]) }}
                    />
                  </div>
                </details>
              </>
            )}

            {activeTab === 'mistakes' && (
              <>
                <section className={css.card} aria-label={tExam('tab.mistakes')}>
                  <div className={css.cardHead}>
                    <h3 className={css.cardTitle}>{tExam('notebook.title')}</h3>
                    <span className={css.tag}>{tExam('notebook.unresolved', { count: unresolvedMistakes.length })}</span>
                  </div>
                  {unresolvedMistakes.length === 0 ? (
                    <div className={css.emptyState}>{tExam('mistakes.empty')}</div>
                  ) : (
                    <div className={css.mistakesTabList}>
                      {unresolvedMistakes.map(item => {
                        const chosenValue = item.chosen !== undefined ? item.chosen : tExam('mistakes.kindBlank')
                        const correctValue = item.correct !== undefined ? item.correct : ''
                        return (
                          <article className={css.mistakeCardRow} key={item.id} data-mistake-id={item.id}>
                            <div className={css.mistakeRowHead}>
                              <span className={css.mistakeExamTitle}>{tExam('mistakes.itemLabel', { exam: item.examTitle, number: item.question })}</span>
                              <div className={css.actionsRow}>
                                <span className={css.tag}>{item.kind === 'wrong' ? tExam('mistakes.kindWrong') : tExam('mistakes.kindBlank')}</span>
                                <span className={css.tag}>{tExam(categoryLabelKey(item.category))}</span>
                                <span className={css.sourceBadge}>{tExam('mistakes.pdfTag')}</span>
                              </div>
                            </div>
                            <div className={css.mistakeDetailRow}>
                              <span>{tExam('mistakes.chosen', { answer: chosenValue })}</span>
                              <span>{tExam('mistakes.correct', { answer: correctValue })}</span>
                            </div>
                            <div className={css.actionsRow}>
                              <button type="button" className={css.btn} onClick={() => askWhyPdfMistake(item)}>{tExam('ask.why')}</button>
                              <button type="button" className={css.btn} onClick={() => void setMistakeResolved(item, true)}>{tExam('mistakes.resolve')}</button>
                            </div>
                          </article>
                        )
                      })}
                    </div>
                  )}
                </section>
                {resolvedMistakes.length > 0 && (
                  <details className={css.disclosure}>
                    <summary className={css.disclosureSummary}>
                      {tExam('mistakes.resolvedSummary', { count: resolvedMistakes.length })}
                    </summary>
                    <div className={css.disclosureBody}>
                      <div className={css.disclosureList}>
                        {resolvedMistakes.map(item => (
                          <article className={css.resolvedRow} key={item.id} data-mistake-id={item.id} data-resolved="true">
                            <div className={css.mistakeRowHead}>
                              <span className={css.mistakeExamTitle}>{tExam('mistakes.itemLabel', { exam: item.examTitle, number: item.question })}</span>
                              <span className={css.tag}>{tExam(categoryLabelKey(item.category))}</span>
                            </div>
                            <div className={css.actionsRow}>
                              <button type="button" className={css.btn} onClick={() => askWhyPdfMistake(item)}>{tExam('ask.why')}</button>
                              <button type="button" className={css.btn} onClick={() => void setMistakeResolved(item, false)}>{tExam('mistakes.unresolve')}</button>
                            </div>
                          </article>
                        ))}
                      </div>
                    </div>
                  </details>
                )}
              </>
            )}
      </>
    )
  }

  return (
    <main className={css.root} aria-label={tExam('title')}>
      <input
        ref={pdfInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className={css.hiddenFile}
        aria-label={tExam('pdf.addPdf')}
        onChange={event => { void handlePdfUpload(event.currentTarget.files) }}
      />

      <header className={css.header}>
        <div className={css.headingBlock}>
          <h2 className={css.title}>{tExam('title')}</h2>
          <p className={css.subtitle}>{tExam('subtitle')}</p>
        </div>
        <div
          className={css.tabTrack}
          role="tablist"
          aria-label={tExam('title')}
          onKeyDown={onTabListKeyDown}
        >
          <span
            className={css.tabIndicator}
            aria-hidden="true"
            style={{ transform: `translateX(${activeTabIndex * 100}%)` }}
          />
          {TAB_ORDER.map((tabValue, index) => {
            const selected = activeTab === tabValue
            return (
              <button
                key={tabValue}
                ref={node => { tabRefs.current[index] = node }}
                type="button"
                role="tab"
                id={tabDomId(tabValue)}
                className={css.tabBtn}
                data-active={selected}
                aria-selected={selected}
                aria-controls={panelDomId(tabValue)}
                tabIndex={selected ? 0 : -1}
                onClick={() => switchTab(tabValue)}
              >
                {tExam(tabLocaleKey(tabValue))}
              </button>
            )
          })}
        </div>
      </header>

      {noticeText !== '' && (
        <p className={`${css.notice} ${noticeKind === 'error' ? css.noticeError : ''}`} role="status">{noticeText}</p>
      )}

      <section
        id={panelDomId(activeTab)}
        role="tabpanel"
        aria-labelledby={tabDomId(activeTab)}
        className={css.tabPanelBody}
      >
        {renderMainPanel()}
      </section>
    </main>
  )
}
