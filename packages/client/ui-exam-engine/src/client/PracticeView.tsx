/**
 * Study Practice: five localized panels (Overview | Study Sheets | Flashcards | Exams | Mistakes) with
 * a real Host-backed PDF exam library, calm PDF study sheets, an AnkiDroid TSV bridge,
 * a hairline-separated flashcard library with quick review, and a persistent Mistake Notebook.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TypertClientRemote } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-exam-engine/remote'
import type {
  ExamCategory, ExamPack, ExamQuestion, ExamStorageKind, Flashcard, LibraryExamSummary, ListExamLibraryResponse,
  ListStudySheetsResponse, PdfExamRecord, PracticeState, ReviewGrade, StudySheetRecord, UploadExamPdfResponse,
  UploadStudySheetResponse,
} from '@deepseek-ai/dsh-exam-engine/types'
import type { ExamEngineKey } from './locales.ts'
import {
  bytesToBase64, categoryLabelKey, DAILY_FLASHCARD_GOAL, examOriginForRow, filterFlashcards, filterLibraryRows,
  flashcardDueStatus, flashcardDuplicateKey, flashcardsToAnkiTsv, discoveredFlashcardDecks, discoveredFlashcardTags,
  formatNet, LIBRARY_FILTERS, looksLikePdfBytes, mergeLibraryRows, mergePdfExamRecords, netPolylinePoints,
  netTrendScores, originFromTrigger, parseAnkiTsv, readBrowserFileBytes, resolvedPdfMistakes, rowBadgeLabelKey,
  rowPrimaryAction, unwrapRemote,
  rowStatusDetail, uniqueUploadName, unresolvedPdfMistakes, weakCategories,
} from './pdf-model.ts'
import type { IndexedDbPdfMeta, LibraryFilter, ParsedFlashcardDraft, RowStatusDetail, UnresolvedMistake } from './pdf-model.ts'
import { EXAM_CATEGORIES } from './optical.ts'
import {
  cachePdfRecord, cacheSheetRecord, deleteCachedPdfRecord, deleteCachedSheetRecord, deleteStoredPdf, deleteStoredSheet,
  listCachedPdfRecords, listCachedSheetRecords, listStoredPdfMetas, listStoredSheetMetas, pdfBytesToBlob,
  readStoredPdfBytes, readStoredSheetBytes, saveStoredPdf, saveStoredSheet,
} from './pdf-store.ts'
import type { IndexedDbSheetMeta } from './pdf-store.ts'
import { parseExamPack } from './validation.ts'
import { targetedWhyPrompt } from './why-prompt.ts'
import { PdfExamViewer } from './PdfExamViewer.tsx'
import { StudySheetReader } from './StudySheetReader.tsx'
import css from './PracticeView.module.css'

/** Generated Host API face carried by the Remote gateway. */
export type ExamEngineRemote = TypertClientRemote['examEngine']

/** Per-session view dependencies. */
export interface ExamPracticeInjected { readonly remote: ExamEngineRemote }

type Props = ConvViewProps & InjectFace<ExamPracticeInjected> & PropsLocale<'examEngine'>
type TabValue = 'overview' | 'sheets' | 'flashcards' | 'exams' | 'mistakes'
type PlayMode = 'exam' | 'class'
interface PackAnswer { readonly choice: number | null; readonly correct: boolean }

const TAB_ORDER: readonly TabValue[] = ['overview', 'sheets', 'flashcards', 'exams', 'mistakes']

const EMPTY_STATE: PracticeState = {
  xp: 0, dailyXp: 0, dailyStreak: 0, hearts: 5, lastActiveDate: '', flashcards: [], exams: [], pdfExams: [], studySheets: [],
}

/** One openable study-sheet row merged from the Host scan and the IndexedDB fallback. */
interface StudySheetRow {
  readonly key: string
  readonly fileName: string
  readonly title: string
  readonly origin: StudySheetRecord['origin']
  readonly storage: 'host' | 'indexeddb'
  readonly size: number
  readonly updatedAt: number
  readonly lastPage?: number | undefined
}

/** Open `+ New card` / `Edit card` dialog anchored to the trigger button. */
interface CardEditorState {
  readonly card: Flashcard | undefined
  readonly origin: string
}

/** Pending Anki/TSV import shown in the anchored preview popover. */
interface ImportPreviewState {
  readonly fileName: string
  readonly cards: readonly ParsedFlashcardDraft[]
  readonly separator: string
  readonly anchor: { readonly top: number; readonly left: number }
  readonly origin: string
}

/** Pending card / sheet deletion anchored to its row button. */
interface ConfirmState {
  readonly kind: 'card' | 'sheet' | 'exam'
  readonly key: string
  readonly title: string
  readonly anchor: { readonly top: number; readonly left: number }
  readonly origin: string
}

const GRADES: readonly ReviewGrade[] = ['again', 'hard', 'good', 'easy']

function tabLocaleKey(tab: TabValue): ExamEngineKey {
  if (tab === 'sheets') return 'tab.sheets'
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

/** Whether card text carries TeX math delimiters and should render through KaTeX. */
function hasMathDelimiters(text: string): boolean {
  return text.includes('$') || text.includes('\\(') || text.includes('\\[')
}

/** Render one card's text; math-carrying text goes through the shared KaTeX Markdown renderer. */
function CardText({ text, labels, className }: {
  readonly text: string
  readonly labels: { code: { copyLabel: string; copiedLabel: string }; footnotes: string }
  readonly className: string | undefined
}): ReactNode {
  if (!hasMathDelimiters(text)) return <span className={className}>{text}</span>
  return (
    <span className={className}>
      <MarkdownText text={text} labels={labels} variant="compact" />
    </span>
  )
}

/** Mount-time entrance flag: panels animate `scale(0.95) -> 1` once after their first paint. */
function useEntrance(): boolean {
  const [entered, setEntered] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(frame)
  }, [])
  return entered
}

/** Anchored popover surface with the shared `scale(0.95) -> 1` entrance animation. */
function PopoverSurface({ anchor, origin, ariaLabel, children }: {
  readonly anchor: { readonly top: number; readonly left: number }
  readonly origin: string
  readonly ariaLabel: string
  readonly children: ReactNode
}): ReactNode {
  const entered = useEntrance()
  return (
    <div
      className={css.popoverPanel}
      data-entered={entered}
      role="dialog"
      aria-label={ariaLabel}
      style={{ top: anchor.top, left: anchor.left, transformOrigin: origin }}
    >
      {children}
    </div>
  )
}

/**
 * Read one browser file and validate it as a real PDF (extension plus `%PDF-` magic bytes).
 * @param file - picked file
 * @returns - file bytes, or null when the read fails or the content is not a PDF
 */
async function readValidPdfFile(file: File): Promise<Uint8Array | null> {
  let bytes: Uint8Array
  try { bytes = await readBrowserFileBytes(file) } catch { return null }
  const pdfName = file.name.toLowerCase().endsWith('.pdf')
  return pdfName && looksLikePdfBytes(bytes) ? bytes : null
}

/** Render the Study Practice session view in five localized tabs. */
export function ExamPracticeView({ remote, sessionId, inputActions, t }: Props): ReactNode {
  const [tab, setTab] = useState<TabValue>('overview')
  const [state, setState] = useState<PracticeState | undefined>(undefined)
  const [noticeText, setNoticeText] = useState('')
  const [noticeKind, setNoticeKind] = useState<'info' | 'error'>('info')
  const [animateIndicator, setAnimateIndicator] = useState(true)

  const [hostSummaries, setHostSummaries] = useState<readonly LibraryExamSummary[]>([])
  const [sandboxAvailable, setSandboxAvailable] = useState<boolean | undefined>(undefined)
  const [folderLabel, setFolderLabel] = useState('')
  const [idbMetas, setIdbMetas] = useState<readonly IndexedDbPdfMeta[]>([])
  const [localRecords, setLocalRecords] = useState<readonly PdfExamRecord[]>([])

  // Study sheets
  const [hostSheets, setHostSheets] = useState<readonly StudySheetRecord[]>([])
  const [sheetsAvailable, setSheetsAvailable] = useState<boolean | undefined>(undefined)
  const [sheetsFolderLabel, setSheetsFolderLabel] = useState('')
  const [idbSheetMetas, setIdbSheetMetas] = useState<readonly IndexedDbSheetMeta[]>([])
  const [sheetRecords, setSheetRecords] = useState<readonly StudySheetRecord[]>([])
  const [sheetsQuery, setSheetsQuery] = useState('')
  const [sheetOpenKey, setSheetOpenKey] = useState<string | null>(null)

  const [overviewFilter, setOverviewFilter] = useState<LibraryFilter>('all')
  const [overviewQuery, setOverviewQuery] = useState('')
  const [examsFilter, setExamsFilter] = useState<LibraryFilter>('all')
  const [examsQuery, setExamsQuery] = useState('')

  const [editingKey, setEditingKey] = useState<string | undefined>(undefined)
  const [editDraft, setEditDraft] = useState<{ title: string; category: ExamCategory }>({ title: '', category: 'Other' })

  const [pdfOpenKey, setPdfOpenKey] = useState<string | null>(null)

  // Flashcards: library, editor, review, and AnkiDroid TSV bridge
  const [cardQuery, setCardQuery] = useState('')
  const [cardFilter, setCardFilter] = useState('')
  const [cardEditor, setCardEditor] = useState<CardEditorState | undefined>(undefined)
  const [editorFront, setEditorFront] = useState('')
  const [editorBack, setEditorBack] = useState('')
  const [editorTags, setEditorTags] = useState('')
  const [editorDeck, setEditorDeck] = useState('')
  const [editorBusy, setEditorBusy] = useState(false)
  const [confirmState, setConfirmState] = useState<ConfirmState | undefined>(undefined)
  const [importPreview, setImportPreview] = useState<ImportPreviewState | undefined>(undefined)
  const [importSkipDuplicates, setImportSkipDuplicates] = useState(true)
  const [importDeck, setImportDeck] = useState('')
  const [importTags, setImportTags] = useState('')
  const [importBusy, setImportBusy] = useState(false)
  const [showBack, setShowBack] = useState(false)
  // Spoiler guard: library answers stay hidden until the reader reveals them.
  const [revealedBacks, setRevealedBacks] = useState<ReadonlySet<string>>(() => new Set())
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
  const sheetInputRef = useRef<HTMLInputElement | null>(null)
  const jsonInputRef = useRef<HTMLInputElement | null>(null)
  const importInputRef = useRef<HTMLInputElement | null>(null)
  const importTriggerRef = useRef<HTMLButtonElement | null>(null)
  const pdfBlobsInSession = useRef(new Map<string, Uint8Array>())
  const sheetBlobsInSession = useRef(new Map<string, Uint8Array>())
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])

  const tExam = useCallback(
    (key: ExamEngineKey, params?: Record<string, unknown>) => t(key, params),
    [t],
  )

  const markdownLabels = useMemo(() => ({
    code: { copyLabel: tExam('markdown.copy'), copiedLabel: tExam('markdown.copied') },
    footnotes: tExam('markdown.footnotes'),
  }), [tExam])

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

  const loadSheets = useCallback(async (): Promise<void> => {
    try {
      const response = await remote.listStudySheets({ sessionId })
      const data = unwrapRemote<ListStudySheetsResponse>(response)
      if (data !== undefined && Array.isArray(data.sheets)) {
        setHostSheets(data.sheets)
        setSheetsAvailable(data.sandboxAvailable)
        setSheetsFolderLabel(typeof data.folderLabel === 'string' ? data.folderLabel : '')
      } else {
        setHostSheets([])
        setSheetsAvailable(false)
      }
    } catch {
      setHostSheets([])
      setSheetsAvailable(false)
    }
    void listStoredSheetMetas().then(metas => setIdbSheetMetas(metas))
    void listCachedSheetRecords().then(records => setSheetRecords(prev => {
      const byKey = new Map<string, StudySheetRecord>()
      for (const record of records) byKey.set(record.key, record)
      for (const record of prev) {
        const prior = byKey.get(record.key)
        if (prior === undefined || record.updatedAt > prior.updatedAt) byKey.set(record.key, record)
      }
      return [...byKey.values()]
    }))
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
    void loadSheets()
    void listStoredPdfMetas().then(metas => { if (alive) setIdbMetas(metas) })
    void listCachedPdfRecords().then(records => { if (alive) setLocalRecords(prev => mergePdfExamRecords(records, prev)) })
    return () => { alive = false }
  }, [remote, sessionId, loadLibrary, loadSheets, tExam])

  const mergedRecords = useMemo(
    () => mergePdfExamRecords(state?.pdfExams ?? [], localRecords),
    [state?.pdfExams, localRecords],
  )

  const mergedRows = useMemo(() => mergeLibraryRows({
    hostSummaries,
    indexedDbPdfs: idbMetas,
    records: mergedRecords,
    customPacks: state?.exams ?? [],
  }), [hostSummaries, idbMetas, mergedRecords, state?.exams])

  const overviewRows = useMemo(
    () => filterLibraryRows(mergedRows, overviewFilter, overviewQuery),
    [mergedRows, overviewFilter, overviewQuery],
  )
  const examsLibraryRows = useMemo(
    () => filterLibraryRows(mergedRows, examsFilter, examsQuery),
    [mergedRows, examsFilter, examsQuery],
  )

  // Sheet rows: Host sandbox scan plus IndexedDB-only uploads, deduplicated by key.
  const sheetRows = useMemo<StudySheetRow[]>(() => {
    const rows: StudySheetRow[] = []
    const seenKeys = new Set<string>()
    for (const record of hostSheets) {
      if (seenKeys.has(record.key)) continue
      seenKeys.add(record.key)
      const cached = sheetRecords.find(item => item.key === record.key)
      rows.push({
        key: record.key,
        fileName: record.fileName,
        title: cached?.title ?? record.title,
        origin: record.origin,
        storage: 'host',
        size: record.size,
        updatedAt: record.updatedAt,
        ...(cached?.lastPage !== undefined ? { lastPage: cached.lastPage } : (record.lastPage !== undefined ? { lastPage: record.lastPage } : {})),
      })
    }
    for (const meta of idbSheetMetas) {
      const key = `sheet:${meta.fileName}`
      if (seenKeys.has(key)) continue
      seenKeys.add(key)
      const cached = sheetRecords.find(item => item.key === key)
      rows.push({
        key,
        fileName: meta.fileName,
        title: cached?.title ?? meta.title,
        origin: cached?.origin ?? 'indexeddb',
        storage: 'indexeddb',
        size: meta.size,
        updatedAt: cached?.updatedAt ?? meta.updatedAt,
        ...(cached?.lastPage !== undefined ? { lastPage: cached.lastPage } : {}),
      })
    }
    return rows.sort((left, right) => left.title.localeCompare(right.title))
  }, [hostSheets, idbSheetMetas, sheetRecords])

  const sheetsQueryRows = useMemo(() => {
    const needle = sheetsQuery.trim().toLowerCase()
    if (needle === '') return sheetRows
    return sheetRows.filter(row =>
      row.title.toLowerCase().includes(needle) || row.fileName.toLowerCase().includes(needle))
  }, [sheetRows, sheetsQuery])

  const lastReadSheet = useMemo(() => {
    let best: StudySheetRow | undefined
    for (const row of sheetRows) {
      if (row.lastPage === undefined) continue
      if (best === undefined || row.updatedAt > best.updatedAt) best = row
    }
    return best
  }, [sheetRows])

  const unresolvedMistakes = useMemo(() => unresolvedPdfMistakes(mergedRecords), [mergedRecords])
  const resolvedMistakes = useMemo(() => resolvedPdfMistakes(mergedRecords), [mergedRecords])
  const weakTopics = useMemo(() => weakCategories(mergedRecords, 4), [mergedRecords])
  const trendScores = useMemo(() => netTrendScores(mergedRecords), [mergedRecords])
  const pdfOpenRow = useMemo(
    () => (pdfOpenKey === null ? undefined : mergedRows.find(item => item.key === pdfOpenKey)),
    [pdfOpenKey, mergedRows],
  )
  const sheetOpenRow = useMemo(
    () => (sheetOpenKey === null ? undefined : sheetRows.find(item => item.key === sheetOpenKey)),
    [sheetOpenKey, sheetRows],
  )

  const flashcards = useMemo(() => state?.flashcards ?? [], [state?.flashcards])
  const dueCards = useMemo(() => flashcards.filter(card => card.dueAt <= Date.now()), [flashcards])
  const activeDueCard = dueCards.length > 0 ? dueCards[Math.min(cardIndex, dueCards.length - 1)] : undefined
  const filteredCards = useMemo(
    () => filterFlashcards(flashcards, cardFilter, cardQuery),
    [flashcards, cardFilter, cardQuery],
  )
  const tagChips = useMemo(() => discoveredFlashcardTags(flashcards), [flashcards])
  const deckChips = useMemo(() => discoveredFlashcardDecks(flashcards), [flashcards])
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

  const handleSheetRecordChange = useCallback((record: StudySheetRecord): void => {
    setSheetRecords(prev => [...prev.filter(item => item.key !== record.key), record])
    setState(prev => {
      if (prev === undefined) return { ...EMPTY_STATE, studySheets: [record] }
      return { ...prev, studySheets: [...(prev.studySheets ?? []).filter(item => item.key !== record.key), record] }
    })
    setHostSheets(prev => prev.map(item => item.key === record.key ? record : item))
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

  const readSheetBytesFor = useCallback(async (fileName: string): Promise<Uint8Array | null> => {
    const memoryCopy = sheetBlobsInSession.current.get(fileName)
    if (memoryCopy !== undefined) return memoryCopy
    const response = await remote.readStudySheetPdf({ sessionId, fileName }).catch(() => undefined)
    const payload = unwrapRemote<{ data: Uint8Array }>(response)
    if (payload !== undefined && payload.data !== undefined) return new Uint8Array(payload.data)
    return await readStoredSheetBytes(fileName)
  }, [remote, sessionId])

  const switchTab = useCallback((next: TabValue): void => {
    setTab(next)
    setPdfOpenKey(null)
    setSheetOpenKey(null)
    if (next !== 'exams') setActivePack(undefined)
    setEditingKey(undefined)
    setConfirmState(undefined)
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
    setAnimateIndicator(false)
    const targetTab = TAB_ORDER[next]
    /* v8 ignore next -- next is modulo TAB_ORDER.length, so TAB_ORDER[next] always exists */
    if (targetTab === undefined) return
    switchTab(targetTab)
    tabRefs.current[next]?.focus()
  }, [tab, switchTab])

  // ---- Flashcards handlers ------------------------------------------------

  const closeCardEditor = useCallback((): void => {
    setCardEditor(undefined)
    setEditorBusy(false)
  }, [])

  const beginNewCard = useCallback((event: ReactMouseEvent<HTMLElement>): void => {
    setEditorFront('')
    setEditorBack('')
    setEditorTags('')
    setEditorDeck('')
    setCardEditor({ card: undefined, origin: originFromTrigger(event.currentTarget) })
  }, [])

  const beginEditCard = useCallback((card: Flashcard, event: ReactMouseEvent<HTMLElement>): void => {
    setEditorFront(card.front)
    setEditorBack(card.back)
    setEditorTags(card.tags.join(', '))
    setEditorDeck(card.deck ?? '')
    setCardEditor({ card, origin: originFromTrigger(event.currentTarget) })
  }, [])

  const saveCardFromEditor = useCallback((): void => {
    const cleanFront = editorFront.trim().slice(0, 2000)
    const cleanBack = editorBack.trim().slice(0, 4000)
    if (!cleanFront || !cleanBack) return
    const cleanTags = [...new Set(editorTags.split(',').map(tag => tag.trim()).filter(Boolean))].slice(0, 12)
    const cleanDeck = editorDeck.trim().slice(0, 64)
    setEditorBusy(true)
    const request = {
      sessionId,
      front: cleanFront,
      back: cleanBack,
      tags: cleanTags,
      ...(cleanDeck !== '' ? { deck: cleanDeck } : {}),
    }
    const call = cardEditor?.card !== undefined
      ? remote.updateFlashcard({ ...request, cardId: cardEditor.card.id })
      : remote.saveFlashcard(request)
    call.then(response => {
      const data = unwrapRemote<PracticeState>(response)
      if (data !== undefined) {
        setState(data)
        setNoticeKind('info')
        setNoticeText('')
        closeCardEditor()
      } else {
        setNoticeKind('error')
        setNoticeText(tExam('error.save'))
        setEditorBusy(false)
      }
    }).catch(() => {
      setNoticeKind('error')
      setNoticeText(tExam('error.save'))
      setEditorBusy(false)
    })
  }, [editorFront, editorBack, editorTags, editorDeck, cardEditor?.card, remote, sessionId, tExam, closeCardEditor])

  const requestDeleteCard = useCallback((card: Flashcard, event: ReactMouseEvent<HTMLElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect()
    setConfirmState({
      kind: 'card',
      key: card.id,
      title: card.front,
      anchor: { top: rect.bottom + 6, left: Math.max(8, rect.right - 260) },
      origin: 'top right',
    })
  }, [])

  const deleteCard = useCallback((cardId: string): void => {
    setConfirmState(undefined)
    void remote.deleteFlashcard({ sessionId, cardId }).then(response => {
      const data = unwrapRemote<PracticeState>(response)
      if (data !== undefined) {
        setState(data)
        setNoticeKind('info')
        setNoticeText('')
      } else {
        setNoticeKind('error')
        setNoticeText(tExam('error.save'))
      }
    }).catch(() => {
      setNoticeKind('error')
      setNoticeText(tExam('error.save'))
    })
  }, [remote, sessionId, tExam])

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

  // Space reveals the answer; 1–4 grade it (Anki-style), skipped while a dialog is open or typing.
  useEffect(() => {
    if (tab !== 'flashcards' || cardEditor !== undefined || importPreview !== undefined || confirmState !== undefined) return
    const onKey = (event: globalThis.KeyboardEvent): void => {
      const target = event.target
      if (target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return
      if (event.key === ' ' || event.key === 'Spacebar') {
        if (activeDueCard === undefined || showBack) return
        event.preventDefault()
        setShowBack(true)
        return
      }
      if (showBack && activeDueCard !== undefined) {
        const gradeIndex = ['1', '2', '3', '4'].indexOf(event.key)
        if (gradeIndex >= 0) {
          event.preventDefault()
          const grade = GRADES[gradeIndex]
          /* v8 ignore next -- GRADES has exactly four entries matching the digit map */
          if (grade !== undefined) gradeCard(grade)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tab, cardEditor, importPreview, confirmState, activeDueCard, showBack, gradeCard])

  const exportTsv = useCallback((): void => {
    const cards = state?.flashcards ?? []
    if (cards.length === 0) {
      setNoticeKind('info')
      setNoticeText(tExam('tsv.empty'))
      return
    }
    const tsvText = flashcardsToAnkiTsv(cards)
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

  const onImportFileSelected = useCallback(async (file: File | undefined, trigger: HTMLElement | null): Promise<void> => {
    if (file === undefined) return
    try {
      const rawText = typeof file.text === 'function'
        ? await file.text()
        : new TextDecoder().decode(await file.arrayBuffer())
      if (rawText.trim() === '') {
        setNoticeKind('error')
        setNoticeText(tExam('cards.importEmptyFile'))
        return
      }
      const parsed = parseAnkiTsv(rawText)
      if (parsed.error !== undefined) {
        setNoticeKind('error')
        setNoticeText(tExam('cards.importError'))
        return
      }
      const rect = trigger?.getBoundingClientRect()
      setImportSkipDuplicates(true)
      setImportDeck('')
      setImportTags('')
      setImportPreview({
        fileName: file.name,
        cards: parsed.cards,
        separator: parsed.separator === '\t' ? 'tab' : parsed.separator,
        anchor: rect !== undefined
          ? { top: rect.bottom + 6, left: Math.max(8, Math.min(rect.left, window.innerWidth - 360)) }
          : { top: 120, left: 40 },
        origin: originFromTrigger(trigger),
      })
    } catch {
      setNoticeKind('error')
      setNoticeText(tExam('cards.importError'))
    }
    if (importInputRef.current !== null) importInputRef.current.value = ''
  }, [tExam])

  const confirmImport = useCallback((): void => {
    if (importPreview === undefined || importBusy) return
    const existingKeys = new Set(flashcards.map(card => flashcardDuplicateKey(card.front, card.back)))
    const defaults = {
      deck: importDeck.trim().slice(0, 64),
      tags: importTags.split(',').map(tag => tag.trim()).filter(Boolean).slice(0, 12),
    }
    const batchKeys = new Set<string>()
    const drafts: Array<{ front: string; back: string; tags?: readonly string[]; deck?: string }> = []
    for (const card of importPreview.cards) {
      const deck = card.deck ?? (defaults.deck !== '' ? defaults.deck : undefined)
      const tags = card.tags.length > 0 ? card.tags : defaults.tags
      const key = flashcardDuplicateKey(card.front, card.back)
      if (importSkipDuplicates && (existingKeys.has(key) || batchKeys.has(key))) continue
      batchKeys.add(key)
      drafts.push({
        front: card.front,
        back: card.back,
        tags: [...tags],
        ...(deck !== undefined && deck !== '' ? { deck } : {}),
      })
    }
    if (drafts.length === 0) {
      setNoticeKind('info')
      setNoticeText(tExam('cards.importNothingNotice'))
      setImportPreview(undefined)
      return
    }
    setImportBusy(true)
    void remote.importFlashcards({ sessionId, cards: drafts }).then(response => {
      const data = unwrapRemote<PracticeState>(response)
      setImportPreview(undefined)
      setImportBusy(false)
      if (data !== undefined) {
        setState(data)
        setNoticeKind('info')
        setNoticeText(drafts.length === 1 ? tExam('cards.importedNoticeOne') : tExam('cards.importedNotice', { count: drafts.length }))
      } else {
        setNoticeKind('error')
        setNoticeText(tExam('error.save'))
      }
    }).catch(() => {
      setImportPreview(undefined)
      setImportBusy(false)
      setNoticeKind('error')
      setNoticeText(tExam('error.save'))
    })
  }, [importPreview, importBusy, flashcards, importDeck, importTags, importSkipDuplicates, remote, sessionId, tExam])

  // ---- Study sheet upload / delete ----------------------------------------

  const handleSheetUpload = useCallback(async (files: FileList | readonly File[] | null | undefined): Promise<void> => {
    if (files === null || files === undefined) return
    const list = Array.from(files)
    if (list.length === 0) return
    let anySaved = false
    let anyFailed = false
    let anySessionOnly = false
    for (const file of list) {
      const bytes = await readValidPdfFile(file)
      if (bytes === null) { anyFailed = true; continue }

      let savedOnHost = false
      try {
        const response = await remote.uploadStudySheetPdf({
          sessionId,
          fileName: file.name,
          dataBase64: bytesToBase64(bytes),
          title: file.name,
        })
        const payload = unwrapRemote<UploadStudySheetResponse>(response)
        if (payload !== undefined && payload.sheet !== undefined) {
          savedOnHost = true
          if (payload.state !== undefined) setState(payload.state)
        }
      } catch { savedOnHost = false }

      if (savedOnHost) {
        sheetBlobsInSession.current.set(file.name, bytes)
        await loadSheets()
        anySaved = true
      } else {
        const taken = new Set<string>([
          ...hostSheets.map(item => item.fileName),
          ...idbSheetMetas.map(item => item.fileName),
        ])
        const targetName = uniqueUploadName(file.name, taken)
        const now = Date.now()
        sheetBlobsInSession.current.set(targetName, bytes)
        const savedInIdb = await saveStoredSheet({
          fileName: targetName,
          title: targetName,
          size: bytes.byteLength,
          updatedAt: now,
          blob: pdfBytesToBlob(bytes),
        })
        if (!savedInIdb) anySessionOnly = true
        const record: StudySheetRecord = {
          key: `sheet:${targetName}`,
          fileName: targetName,
          title: targetName,
          origin: 'indexeddb',
          size: bytes.byteLength,
          updatedAt: now,
        }
        await cacheSheetRecord(record)
        void remote.saveStudySheetProgress({ sessionId, record }).catch(() => undefined)
        setIdbSheetMetas(prev => [...prev.filter(item => item.fileName !== targetName), {
          fileName: targetName,
          title: targetName,
          size: bytes.byteLength,
          updatedAt: now,
        }])
        handleSheetRecordChange(record)
        anySaved = true
      }
    }
    setNoticeKind(anyFailed && !anySaved ? 'error' : 'info')
    if (anyFailed) setNoticeText(tExam('sheets.uploadError'))
    else if (anySessionOnly) setNoticeText(tExam('pdf.sessionOnlyNotice'))
    else setNoticeText(tExam('sheets.uploadedNotice'))
    if (sheetInputRef.current !== null) sheetInputRef.current.value = ''
  }, [remote, sessionId, hostSheets, idbSheetMetas, loadSheets, handleSheetRecordChange, tExam])

  const requestDeleteSheet = useCallback((row: StudySheetRow, event: ReactMouseEvent<HTMLElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect()
    setConfirmState({
      kind: 'sheet',
      key: row.key,
      title: row.title,
      anchor: { top: rect.bottom + 6, left: Math.max(8, rect.right - 260) },
      origin: 'top right',
    })
  }, [])

  const confirmDeleteSheet = useCallback(async (row: StudySheetRow): Promise<void> => {
    setConfirmState(undefined)
    const isHostFile = row.storage === 'host' && row.key.startsWith('host:')
    if (isHostFile) {
      try {
        const response = await remote.deleteStudySheet({ sessionId, key: row.key, fileName: row.fileName })
        const nextState = unwrapRemote<PracticeState>(response)
        if (nextState !== undefined) setState(nextState)
      } catch {
        setNoticeKind('error')
        setNoticeText(tExam('error.save'))
        return
      }
    }
    await deleteStoredSheet(row.fileName)
    await deleteCachedSheetRecord(row.key)
    sheetBlobsInSession.current.delete(row.fileName)
    setSheetRecords(prev => prev.filter(item => item.key !== row.key))
    setIdbSheetMetas(prev => prev.filter(item => row.storage !== 'indexeddb' || item.fileName !== row.fileName))
    setHostSheets(prev => prev.filter(item => item.key !== row.key))
    setState(prev => prev === undefined ? prev : {
      ...prev,
      studySheets: (prev.studySheets ?? []).filter(item => item.key !== row.key),
    })
    if (sheetOpenKey === row.key) setSheetOpenKey(null)
    setNoticeKind('info')
    setNoticeText(tExam('sheets.deletedNotice'))
  }, [remote, sessionId, sheetOpenKey, tExam])

  // ---- PDF exam flows (preserved) -----------------------------------------

  // PDF upload with Host -> IndexedDB fallback
  const handlePdfUpload = useCallback(async (files: FileList | readonly File[] | null | undefined): Promise<void> => {
    if (files === null || files === undefined) return
    const list = Array.from(files)
    if (list.length === 0) return
    let anySaved = false
    let anyFailed = false
    let anySessionOnly = false
    for (const file of list) {
      const bytes = await readValidPdfFile(file)
      if (bytes === null) { anyFailed = true; continue }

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

  // Metadata editing
  const beginEditMetadata = useCallback((row: LibraryExamSummary): void => {
    setConfirmState(undefined)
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

  const requestDeleteExam = useCallback((row: LibraryExamSummary, event: ReactMouseEvent<HTMLElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect()
    setConfirmState({
      kind: 'exam',
      key: row.key,
      title: row.title,
      anchor: { top: rect.bottom + 6, left: Math.max(8, rect.right - 260) },
      origin: 'top right',
    })
  }, [])

  const confirmDeleteExam = useCallback(async (row: LibraryExamSummary): Promise<void> => {
    setConfirmState(undefined)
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
    setSheetOpenKey(null)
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
    setConfirmState(undefined)
    setPdfOpenKey(row.key)
  }, [startPack])

  const statusDetailContent = (detail: RowStatusDetail): string => {
    if (detail.kind === 'in-progress') return tExam('pdf.statusInProgress', { answered: detail.answered, total: detail.total })
    if (detail.kind === 'completed') return tExam('pdf.statusCompleted', { net: formatNet(detail.net) })
    return tExam('pdf.statusNotStarted', { count: detail.total })
  }

  const handlePdfViewerBack = useCallback((): void => { setPdfOpenKey(null); void loadLibrary() }, [loadLibrary])
  const handleSheetReaderBack = useCallback((): void => { setSheetOpenKey(null); void loadSheets() }, [loadSheets])
  const libraryEmptyCopy = mergedRows.length === 0 ? tExam('pdf.libraryEmpty') : tExam('pdf.emptyFiltered')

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

  const renderExamRow = (row: LibraryExamSummary, compact: boolean): ReactNode => {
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
                  aria-label={tExam('pdf.deleteAction')}
                  onClick={event => requestDeleteExam(row, event)}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
                  </svg>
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
      </div>
    )
  }

  const renderSheetRow = (row: StudySheetRow): ReactNode => {
    const resumed = row.lastPage !== undefined && row.lastPage > 1
    return (
      <div className={css.libraryRowWrap} key={row.key} data-sheet-key={row.key}>
        <div className={css.libraryRow}>
          <div className={css.libraryMeta}>
            <div className={css.libraryNameLine}>
              <span className={css.libraryName}>{row.title}</span>
              <span className={css.sourceBadge}>{row.origin === 'uploaded' ? tExam('pdf.sourceUploaded') : tExam('pdf.sourceLocal')}</span>
            </div>
            <span className={css.librarySub}>{resumed ? tExam('sheets.resumeBadge', { page: row.lastPage as number }) : ''}</span>
          </div>
          <div className={css.libraryActions}>
            <button
              type="button"
              className={css.btnQuiet}
              aria-label={tExam('sheets.deleteConfirmTitle', { title: row.title })}
              onClick={event => requestDeleteSheet(row, event)}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
              </svg>
            </button>
            <button type="button" className={css.btn} onClick={() => { setEditingKey(undefined); setSheetOpenKey(row.key) }}>
              {resumed ? tExam('sheets.resumeAction') : tExam('sheets.readAction')}
            </button>
          </div>
        </div>
      </div>
    )
  }

  const toggleBackReveal = (cardId: string): void => {
    setRevealedBacks(prev => {
      const next = new Set(prev)
      if (next.has(cardId)) next.delete(cardId)
      else next.add(cardId)
      return next
    })
  }

  const renderCardRow = (card: Flashcard): ReactNode => {
    const status = flashcardDueStatus(card, Date.now())
    const chipLabel = card.deck !== undefined && card.deck !== '' ? card.deck : card.tags[0]
    const backRevealed = revealedBacks.has(card.id)
    return (
      <div className={css.cardRowWrap} key={card.id} data-card-id={card.id} data-back-revealed={backRevealed}>
        <div className={css.cardRow}>
          <div className={css.cardRowMain}>
            <span className={css.cardRowFront}>
              <CardText text={card.front} labels={markdownLabels} className={css.cardRowFrontText} />
            </span>
            <span className={css.cardRowBack}>
              {backRevealed
                ? <CardText text={card.back} labels={markdownLabels} className={css.cardRowBackText} />
                : <span className={css.cardRowBackHidden}>{tExam('cards.backHidden')}</span>}
            </span>
          </div>
          <div className={css.cardRowSide}>
            {chipLabel !== undefined && <span className={css.tag}>{chipLabel}</span>}
            <span className={status.due ? css.dueNowBadge : css.librarySub}>
              {status.due ? tExam('cards.dueNow') : tExam('cards.inDays', { days: status.days })}
            </span>
            <div className={css.cardRowActions}>
              <button
                type="button"
                className={css.iconGhostBtn}
                aria-label={backRevealed ? tExam('hide.answer') : tExam('show.answer')}
                title={backRevealed ? tExam('hide.answer') : tExam('show.answer')}
                aria-pressed={backRevealed}
                onClick={() => toggleBackReveal(card.id)}
              >
                {backRevealed ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
                    <path d="M10.7 5.9A10.8 10.8 0 0 1 22 12a13.7 13.7 0 0 1-2.9 3.7M6.6 6.9A13.5 13.5 0 0 0 2 12s3.5 7 10 7c1.2 0 2.3-.2 3.3-.6" />
                    <path d="m3 3 18 18" />
                  </svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                )}
              </button>
              <button
                type="button"
                className={css.iconGhostBtn}
                aria-label={tExam('cards.editCard')}
                title={tExam('cards.editCard')}
                onClick={event => beginEditCard(card, event)}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3Z" />
                  <path d="M13.5 6.5l3 3" />
                </svg>
              </button>
              <button
                type="button"
                className={css.iconGhostBtn}
                aria-label={tExam('cards.deleteCard')}
                title={tExam('cards.deleteCard')}
                onClick={event => requestDeleteCard(card, event)}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                  <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  const renderCardEditor = (): ReactNode => {
    if (cardEditor === undefined) return null
    const isEdit = cardEditor.card !== undefined
    const previewText = editorFront.trim() !== '' ? editorFront : ''
    const previewBack = editorBack.trim() !== '' ? editorBack : ''
    const showPreview = hasMathDelimiters(previewText) || hasMathDelimiters(previewBack)
    return createPortal(
      <div
        className={css.modalOverlay}
        role="presentation"
        onMouseDown={event => { if (event.target === event.currentTarget) closeCardEditor() }}
      >
        <EditorPanel
          title={isEdit ? tExam('cards.editTitle') : tExam('cards.newCardTitle')}
          origin={cardEditor.origin}
          onClose={closeCardEditor}
          footer={(
            <>
              <button type="button" className={css.btn} data-active="true" disabled={editorBusy} onClick={saveCardFromEditor}>
                {tExam('save.card')}
              </button>
              <button type="button" className={css.btnQuiet} onClick={closeCardEditor}>{tExam('pdf.cancel')}</button>
            </>
          )}
        >
          <div className={css.fieldStack}>
            <label className={css.fieldLabel} htmlFor="practice-card-editor-front">{tExam('front')}</label>
            <input
              id="practice-card-editor-front"
              className={css.input}
              placeholder={tExam('front.placeholder')}
              value={editorFront}
              onChange={event => setEditorFront(event.currentTarget.value)}
            />
          </div>
          <div className={css.fieldStack}>
            <label className={css.fieldLabel} htmlFor="practice-card-editor-back">{tExam('back')}</label>
            <input
              id="practice-card-editor-back"
              className={css.input}
              placeholder={tExam('back.placeholder')}
              value={editorBack}
              onChange={event => setEditorBack(event.currentTarget.value)}
            />
          </div>
          <div className={css.editorGrid}>
            <div className={css.fieldStack}>
              <label className={css.fieldLabel} htmlFor="practice-card-editor-tags">{tExam('tags')}</label>
              <input
                id="practice-card-editor-tags"
                className={css.input}
                placeholder={tExam('tags.placeholder')}
                value={editorTags}
                onChange={event => setEditorTags(event.currentTarget.value)}
              />
            </div>
            <div className={css.fieldStack}>
              <label className={css.fieldLabel} htmlFor="practice-card-editor-deck">{tExam('cards.deck')}</label>
              <input
                id="practice-card-editor-deck"
                className={css.input}
                placeholder={tExam('cards.deckPlaceholder')}
                value={editorDeck}
                onChange={event => setEditorDeck(event.currentTarget.value)}
              />
            </div>
          </div>
          {showPreview && (
            <div className={css.editorPreview}>
              <span className={css.fieldLabel}>{tExam('cards.preview')}</span>
              {previewText !== '' && <CardText text={previewText} labels={markdownLabels} className={css.editorPreviewText} />}
              {previewBack !== '' && <CardText text={previewBack} labels={markdownLabels} className={css.editorPreviewText} />}
            </div>
          )}
        </EditorPanel>
      </div>,
      document.body,
    )
  }

  const renderImportPreview = (): ReactNode => {
    if (importPreview === undefined) return null
    const duplicates = importSkipDuplicates
      ? (() => {
        const seen = new Set(flashcards.map(card => flashcardDuplicateKey(card.front, card.back)))
        let count = 0
        const batch = new Set<string>()
        for (const card of importPreview.cards) {
          const key = flashcardDuplicateKey(card.front, card.back)
          if (seen.has(key) || batch.has(key)) count += 1
          else batch.add(key)
        }
        return count
      })()
      : 0
    return createPortal(
      <div className={css.popoverLayer}>
        <PopoverSurface anchor={importPreview.anchor} origin={importPreview.origin} ariaLabel={tExam('cards.importPreviewTitle')}>
          <div className={css.popoverHead}>
            <span className={css.popoverTitle}>{tExam('cards.importPreviewTitle')}</span>
            <button type="button" className={css.btnQuiet} aria-label={tExam('pdf.cancel')} onClick={() => setImportPreview(undefined)}>✕</button>
          </div>
          <p className={css.muted}>{importPreview.cards.length === 1 ? tExam('cards.importDetectedOne') : tExam('cards.importDetected', { count: importPreview.cards.length })} · {tExam('cards.importSeparator', { separator: importPreview.separator })}</p>
          {duplicates > 0 && <p className={css.muted}>{tExam('cards.importDuplicatesFound', { count: duplicates })}</p>}
          <label className={css.checkRow}>
            <input type="checkbox" checked={importSkipDuplicates} onChange={event => setImportSkipDuplicates(event.currentTarget.checked)} />
            <span>{tExam('cards.importSkipDuplicates')}</span>
          </label>
          <div className={css.fieldStack}>
            <label className={css.fieldLabel} htmlFor="practice-import-deck">{tExam('cards.importDefaultDeck')}</label>
            <input
              id="practice-import-deck"
              className={css.input}
              value={importDeck}
              placeholder={tExam('cards.deckPlaceholder')}
              onChange={event => setImportDeck(event.currentTarget.value)}
            />
          </div>
          <div className={css.fieldStack}>
            <label className={css.fieldLabel} htmlFor="practice-import-tags">{tExam('cards.importDefaultTags')}</label>
            <input
              id="practice-import-tags"
              className={css.input}
              value={importTags}
              placeholder={tExam('tags.placeholder')}
              onChange={event => setImportTags(event.currentTarget.value)}
            />
          </div>
          <div className={css.actionsRow}>
            <button
              type="button"
              className={css.btn}
              data-active="true"
              disabled={importBusy || importPreview.cards.length === 0}
              onClick={confirmImport}
            >
              {importPreview.cards.length === 1 ? tExam('cards.importConfirmOne') : tExam('cards.importConfirm', { count: importPreview.cards.length })}
            </button>
          </div>
        </PopoverSurface>
      </div>,
      document.body,
    )
  }

  const renderConfirmPopover = (): ReactNode => {
    if (confirmState === undefined) return null
    const body = confirmState.kind === 'card' ? tExam('cards.deleteConfirmBody') : tExam('sheets.deleteConfirmBody')
    const title = confirmState.kind === 'card'
      ? tExam('cards.deleteConfirmTitle')
      : tExam('sheets.deleteConfirmTitle', { title: confirmState.title })
    return createPortal(
      <div className={css.popoverLayer}>
        <PopoverSurface anchor={confirmState.anchor} origin={confirmState.origin} ariaLabel={title}>
          <span className={css.confirmTitle}>{title}</span>
          <span className={css.confirmBody}>{body}</span>
          <div className={css.confirmActions}>
            <button
              type="button"
              className={css.btn}
              data-active="true"
              onClick={() => {
                if (confirmState.kind === 'card') deleteCard(confirmState.key)
                else if (confirmState.kind === 'sheet') {
                  const row = sheetRows.find(item => item.key === confirmState.key)
                  if (row !== undefined) void confirmDeleteSheet(row)
                } else {
                  const row = mergedRows.find(item => item.key === confirmState.key)
                  if (row !== undefined) void confirmDeleteExam(row)
                }
              }}
            >
              {confirmState.kind === 'card' ? tExam('cards.confirmDelete') : tExam('sheets.confirmDelete')}
            </button>
            <button type="button" className={css.btnQuiet} onClick={() => setConfirmState(undefined)}>{tExam('pdf.cancel')}</button>
          </div>
        </PopoverSurface>
      </div>,
      document.body,
    )
  }

  const activeTab = tab
  const activeTabIndex = Math.max(0, TAB_ORDER.indexOf(activeTab))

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

  /** Shared `+ Add PDF` / refresh tools for the two PDF library cards. */
  const renderLibraryTools = (): ReactNode => (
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
  )

  /** Shared daily-goal progress bar used by the Overview card and the Quick review panel. */
  const renderGoalProgress = (): ReactNode => (
    <div
      className={css.goalTrack}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={DAILY_FLASHCARD_GOAL}
      aria-valuenow={Math.min(reviewedToday, DAILY_FLASHCARD_GOAL)}
    >
      <div className={css.goalBarFill} style={{ transform: `scaleX(${goalRatio})` }} />
    </div>
  )

  const renderMainPanel = (): ReactNode => {
    if (sheetOpenRow !== undefined) {
      return (
        <StudySheetReader
          key={sheetOpenRow.key}
          sheet={{
            key: sheetOpenRow.key,
            fileName: sheetOpenRow.fileName,
            title: sheetOpenRow.title,
            origin: sheetOpenRow.origin,
            storage: sheetOpenRow.storage,
            size: sheetOpenRow.size,
          }}
          sessionId={sessionId}
          remote={remote}
          inputActions={inputActions}
          t={tExam}
          lastPage={sheetOpenRow.lastPage}
          onBack={handleSheetReaderBack}
          onRecordChange={handleSheetRecordChange}
          onAddFlashcard={() => setCardEditor({ card: undefined, origin: 'center center' })}
          readSheetBytes={readSheetBytesFor}
        />
      )
    }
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
          <div className={css.overviewBody}>
            <section className={css.card} aria-label={tExam('pdf.libraryTitle')}>
              <div className={css.cardHead}>
                <h3 className={css.cardTitle}>{tExam('pdf.libraryTitle')}</h3>
                {renderLibraryTools()}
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
                  : overviewRows.map(row => renderExamRow(row, true))}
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
                  {renderGoalProgress()}
                  <button type="button" className={css.reviewCta} onClick={reviewDueCards}>{tExam('start.flashcards')}</button>
                </div>
              </section>

              <section className={css.card} aria-label={tExam('sheets.libraryTitle')}>
                <div className={css.cardHead}>
                  <h3 className={css.cardTitle}>{tExam('sheets.libraryTitle')}</h3>
                  <span className={css.tag}>{tExam('sheets.sheetCount', { count: sheetRows.length })}</span>
                </div>
                <div className={css.cardBody}>
                  {lastReadSheet !== undefined ? (
                    <>
                      <p className={css.quickResumeTitle}>
                        {tExam('sheets.quickResumeTitle', { title: lastReadSheet.title, page: lastReadSheet.lastPage ?? 1 })}
                      </p>
                      <button type="button" className={css.btn} onClick={() => setSheetOpenKey(lastReadSheet.key)}>
                        {tExam('sheets.quickResume')}
                      </button>
                    </>
                  ) : (
                    <p className={css.muted}>{tExam('sheets.quickResumeEmpty')}</p>
                  )}
                </div>
                <div className={css.notebookFooter}>
                  <button type="button" className={`${css.btn} ${css.fullBtn}`} onClick={() => switchTab('sheets')}>
                    {tExam('sheets.openEntry')}
                  </button>
                </div>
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
        )}

        {activeTab === 'sheets' && (
          <section className={css.card} aria-label={tExam('sheets.libraryTitle')}>
            <div className={css.cardHead}>
              <h3 className={css.cardTitle}>{tExam('sheets.libraryTitle')}</h3>
              <div className={css.cardTools}>
                <span className={css.tag}>{tExam('sheets.sheetCount', { count: sheetRows.length })}</span>
                <button type="button" className={css.btn} onClick={() => sheetInputRef.current?.click()}>
                  <span aria-hidden="true">+</span>
                  <span>{tExam('sheets.addSheet')}</span>
                </button>
              </div>
            </div>
            <div className={css.controlsRow}>
              <input
                id="sheets-search"
                type="search"
                className={css.input}
                placeholder={tExam('sheets.searchPlaceholder')}
                aria-label={tExam('sheets.searchLabel')}
                value={sheetsQuery}
                onChange={event => setSheetsQuery(event.currentTarget.value)}
              />
            </div>
            {sheetsAvailable === false && (
              <div className={css.controlsRow}>
                <p className={css.muted}>{tExam('sheets.folderFallbackNote')}</p>
                {sheetsFolderLabel !== '' && <p className={css.muted}>{tExam('sheets.folderHint', { folder: sheetsFolderLabel })}</p>}
              </div>
            )}
            <div className={css.libraryList}>
              {sheetsQueryRows.length === 0
                ? <div className={css.emptyState}>{sheetsQuery.trim() === '' ? tExam('sheets.empty') : tExam('sheets.emptyFiltered')}</div>
                : sheetsQueryRows.map(row => renderSheetRow(row))}
            </div>
          </section>
        )}

        {activeTab === 'flashcards' && (
          <div className={css.flashcardsBody}>
            <div className={css.cardsToolbar}>
              <input
                id="cards-search"
                type="search"
                className={css.input}
                placeholder={tExam('cards.searchPlaceholder')}
                aria-label={tExam('cards.searchLabel')}
                value={cardQuery}
                onChange={event => setCardQuery(event.currentTarget.value)}
              />
              <div className={css.chipRow} role="group" aria-label={tExam('cards.searchLabel')}>
                <button
                  type="button"
                  className={css.chip}
                  data-active={cardFilter === ''}
                  aria-pressed={cardFilter === ''}
                  onClick={() => setCardFilter('')}
                >
                  {tExam('cards.filterAll')}
                </button>
                {[...deckChips, ...tagChips].map(chip => (
                  <button
                    key={`chip:${chip}`}
                    type="button"
                    className={css.chip}
                    data-active={cardFilter === chip}
                    aria-pressed={cardFilter === chip}
                    onClick={() => setCardFilter(prev => (prev === chip ? '' : chip))}
                  >
                    {chip}
                  </button>
                ))}
              </div>
              <div className={css.cardsToolbarActions}>
                <button
                  type="button"
                  className={css.btn}
                  ref={importTriggerRef}
                  onClick={() => importInputRef.current?.click()}
                >
                  {tExam('cards.importTsv')}
                </button>
                <button type="button" className={css.btn} onClick={exportTsv}>{tExam('cards.exportTsv')}</button>
                <button type="button" className={css.btn} onClick={event => beginNewCard(event)}>
                  <span aria-hidden="true">+</span>
                  <span>{tExam('cards.newCard')}</span>
                </button>
                <button type="button" className={css.reviewDueBtn} onClick={reviewDueCards}>
                  {tExam('cards.reviewDue', { count: dueCards.length })}
                </button>
              </div>
            </div>

            <div className={css.cardsGrid}>
              <section className={css.card} aria-label={tExam('cards.libraryTitle')}>
                <div className={css.cardHead}>
                  <h3 className={css.cardTitle}>{tExam('cards.libraryTitle')}</h3>
                  <span className={css.cardTools}>
                  <span className={css.tag}>{flashcards.length === 1 ? tExam('cards.totalOne') : tExam('cards.total', { count: flashcards.length })}</span>
                  {filteredCards.length > 0 && (
                    <button
                      type="button"
                      className={css.btnQuiet}
                      aria-pressed={filteredCards.every(card => revealedBacks.has(card.id))}
                      onClick={() => {
                        const allRevealed = filteredCards.every(card => revealedBacks.has(card.id))
                        setRevealedBacks(prev => {
                          if (allRevealed) return new Set()
                          const next = new Set(prev)
                          for (const card of filteredCards) next.add(card.id)
                          return next
                        })
                      }}
                    >
                      {filteredCards.every(card => revealedBacks.has(card.id)) ? tExam('cards.hideAll') : tExam('cards.showAll')}
                    </button>
                  )}
                  </span>
                </div>
                <div className={css.libraryList}>
                  {flashcards.length === 0
                    ? <div className={css.emptyState}>{tExam('cards.libraryEmpty')}</div>
                    : filteredCards.length === 0
                      ? <div className={css.emptyState}>{tExam('cards.libraryFilteredEmpty')}</div>
                      : filteredCards.map(card => renderCardRow(card))}
                </div>
              </section>

              <section className={css.card} aria-label={tExam('cards.reviewTitle')}>
                <div className={css.cardHead}>
                  <h3 className={css.cardTitle}>{tExam('cards.reviewTitle')}</h3>
                  <span className={css.sourceBadge}>{tExam('anki.ready')}</span>
                </div>
                <div className={css.reviewBody}>
                  <div className={css.goalRow}>
                    <span>{tExam('cards.progressToday', { done: reviewedToday, goal: DAILY_FLASHCARD_GOAL })}</span>
                    <span className={css.muted}>{tExam('dailyGoal')}</span>
                  </div>
                  {renderGoalProgress()}

                  {activeDueCard === undefined ? (
                    <div className={css.reviewInnerCard}>
                      <p className={css.muted}>{flashcards.length === 0 ? tExam('cards.libraryEmpty') : tExam('cards.reviewEmptyHint')}</p>
                    </div>
                  ) : (
                    <div className={css.reviewInnerCard} data-review-key={activeDueCard.id}>
                      <div className={css.reviewBadgeRow}>
                        {(activeDueCard.deck !== undefined ? [activeDueCard.deck] : activeDueCard.tags.slice(0, 1)).map(badge => (
                          <span className={css.tag} key={`badge:${badge}`}>{badge}</span>
                        ))}
                      </div>
                      <div className={css.reviewQuestion}>
                        <CardText text={activeDueCard.front} labels={markdownLabels} className={css.reviewQuestionText} />
                      </div>
                      <div className={css.reviewAnswer} data-shown={showBack}>
                        {showBack && (
                          <>
                            <CardText text={activeDueCard.back} labels={markdownLabels} className={css.reviewAnswerText} />
                            <span className={css.reviewCount}>{tExam('card.count', { current: Math.min(cardIndex + 1, dueCards.length), total: dueCards.length })}</span>
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {activeDueCard !== undefined && (
                    <div className={css.reviewActions}>
                      {!showBack ? (
                        <button type="button" className={`${css.btn} ${css.showAnswerBtn}`} onClick={() => setShowBack(true)}>
                          <span>{tExam('show.answer')}</span>
                          <kbd className={css.keycap}>{tExam('key.space')}</kbd>
                        </button>
                      ) : (
                        <div className={css.gradeRow} role="group" aria-label={tExam('cards.reviewTitle')}>
                          {GRADES.map((grade, index) => (
                            <button
                              key={grade}
                              type="button"
                              className={css.gradeBtn}
                              data-grade={grade}
                              onClick={() => gradeCard(grade)}
                            >
                              <span>{tExam(`grade.${grade}` as ExamEngineKey)}</span>
                              <kbd className={css.keycap}>{index + 1}</kbd>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </section>
            </div>
          </div>
        )}

        {activeTab === 'exams' && (
          <>
            <section className={css.card} aria-label={tExam('exams.libraryTitle')}>
              <div className={css.cardHead}>
                <h3 className={css.cardTitle}>{tExam('exams.libraryTitle')}</h3>
                {renderLibraryTools()}
              </div>
              {renderControls('exams-library', examsFilter, setExamsFilter, examsQuery, setExamsQuery)}
              <div className={css.libraryList}>
                {examsLibraryRows.length === 0
                  ? <div className={css.emptyState}>{libraryEmptyCopy}</div>
                  : examsLibraryRows.map(row => renderExamRow(row, false))}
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
      <input
        ref={sheetInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className={css.hiddenFile}
        aria-label={tExam('sheets.addSheet')}
        onChange={event => { void handleSheetUpload(event.currentTarget.files) }}
      />
      <input
        ref={importInputRef}
        type="file"
        accept=".tsv,.txt,.csv,text/tab-separated-values,text/csv,text/plain"
        className={css.hiddenFile}
        aria-label={tExam('cards.importTsv')}
        onChange={event => { void onImportFileSelected(event.currentTarget.files?.[0], importTriggerRef.current) }}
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
            style={{
              transform: `translateX(${activeTabIndex * 100}%)`,
              ...(animateIndicator ? {} : { transition: 'none' }),
            }}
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
                onClick={() => {
                  setAnimateIndicator(true)
                  switchTab(tabValue)
                }}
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

      {renderCardEditor()}
      {renderImportPreview()}
      {renderConfirmPopover()}
    </main>
  )
}

/** Centered dialog panel with the shared `scale(0.95) -> 1` entrance animation. */
function EditorPanel({ children, title, origin, onClose, footer }: {
  readonly children: ReactNode
  readonly title: string
  readonly origin: string
  readonly onClose: () => void
  readonly footer: ReactNode
}): ReactNode {
  const entered = useEntrance()
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div
      className={css.modalPanel}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-entered={entered}
      style={{ transformOrigin: origin }}
    >
      <div className={css.modalHead}>
        <span className={css.modalTitle}>{title}</span>
        <button type="button" className={css.btnQuiet} aria-label="✕" onClick={onClose}>✕</button>
      </div>
      <div className={css.modalBody}>{children}</div>
      <div className={css.modalFooter}>{footer}</div>
    </div>
  )
}
