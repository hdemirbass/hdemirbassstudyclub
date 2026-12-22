// @vitest-environment jsdom
import type { ComponentProps } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ExamCategory, ExamPack, ExamQuestion, Flashcard, LibraryExamSummary, PdfExamProgress,
  PdfExamRecord, PdfExamResult, PracticeState, StudySheetRecord,
} from '@deepseek-ai/dsh-exam-engine/types'
import type { StudySheetTarget } from '../src/client/StudySheetReader.tsx'
import { ExamPracticeView } from '../src/client/PracticeView.tsx'
import { indexedDbPdfKey } from '../src/client/pdf-model.ts'
import type { IndexedDbPdfMeta } from '../src/client/pdf-model.ts'
import { en, type ExamEngineKey } from '../src/client/locales.ts'

const mocks = vi.hoisted(() => ({
  readBrowserFileBytes: vi.fn(),
  cachePdfRecord: vi.fn(),
  cacheSheetRecord: vi.fn(),
  deleteCachedPdfRecord: vi.fn(),
  deleteCachedSheetRecord: vi.fn(),
  deleteStoredPdf: vi.fn(),
  deleteStoredSheet: vi.fn(),
  listCachedPdfRecords: vi.fn(),
  listCachedSheetRecords: vi.fn(),
  listStoredPdfMetas: vi.fn(),
  listStoredSheetMetas: vi.fn(),
  pdfBytesToBlob: vi.fn(),
  readStoredPdfBytes: vi.fn(),
  readStoredSheetBytes: vi.fn(),
  saveStoredPdf: vi.fn(),
  saveStoredSheet: vi.fn(),
  viewerProps: [] as Array<Record<string, unknown>>,
  readerProps: [] as Array<Record<string, unknown>>,
}))

vi.mock('../src/client/PdfExamViewer.tsx', async () => {
  const { createElement } = await import('react')
  const PdfExamViewerMock = (props: Record<string, unknown>): unknown => {
    mocks.viewerProps.push(props)
    const row = props.row as LibraryExamSummary
    return createElement(
      'div',
      { 'data-testid': 'mock-pdf-viewer', 'data-row-key': row.key },
      createElement('button', { type: 'button', onClick: () => (props.onBack as () => void)() }, 'ViewerBack'),
      `MockViewer:${row.title}`,
    )
  }
  return { PdfExamViewer: PdfExamViewerMock }
})

vi.mock('../src/client/StudySheetReader.tsx', async () => {
  const { createElement } = await import('react')
  const StudySheetReaderMock = (props: Record<string, unknown>): unknown => {
    mocks.readerProps.push(props)
    const sheet = props.sheet as StudySheetTarget
    return createElement(
      'div',
      { 'data-testid': 'mock-sheet-reader', 'data-sheet-key': sheet.key },
      createElement('button', { type: 'button', onClick: () => (props.onBack as () => void)() }, 'ReaderBack'),
      createElement('button', { type: 'button', onClick: () => (props.onAddFlashcard as () => void)() }, 'ReaderAddCard'),
      createElement(
        'button',
        {
          type: 'button',
          onClick: () => (props.onRecordChange as (record: StudySheetRecord) => void)({ ...sheet, lastPage: 3, updatedAt: 999 }),
        },
        'ReaderSaveProgress',
      ),
      `MockReader:${sheet.title}`,
    )
  }
  return { StudySheetReader: StudySheetReaderMock }
})

vi.mock('../src/client/pdf-model.ts', async (orig) => ({
  ...(await orig<typeof import('../src/client/pdf-model.ts')>()),
  readBrowserFileBytes: mocks.readBrowserFileBytes,
}))

vi.mock('../src/client/pdf-store.ts', () => ({
  cachePdfRecord: mocks.cachePdfRecord,
  cacheSheetRecord: mocks.cacheSheetRecord,
  deleteCachedPdfRecord: mocks.deleteCachedPdfRecord,
  deleteCachedSheetRecord: mocks.deleteCachedSheetRecord,
  deleteStoredPdf: mocks.deleteStoredPdf,
  deleteStoredSheet: mocks.deleteStoredSheet,
  listCachedPdfRecords: mocks.listCachedPdfRecords,
  listCachedSheetRecords: mocks.listCachedSheetRecords,
  listStoredPdfMetas: mocks.listStoredPdfMetas,
  listStoredSheetMetas: mocks.listStoredSheetMetas,
  pdfBytesToBlob: mocks.pdfBytesToBlob,
  readStoredPdfBytes: mocks.readStoredPdfBytes,
  readStoredSheetBytes: mocks.readStoredSheetBytes,
  saveStoredPdf: mocks.saveStoredPdf,
  saveStoredSheet: mocks.saveStoredSheet,
}))

const t = (key: ExamEngineKey, params?: Record<string, unknown>): string =>
  en[key].replace(/\{(\w+)\}/g, (_m, name: string) => String(params?.[name] ?? ''))

const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])

type Props = ComponentProps<typeof ExamPracticeView>
type RemoteMethodKey =
  | 'get' | 'listExamLibrary' | 'listStudySheets' | 'readExamPdf' | 'uploadExamPdf' | 'savePdfExamProgress'
  | 'saveExam' | 'updateExamMetadata' | 'deleteExamFile' | 'setPdfMistakeResolved' | 'recordAnswer'
  | 'saveFlashcard' | 'updateFlashcard' | 'deleteFlashcard' | 'importFlashcards' | 'reviewFlashcard'
  | 'uploadStudySheetPdf' | 'readStudySheetPdf' | 'saveStudySheetProgress' | 'deleteStudySheet'
type RemoteMock = Record<RemoteMethodKey, ReturnType<typeof vi.fn>> & { [key: string]: ReturnType<typeof vi.fn> }

function makeRemote(): RemoteMock {
  return {
    get: vi.fn(async () => makeState()),
    listExamLibrary: vi.fn(async () => ({ exams: [], sandboxAvailable: true, folderLabel: '/study/exams' })),
    listStudySheets: vi.fn(async () => ({ sheets: [], sandboxAvailable: true, folderLabel: '/study/sheets' })),
    readExamPdf: vi.fn(async () => undefined),
    uploadExamPdf: vi.fn(async () => undefined),
    savePdfExamProgress: vi.fn(async () => undefined),
    saveExam: vi.fn(async () => makeState()),
    updateExamMetadata: vi.fn(async () => undefined),
    deleteExamFile: vi.fn(async () => undefined),
    setPdfMistakeResolved: vi.fn(async () => undefined),
    recordAnswer: vi.fn(async () => makeState()),
    saveFlashcard: vi.fn(async () => makeState()),
    updateFlashcard: vi.fn(async () => makeState()),
    deleteFlashcard: vi.fn(async () => makeState()),
    importFlashcards: vi.fn(async () => makeState()),
    reviewFlashcard: vi.fn(async () => makeState()),
    uploadStudySheetPdf: vi.fn(async () => undefined),
    readStudySheetPdf: vi.fn(async () => undefined),
    saveStudySheetProgress: vi.fn(async () => undefined),
    deleteStudySheet: vi.fn(async () => undefined),
  }
}

function makeState(overrides: Partial<PracticeState> = {}): PracticeState {
  return {
    xp: 0,
    dailyXp: 0,
    dailyStreak: 0,
    hearts: 5,
    lastActiveDate: '2026-12-20',
    flashcards: [],
    exams: [],
    pdfExams: [],
    studySheets: [],
    ...overrides,
  }
}

function makeCard(id: string, overrides: Partial<Flashcard> = {}): Flashcard {
  return {
    id,
    front: `Front ${id}`,
    back: `Back ${id}`,
    tags: ['tagA', 'tagB', 'tagC'],
    createdAt: 100,
    dueAt: Date.now() - 60_000,
    intervalDays: 1,
    repetitions: 0,
    lapses: 0,
    ...overrides,
  }
}

function makeSheet(key: string, overrides: Partial<StudySheetRecord> = {}): StudySheetRecord {
  return {
    key,
    fileName: key.replace(/^(host|sheet):/, ''),
    title: `Sheet ${key}`,
    origin: 'uploaded',
    size: 4321,
    updatedAt: 1000,
    ...overrides,
  }
}

function makeQuestion(id: string, overrides: Partial<ExamQuestion> = {}): ExamQuestion {
  return {
    id,
    section: 'Math',
    prompt: `Prompt ${id}`,
    options: [`${id}-optA`, `${id}-optB`, `${id}-optC`],
    answerIndex: 1,
    ...overrides,
  }
}

function makePack(id: string, questions: readonly ExamQuestion[], overrides: Partial<ExamPack> = {}): ExamPack {
  return {
    id,
    title: `Title ${id}`,
    language: 'en',
    mode: 'exam',
    durationSeconds: 360,
    questionTimeSeconds: 75,
    questions,
    ...overrides,
  }
}

function makeProgress(overrides: Partial<PdfExamProgress> = {}): PdfExamProgress {
  return {
    answers: { '1': 'A' },
    flags: [],
    page: 1,
    elapsedSeconds: 5,
    paused: false,
    startedAt: 100,
    updatedAt: 200,
    ...overrides,
  }
}

function makeResult(overrides: Partial<PdfExamResult> = {}): PdfExamResult {
  return {
    correct: 1,
    wrong: 2,
    blank: 1,
    net: 0.2,
    wrongItems: [1],
    blankItems: [2],
    answers: { '1': 'C' },
    answerKey: { '1': 'A', '2': 'B' },
    category: 'YKS/TYT',
    completedAt: 5000,
    ...overrides,
  }
}

function makeRecord(overrides: Partial<PdfExamRecord> = {}): PdfExamRecord {
  return {
    key: 'host:rec.pdf',
    fileName: 'rec.pdf',
    title: 'Rec PDF',
    category: 'YKS/TYT',
    origin: 'local',
    size: 200,
    status: 'not-started',
    updatedAt: 1000,
    ...overrides,
  }
}

function makeSummary(key: string, overrides: Partial<LibraryExamSummary> = {}): LibraryExamSummary {
  return {
    key,
    fileName: `${key.replace(/^host:/, '')}`,
    title: `Summary ${key}`,
    category: 'YKS/TYT',
    badge: 'local',
    storage: 'host',
    kind: 'pdf',
    size: 500,
    status: 'not-started',
    questionCount: 10,
    answeredCount: 0,
    updatedAt: 1000,
    ...overrides,
  }
}

function meta(fileName: string, category: ExamCategory = 'Other'): IndexedDbPdfMeta {
  return { fileName, title: fileName, category, size: 321, updatedAt: 123 }
}

beforeEach(() => {
  mocks.readBrowserFileBytes.mockReset().mockImplementation(async () => PDF_BYTES)
  mocks.cachePdfRecord.mockReset().mockResolvedValue(true)
  mocks.cacheSheetRecord.mockReset().mockResolvedValue(true)
  mocks.deleteCachedPdfRecord.mockReset().mockResolvedValue(true)
  mocks.deleteCachedSheetRecord.mockReset().mockResolvedValue(true)
  mocks.deleteStoredPdf.mockReset().mockResolvedValue(true)
  mocks.deleteStoredSheet.mockReset().mockResolvedValue(true)
  mocks.listCachedPdfRecords.mockReset().mockResolvedValue([])
  mocks.listCachedSheetRecords.mockReset().mockResolvedValue([])
  mocks.listStoredPdfMetas.mockReset().mockResolvedValue([])
  mocks.listStoredSheetMetas.mockReset().mockResolvedValue([])
  mocks.pdfBytesToBlob.mockReset().mockImplementation(() => new Blob([]))
  mocks.readStoredPdfBytes.mockReset().mockResolvedValue(null)
  mocks.readStoredSheetBytes.mockReset().mockResolvedValue(null)
  mocks.saveStoredPdf.mockReset().mockResolvedValue(true)
  mocks.saveStoredSheet.mockReset().mockResolvedValue(true)
  mocks.viewerProps.length = 0
  mocks.readerProps.length = 0
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:practice-tsv') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function mountView(initialProps: Record<string, unknown> = {}): {
  remote: RemoteMock
  inputActions: { setDraft: ReturnType<typeof vi.fn>; submit: ReturnType<typeof vi.fn> }
} {
  const remote = (initialProps.remote as RemoteMock | undefined) ?? makeRemote()
  const inputActions = Object.prototype.hasOwnProperty.call(initialProps, 'inputActions')
    ? (initialProps.inputActions as { setDraft: ReturnType<typeof vi.fn>; submit: ReturnType<typeof vi.fn> })
    : { setDraft: vi.fn(), submit: vi.fn() }
  const props = {
    sessionId: 'session-1',
    remote,
    inputActions,
    t,
    ...initialProps,
  } as never as Props
  render(<ExamPracticeView {...props} />)
  return { remote, inputActions }
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve()
  })
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(ms)
    for (let i = 0; i < 8; i += 1) await Promise.resolve()
  })
}

function rowWrap(key: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>('[data-exam-key]')].find(el => el.getAttribute('data-exam-key') === key)
  if (found === undefined) throw new Error(`Row wrapper not found for key ${key}`)
  return found
}

function sheetWrap(key: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>('[data-sheet-key]')].find(el => el.getAttribute('data-sheet-key') === key)
  if (found === undefined) throw new Error(`Sheet wrapper not found for key ${key}`)
  return found
}

function goTab(label: string): void {
  fireEvent.click(screen.getByRole('tab', { name: label }))
}

function noticeText(): string | undefined {
  return screen.queryByRole('status')?.textContent
}

/** Props from the most recently rendered mocked PdfExamViewer. */
function lastViewerProps(): Record<string, unknown> {
  const last = mocks.viewerProps[mocks.viewerProps.length - 1]
  if (last === undefined) throw new Error('Mock PdfExamViewer was never rendered')
  return last
}

/** Props from the most recently rendered mocked StudySheetReader. */
function lastReaderProps(): Record<string, unknown> {
  const last = mocks.readerProps[mocks.readerProps.length - 1]
  if (last === undefined) throw new Error('Mock StudySheetReader was never rendered')
  return last
}

/** Dispatch a real change event on an input after defining its `.files` value. */
function fireFiles(input: HTMLElement | null, files: unknown): void {
  if (input === null) throw new Error('File input not found')
  Object.defineProperty(input, 'files', { configurable: true, value: files })
  fireEvent.change(input)
}

function fileInputByLabel(label: string): HTMLInputElement {
  const input = screen.getByRole('main').querySelector<HTMLInputElement>(`input[type="file"][aria-label="${label}"]`)
  if (input === null) throw new Error(`Hidden file input missing: ${label}`)
  return input
}

/** Hidden inputs render in DOM order: pdf, sheet, tsv import, json import. */
function fileInputByIndex(index: number): HTMLInputElement {
  const inputs = screen.getByRole('main').querySelectorAll<HTMLInputElement>('input[type="file"]')
  const input = inputs[index]
  if (input === undefined) throw new Error(`Hidden file input missing at index ${index}`)
  return input
}

function textFile(name: string, contents: string, type = 'text/tab-separated-values'): File {
  const file = new File([contents], name, { type })
  if (typeof file.text !== 'function') {
    Object.defineProperty(file, 'text', { configurable: true, value: async () => contents })
  }
  return file
}

function reviewCard(id: string): HTMLElement | null {
  return document.querySelector(`[data-review-key="${id}"]`)
}

function cardSearch(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('#cards-search')
  if (input === null) throw new Error('cards search input missing')
  return input
}

const TAB_DOM_IDS: Record<string, string> = {
  [en['tab.overview']]: 'overview',
  [en['tab.sheets']]: 'sheets',
  [en['tab.flashcards']]: 'flashcards',
  [en['tab.exams']]: 'exams',
  [en['tab.mistakes']]: 'mistakes',
}

describe('ExamPracticeView: mount loading, five tabs, no gamification, no sample packs', () => {
  it('shows calm defaults while remote.get is pending and handles envelope, refused, null and rejected get responses', async () => {
    let resolveGet!: (v: unknown) => void
    const remote = makeRemote()
    remote.get.mockImplementationOnce(() => new Promise(resolve => { resolveGet = resolve }))
    mountView({ remote })
    expect(screen.getByRole('main').getAttribute('aria-label')).toBe(en.title)
    expect(screen.getByText(t('dueToday', { count: 0 }))).toBeTruthy()
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('study-practice-tab-overview')

    await act(async () => { resolveGet({ ok: true, value: makeState({ flashcards: [makeCard('a'), makeCard('b')] }) }); await Promise.resolve() })
    await flush()
    expect(screen.getByText(t('dueToday', { count: 2 }))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en['start.flashcards'] }))
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('study-practice-tab-flashcards')
    expect(screen.getByRole('button', { name: t('cards.reviewDue', { count: 2 }) })).toBeTruthy()

    cleanup()
    // get returns non-unwrap (`ok: false`) -> EMPTY_STATE.
    const r2 = makeRemote()
    r2.get.mockResolvedValueOnce({ ok: false })
    mountView({ remote: r2 })
    await flush()
    expect(screen.getByText(t('dueToday', { count: 0 }))).toBeTruthy()

    cleanup()
    // get returns null -> unwrapRemote `response === null` branch.
    const rNull = makeRemote()
    rNull.get.mockResolvedValueOnce(null)
    mountView({ remote: rNull })
    await flush()
    expect(screen.getByText(t('dueToday', { count: 0 }))).toBeTruthy()

    cleanup()
    // get rejects -> EMPTY_STATE plus the error notice.
    const rFail = makeRemote()
    rFail.get.mockRejectedValueOnce(new Error('network down'))
    mountView({ remote: rFail })
    await flush()
    expect(noticeText()).toBe(en['error.load'])
  })

  it('switches all five tabs by click and via ArrowLeft/ArrowRight wrap, Home and End', async () => {
    mountView()
    await flush()
    const labels = [en['tab.overview'], en['tab.sheets'], en['tab.flashcards'], en['tab.exams'], en['tab.mistakes']]
    expect(screen.getAllByRole('tab')).toHaveLength(5)
    for (const label of labels) {
      goTab(label)
      expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(`study-practice-tab-${TAB_DOM_IDS[label]}`)
    }
    const tablist = screen.getByRole('tablist', { name: en.title })
    expect(screen.getByRole('tab', { name: en['tab.mistakes'] }).getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(tablist, { key: 'ArrowRight' })
    expect(screen.getByRole('tab', { name: en['tab.overview'] }).getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(tablist, { key: 'ArrowLeft' })
    expect(screen.getByRole('tab', { name: en['tab.mistakes'] }).getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(tablist, { key: 'Home' })
    expect(screen.getByRole('tab', { name: en['tab.overview'] }).getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(tablist, { key: 'End' })
    expect(screen.getByRole('tab', { name: en['tab.mistakes'] }).getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(tablist, { key: 'PageDown' })
    expect(screen.getByRole('tab', { name: en['tab.mistakes'] }).getAttribute('aria-selected')).toBe('true')
  })

  it('renders no gamification strip, no built-in sample packs, and calm empty states by default', async () => {
    mountView()
    await flush()
    goTab(en['tab.exams'])
    // Calm empty library instead of the YKS/TYT/IELTS sample packs.
    expect(screen.getByText(en['pdf.libraryEmpty'])).toBeTruthy()
    expect(screen.queryByText('YKS / TYT Mini Deneme')).toBeNull()
    expect(screen.queryByText('IELTS English Mini Practice')).toBeNull()
    expect(screen.queryByText(/Mini Deneme/u)).toBeNull()
    goTab(en['tab.sheets'])
    expect(screen.getByText(en['sheets.empty'])).toBeTruthy()
    goTab(en['tab.overview'])
    // Gamification strip removed: no XP / streak / hearts stat boxes.
    expect(screen.queryByText(/^XP$/u)).toBeNull()
    expect(screen.queryByText(/streak/iu)).toBeNull()
    expect(screen.queryByText(/^Hearts$/u)).toBeNull()
    // The due count lives on in the Flashcards overview card.
    expect(screen.getByText(t('dueToday', { count: 0 }))).toBeTruthy()
    expect(screen.getByText(en['dailyGoal'])).toBeTruthy()
  })
})

describe('ExamPracticeView: Overview resume entries, trend and mistake card', () => {
  it('shows the last-read sheet quick resume entry and opens the reader from it', async () => {
    const remote = makeRemote()
    remote.get.mockResolvedValueOnce(makeState({ studySheets: [makeSheet('host:notes.pdf', { fileName: 'notes.pdf', title: 'Reading Notes', lastPage: 4 })] }))
    remote.listStudySheets.mockResolvedValue({ sheets: [makeSheet('host:notes.pdf', { fileName: 'notes.pdf', title: 'Reading Notes', lastPage: 4 })], sandboxAvailable: true, folderLabel: '/study/sheets' })
    mountView({ remote })
    await flush()
    expect(screen.getByText(t('sheets.quickResumeTitle', { title: 'Reading Notes', page: 4 }))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en['sheets.quickResume'] }))
    expect(screen.getByTestId('mock-sheet-reader')).toBeTruthy()
    const sheet = lastReaderProps().sheet as StudySheetTarget
    expect(sheet.fileName).toBe('notes.pdf')
    expect(sheet.key).toBe('host:notes.pdf')
    expect(lastReaderProps().lastPage).toBe(4)
    fireEvent.click(screen.getByText('ReaderBack'))
    await flush()
    expect(screen.queryByTestId('mock-sheet-reader')).toBeNull()
  })

  it('renders the trend chart, weak topics and mistake count on the Overview', async () => {
    const records: PdfExamRecord[] = [
      makeRecord({ key: 'host:a.pdf', status: 'completed', lastResult: makeResult({ net: 1.5, completedAt: 100 }) }),
      makeRecord({ key: 'host:b.pdf', title: 'B PDF', category: 'IELTS', status: 'completed', lastResult: makeResult({ net: 4.5, wrongItems: [1, 2], blankItems: [], category: 'IELTS', completedAt: 200 }) }),
    ]
    const remote = makeRemote()
    remote.get.mockResolvedValueOnce(makeState({ pdfExams: records }))
    mountView({ remote })
    await flush()
    expect(screen.getByRole('img', { name: en['pdf.trendLabel'] })).toBeTruthy()
    expect(screen.getByText(en['notebook.unresolved'].replace('{count}', '4'))).toBeTruthy()
    // weakTopics rows show localized category labels with their mistake counts.
    expect(screen.getByText(en['pdf.catIelts'])).toBeTruthy()
    expect(screen.getByText(en['pdf.catTyt'])).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en['notebook.review'] }))
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('study-practice-tab-mistakes')
    expect(document.querySelectorAll('[data-mistake-id]').length).toBeGreaterThan(0)
  })
})

describe('ExamPracticeView: Study Sheets upload, list, resume and delete', () => {
  it('uploads via Add PDF to the Host, stores session bytes, and lists the refreshed row', async () => {
    const sheet = makeSheet('host:notes.pdf', { fileName: 'notes.pdf', title: 'notes.pdf' })
    const remote = makeRemote()
    remote.listStudySheets
      .mockResolvedValueOnce({ sheets: [], sandboxAvailable: true, folderLabel: '/study/sheets' })
      .mockResolvedValue({ sheets: [sheet], sandboxAvailable: true, folderLabel: '/study/sheets' })
    remote.uploadStudySheetPdf.mockResolvedValueOnce({ ok: true, value: { sheet, state: makeState() } })
    mountView({ remote })
    await flush()
    goTab(en['tab.sheets'])
    fireFiles(fileInputByIndex(1), [new File([PDF_BYTES], 'notes.pdf', { type: 'application/pdf' })])
    await flush()
    expect(remote.uploadStudySheetPdf).toHaveBeenCalledTimes(1)
    expect(remote.uploadStudySheetPdf.mock.calls[0]?.[0]).toMatchObject({ sessionId: 'session-1', fileName: 'notes.pdf' })
    expect(noticeText()).toBe(en['sheets.uploadedNotice'])
    expect(screen.getByText('notes.pdf')).toBeTruthy()

    // Open the reader: sheet identity flows through and session-memory bytes are served first.
    fireEvent.click(within(sheetWrap('host:notes.pdf')).getByRole('button', { name: en['sheets.readAction'] }))
    expect(lastReaderProps().sessionId).toBe('session-1')
    expect((lastReaderProps().sheet as StudySheetTarget).storage).toBe('host')
    const bytes = await (lastReaderProps().readSheetBytes as (fileName: string) => Promise<Uint8Array | null>)('notes.pdf')
    expect(Array.from(bytes ?? [])).toEqual(Array.from(PDF_BYTES))
    expect(remote.readStudySheetPdf).not.toHaveBeenCalled()
  })

  it('rejects invalid sheet files with the upload error notice', async () => {
    mountView()
    await flush()
    goTab(en['tab.sheets'])
    fireFiles(fileInputByIndex(1), [new File([Uint8Array.from([1, 2, 3])], 'notes.txt', { type: 'text/plain' })])
    await flush()
    expect(noticeText()).toBe(en['sheets.uploadError'])
    expect(mocks.saveStoredSheet).not.toHaveBeenCalled()
  })

  it('falls back to IndexedDB when the Host upload fails and records the cached resume entry', async () => {
    const remote = makeRemote()
    remote.uploadStudySheetPdf.mockRejectedValueOnce(new Error('sandbox offline'))
    mountView({ remote })
    await flush()
    goTab(en['tab.sheets'])
    fireFiles(fileInputByIndex(1), [new File([PDF_BYTES], 'local-notes.pdf', { type: 'application/pdf' })])
    await flush()
    expect(mocks.saveStoredSheet).toHaveBeenCalledTimes(1)
    expect(mocks.saveStoredSheet.mock.calls[0]?.[0]).toMatchObject({ fileName: 'local-notes.pdf', size: PDF_BYTES.byteLength })
    expect(mocks.cacheSheetRecord).toHaveBeenCalledTimes(1)
    expect(remote.saveStudySheetProgress).toHaveBeenCalledTimes(1)
    expect(noticeText()).toBe(en['sheets.uploadedNotice'])
    expect(screen.getByText('local-notes.pdf')).toBeTruthy()
    expect(screen.getByText(en['pdf.sourceLocal'])).toBeTruthy() // indexeddb origin badge

    // Reader keeps working offline: bytes come from the session cache first.
    fireEvent.click(within(sheetWrap('sheet:local-notes.pdf')).getByRole('button', { name: en['sheets.readAction'] }))
    const bytes = await (lastReaderProps().readSheetBytes as (fileName: string) => Promise<Uint8Array | null>)('local-notes.pdf')
    expect(Array.from(bytes ?? [])).toEqual(Array.from(PDF_BYTES))
    expect(remote.readStudySheetPdf).not.toHaveBeenCalled()
  })

  it('persists the resume page from the reader and shows the Page badge plus Resume action afterwards', async () => {
    const sheet = makeSheet('host:notes.pdf', { fileName: 'notes.pdf', title: 'notes.pdf' })
    const remote = makeRemote()
    remote.listStudySheets.mockResolvedValue({ sheets: [sheet], sandboxAvailable: true, folderLabel: '/study/sheets' })
    mountView({ remote })
    await flush()
    goTab(en['tab.sheets'])
    fireEvent.click(within(sheetWrap('host:notes.pdf')).getByRole('button', { name: en['sheets.readAction'] }))
    // The reader reports a new reading position; the view caches it and mirrors it into state.
    fireEvent.click(screen.getByText('ReaderSaveProgress'))
    await flush()
    expect(remote.saveStudySheetProgress).not.toHaveBeenCalled() // the reader persists itself; the view only caches
    expect(mocks.cacheSheetRecord).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('ReaderBack'))
    await flush()
    expect(within(sheetWrap('host:notes.pdf')).getByText(t('sheets.resumeBadge', { page: 3 }))).toBeTruthy()
    expect(within(sheetWrap('host:notes.pdf')).getByRole('button', { name: en['sheets.resumeAction'] })).toBeTruthy()
    goTab(en['tab.overview'])
    expect(screen.getByText(t('sheets.quickResumeTitle', { title: 'notes.pdf', page: 3 }))).toBeTruthy()
  })

  it('shows the folder fallback note when the sandbox scan is unavailable, and filters rows by search', async () => {
    const remote = makeRemote()
    remote.listStudySheets.mockResolvedValue({ sheets: [makeSheet('host:a.pdf', { fileName: 'a.pdf', title: 'Algebra notes' })], sandboxAvailable: false, folderLabel: '' })
    mountView({ remote })
    await flush()
    goTab(en['tab.sheets'])
    expect(screen.getByText(en['sheets.folderFallbackNote'])).toBeTruthy()
    fireEvent.change(screen.getByLabelText(en['sheets.searchLabel']), { target: { value: 'geometry' } })
    expect(screen.getByText(en['sheets.emptyFiltered'])).toBeTruthy()
    fireEvent.change(screen.getByLabelText(en['sheets.searchLabel']), { target: { value: 'algebra' } })
    expect(screen.getByText('Algebra notes')).toBeTruthy()
  })

  it('deletes Host sheets through the Host endpoint and IndexedDB sheets through local stores', async () => {
    const remote = makeRemote()
    remote.listStudySheets.mockResolvedValue({
      sheets: [makeSheet('host:a.pdf', { fileName: 'a.pdf', title: 'Host Sheet' })],
      sandboxAvailable: true,
      folderLabel: '/study/sheets',
    })
    mocks.listStoredSheetMetas.mockResolvedValue([{ fileName: 'b.pdf', title: 'IDB Sheet', size: 10, updatedAt: 5 }])
    mountView({ remote })
    await flush()
    goTab(en['tab.sheets'])

    // Host sheet deletion confirms through the anchored popover.
    fireEvent.click(within(sheetWrap('host:a.pdf')).getByRole('button', { name: t('sheets.deleteConfirmTitle', { title: 'Host Sheet' }) }))
    const dialog = screen.getByRole('dialog', { name: t('sheets.deleteConfirmTitle', { title: 'Host Sheet' }) })
    expect(dialog).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: en['sheets.confirmDelete'] }))
    await flush()
    expect(remote.deleteStudySheet).toHaveBeenCalledWith({ sessionId: 'session-1', key: 'host:a.pdf', fileName: 'a.pdf' })
    expect(mocks.deleteStoredSheet).toHaveBeenCalledWith('a.pdf')
    expect(noticeText()).toBe(en['sheets.deletedNotice'])

    // IndexedDB-only sheet deletion never hits the Host.
    fireEvent.click(within(sheetWrap('sheet:b.pdf')).getByRole('button', { name: t('sheets.deleteConfirmTitle', { title: 'IDB Sheet' }) }))
    fireEvent.click(within(screen.getByRole('dialog', { name: t('sheets.deleteConfirmTitle', { title: 'IDB Sheet' }) })).getByRole('button', { name: en['sheets.confirmDelete'] }))
    await flush()
    expect(remote.deleteStudySheet).toHaveBeenCalledTimes(1)
    expect(mocks.deleteStoredSheet).toHaveBeenCalledWith('b.pdf')
    expect(mocks.deleteCachedSheetRecord).toHaveBeenCalledWith('sheet:b.pdf')
    expect(document.querySelector('[data-sheet-key="sheet:b.pdf"]')).toBeNull()
  })
})

describe('ExamPracticeView: Flashcards library, editor, review and AnkiDroid TSV', () => {
  it('renders the Card library rows with due badges, tag chips, search and chips filtering', async () => {
    const remote = makeRemote()
    const inTwoDays = Date.now() + 2 * 24 * 60 * 60 * 1000
    remote.get.mockResolvedValueOnce(makeState({
      flashcards: [
        makeCard('a', { deck: 'Science' }),
        makeCard('b', { dueAt: inTwoDays, tags: ['math'] }),
        makeCard('c', { front: 'Calculus rule', back: 'chain rule', tags: ['math'] }),
      ],
    }))
    mountView({ remote })
    await flush()
    goTab(en['tab.flashcards'])
    const library = screen.getByRole('region', { name: en['cards.libraryTitle'] })
    const rowA = document.querySelector<HTMLElement>('[data-card-id="a"]')
    if (rowA === null) throw new Error('card row a missing')
    expect(within(rowA).getByText('Front a')).toBeTruthy()
    expect(within(rowA).getByText('Science')).toBeTruthy() // deck chip on the row
    expect(screen.getAllByText(en['cards.dueNow']).length).toBe(2)
    expect(screen.getByText(t('cards.inDays', { days: 2 }))).toBeTruthy()
    expect(screen.getByText(t('cards.total', { count: 3 }))).toBeTruthy()

    // Search filters front/back/tags.
    fireEvent.change(cardSearch(), { target: { value: 'calculus' } })
    expect(within(library).getByText('Calculus rule')).toBeTruthy()
    expect(within(library).queryByText('Front a')).toBeNull()
    fireEvent.change(cardSearch(), { target: { value: 'zzz-no-match' } })
    expect(within(library).getByText(en['cards.libraryFilteredEmpty'])).toBeTruthy()
    fireEvent.change(cardSearch(), { target: { value: '' } })

    // Tag chip filter: All + discovered tags, click toggles selection.
    const allChip = screen.getByRole('button', { name: en['cards.filterAll'] })
    expect(allChip.getAttribute('data-active')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'math' }))
    expect(within(library).queryByText('Front a')).toBeNull()
    expect(within(library).getByText('Calculus rule')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'math' }))
    expect(within(library).getByText('Front a')).toBeTruthy()
  })

  it('hides library answers behind the spoiler guard until revealed per card or all at once', async () => {
    const remote = makeRemote()
    remote.get.mockResolvedValueOnce(makeState({
      flashcards: [
        makeCard('a', { front: 'Front a', back: 'Secret a' }),
        makeCard('b', { front: 'Front b', back: 'Secret b' }),
      ],
    }))
    mountView({ remote })
    await flush()
    goTab(en['tab.flashcards'])

    const row = (id: string): HTMLElement => {
      const found = document.querySelector<HTMLElement>(`[data-card-id="${id}"]`)
      if (found === null) throw new Error(`card row ${id} missing`)
      return found
    }
    // Answers are hidden by default: placeholder copy, no answer text in the row.
    expect(within(row('a')).queryByText('Secret a')).toBeNull()
    expect(within(row('b')).queryByText('Secret b')).toBeNull()
    expect(within(row('a')).getByText(en['cards.backHidden'])).toBeTruthy()
    expect(row('a').getAttribute('data-back-revealed')).toBe('false')
    expect(screen.getByText(t('cards.total', { count: 2 }))).toBeTruthy()

    // The eye toggle reveals only its own card, then hides it again.
    fireEvent.click(within(row('a')).getByRole('button', { name: en['show.answer'] }))
    expect(within(row('a')).getByText('Secret a')).toBeTruthy()
    expect(row('a').getAttribute('data-back-revealed')).toBe('true')
    expect(within(row('b')).queryByText('Secret b')).toBeNull()
    fireEvent.click(within(row('a')).getByRole('button', { name: en['hide.answer'] }))
    expect(within(row('a')).queryByText('Secret a')).toBeNull()

    // Show all reveals every visible card; the header toggle flips to Hide all.
    fireEvent.click(screen.getByRole('button', { name: en['cards.showAll'] }))
    expect(within(row('a')).getByText('Secret a')).toBeTruthy()
    expect(within(row('b')).getByText('Secret b')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en['cards.hideAll'] }))
    expect(within(row('a')).queryByText('Secret a')).toBeNull()
    expect(within(row('b')).queryByText('Secret b')).toBeNull()
    expect(screen.getByRole('button', { name: en['cards.showAll'] })).toBeTruthy()
  })

  it('uses the singular card count for a one-card library', async () => {
    const remote = makeRemote()
    remote.get.mockResolvedValueOnce(makeState({ flashcards: [makeCard('only')] }))
    mountView({ remote })
    await flush()
    goTab(en['tab.flashcards'])
    expect(screen.getByText(en['cards.totalOne'])).toBeTruthy()
    expect(screen.queryByText(t('cards.total', { count: 1 }))).toBeNull()
  })

  it('creates a card through the + New card modal, trimming fields and honoring the 12-tag cap', async () => {
    const remote = makeRemote()
    mountView({ remote })
    await flush()
    goTab(en['tab.flashcards'])
    fireEvent.click(screen.getByRole('button', { name: en['cards.newCard'] }))
    const dialog = screen.getByRole('dialog', { name: en['cards.newCardTitle'] })
    expect(dialog).toBeTruthy()
    fireEvent.change(within(dialog).getByLabelText(en['front']), { target: { value: '  What is 2+2?  ' } })
    fireEvent.change(within(dialog).getByLabelText(en['back']), { target: { value: 'Four' } })
    fireEvent.change(within(dialog).getByLabelText(en['tags']), { target: { value: 'math,  algebra , math, , count' } })
    fireEvent.change(within(dialog).getByLabelText(en['cards.deck']), { target: { value: ' School ' } })

    // Empty front is rejected without calling the Host.
    fireEvent.change(within(dialog).getByLabelText(en['front']), { target: { value: '   ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: en['save.card'] }))
    expect(remote.saveFlashcard).not.toHaveBeenCalled()
    fireEvent.change(within(dialog).getByLabelText(en['front']), { target: { value: 'What is 2+2?' } })
    fireEvent.click(within(dialog).getByRole('button', { name: en['save.card'] }))
    await flush()
    expect(remote.saveFlashcard).toHaveBeenCalledWith({
      sessionId: 'session-1',
      front: 'What is 2+2?',
      back: 'Four',
      tags: ['math', 'algebra', 'count'],
      deck: 'School',
    })
    expect(screen.queryByRole('dialog', { name: en['cards.newCardTitle'] })).toBeNull()

    // Backdrop and Escape both close without saving.
    fireEvent.click(screen.getByRole('button', { name: en['cards.newCard'] }))
    fireEvent.mouseDown(screen.getByRole('dialog', { name: en['cards.newCardTitle'] }).parentElement as HTMLElement, { button: 0 })
    expect(screen.queryByRole('dialog', { name: en['cards.newCardTitle'] })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: en['cards.newCard'] }))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: en['cards.newCardTitle'] })).toBeNull()
  })

  it('edits an existing card via updateFlashcard and deletes via the confirmation popover', async () => {
    const remote = makeRemote()
    const kept = makeCard('a', { front: 'Old front', deck: 'School' })
    remote.get.mockResolvedValueOnce(makeState({ flashcards: [kept] }))
    remote.updateFlashcard.mockResolvedValue({ ok: true, value: makeState({ flashcards: [kept] }) })
    remote.deleteFlashcard.mockResolvedValue({ ok: true, value: makeState({ flashcards: [kept] }) })
    mountView({ remote })
    await flush()
    goTab(en['tab.flashcards'])

    const row = () => {
      const found = document.querySelector<HTMLElement>('[data-card-id="a"]')
      if (found === null) throw new Error('card row a missing')
      return found
    }
    fireEvent.click(within(row()).getByRole('button', { name: en['cards.editCard'] }))
    const dialog = screen.getByRole('dialog', { name: en['cards.editTitle'] })
    expect((within(dialog).getByLabelText(en['front']) as HTMLInputElement).value).toBe('Old front')
    expect((within(dialog).getByLabelText(en['cards.deck']) as HTMLInputElement).value).toBe('School')
    fireEvent.change(within(dialog).getByLabelText(en['front']), { target: { value: 'New front' } })
    fireEvent.click(within(dialog).getByRole('button', { name: en['save.card'] }))
    await flush()
    expect(remote.updateFlashcard).toHaveBeenCalledWith({
      sessionId: 'session-1', cardId: 'a', front: 'New front', back: 'Back a', tags: ['tagA', 'tagB', 'tagC'], deck: 'School',
    })

    fireEvent.click(within(row()).getByRole('button', { name: en['cards.deleteCard'] }))
    const confirm = screen.getByRole('dialog', { name: en['cards.deleteConfirmTitle'] })
    expect(within(confirm).getByText(en['cards.deleteConfirmBody'])).toBeTruthy()
    // Cancel keeps the card.
    fireEvent.click(within(confirm).getByRole('button', { name: en['pdf.cancel'] }))
    expect(screen.queryByRole('dialog', { name: en['cards.deleteConfirmTitle'] })).toBeNull()
    expect(remote.deleteFlashcard).not.toHaveBeenCalled()
    // Confirm deletes it (the mocked state keeps the row so error paths stay reachable).
    fireEvent.click(within(row()).getByRole('button', { name: en['cards.deleteCard'] }))
    fireEvent.click(within(screen.getByRole('dialog', { name: en['cards.deleteConfirmTitle'] })).getByRole('button', { name: en['cards.confirmDelete'] }))
    await flush()
    expect(remote.deleteFlashcard).toHaveBeenCalledWith({ sessionId: 'session-1', cardId: 'a' })

    // Host failure surfaces the save error notice.
    remote.deleteFlashcard.mockRejectedValueOnce(new Error('offline'))
    fireEvent.click(within(row()).getByRole('button', { name: en['cards.deleteCard'] }))
    fireEvent.click(within(screen.getByRole('dialog', { name: en['cards.deleteConfirmTitle'] })).getByRole('button', { name: en['cards.confirmDelete'] }))
    await flush()
    expect(noticeText()).toBe(en['error.save'])
  })

  it('runs the quick review: Space reveals the answer, 1–4 grade it, and progress advances', async () => {
    const remote = makeRemote()
    remote.get.mockResolvedValueOnce(makeState({ flashcards: [makeCard('a'), makeCard('b')] }))
    remote.reviewFlashcard.mockResolvedValue({ ok: true, value: makeState({ flashcards: [makeCard('a'), makeCard('b')] }) })
    mountView({ remote })
    await flush()
    goTab(en['tab.flashcards'])
    expect(reviewCard('a') !== null).toBe(true)
    expect(screen.getByRole('button', { name: new RegExp(en['show.answer']) })).toBeTruthy()

    // Space reveals the back and the Anki keycaps.
    fireEvent.keyDown(window, { key: ' ' })
    expect(within(reviewCard('a') as HTMLElement).getByText('Back a')).toBeTruthy()
    expect(screen.getByText(t('card.count', { current: 1, total: 2 }))).toBeTruthy()
    const gradeGroup = screen.getByRole('group', { name: en['cards.reviewTitle'] })
    for (const [index, grade] of [en['grade.again'], en['grade.hard'], en['grade.good'], en['grade.easy']].entries()) {
      expect(within(gradeGroup).getByText(grade)).toBeTruthy()
      expect(within(gradeGroup).getByText(String(index + 1))).toBeTruthy()
    }
    fireEvent.click(within(gradeGroup).getByRole('button', { name: new RegExp(en['grade.good']) }))
    await flush()
    expect(remote.reviewFlashcard).toHaveBeenCalledWith({ sessionId: 'session-1', cardId: 'a', grade: 'good' })
    expect(screen.getByText(t('cards.progressToday', { done: 1, goal: 30 }))).toBeTruthy()
    // Review advanced to the second due card.
    expect(reviewCard('b') !== null).toBe(true)
    expect(reviewCard('a')).toBeNull()

    // Keyboard: Space again, then digit 2 grades 'hard'.
    fireEvent.keyDown(window, { key: ' ' })
    expect(within(reviewCard('b') as HTMLElement).getByText('Back b')).toBeTruthy()
    fireEvent.keyDown(window, { key: '2' })
    await flush()
    expect(remote.reviewFlashcard).toHaveBeenLastCalledWith({ sessionId: 'session-1', cardId: 'b', grade: 'hard' })
    expect(screen.getByText(t('cards.progressToday', { done: 2, goal: 30 }))).toBeTruthy()
  })

  it('ignores review shortcuts while typing and while a dialog is open', async () => {
    const remote = makeRemote()
    remote.get.mockResolvedValueOnce(makeState({ flashcards: [makeCard('a')] }))
    mountView({ remote })
    await flush()
    goTab(en['tab.flashcards'])
    const answerShown = (): boolean => {
      const card = reviewCard('a')
      return card !== null && card.textContent?.includes('Back a') === true
    }
    // Typing in the search input never triggers Space reveal.
    const search = cardSearch()
    fireEvent.keyDown(search, { key: ' ' })
    expect(answerShown()).toBe(false)

    // Open the editor: Space stays inert while the dialog is up.
    fireEvent.click(screen.getByRole('button', { name: en['cards.newCard'] }))
    expect(screen.getByRole('dialog', { name: en['cards.newCardTitle'] })).toBeTruthy()
    fireEvent.keyDown(window, { key: ' ' })
    expect(answerShown()).toBe(false)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: en['cards.newCardTitle'] })).toBeNull()

    // After closing, Space reveals again.
    fireEvent.keyDown(window, { key: ' ' })
    expect(answerShown()).toBe(true)
    expect(within(reviewCard('a') as HTMLElement).getByText('Back a')).toBeTruthy()
  })

  it('exports AnkiDroid TSV via a download anchor and shows the empty notice with no cards', async () => {
    const remote = makeRemote()
    remote.get.mockResolvedValueOnce(makeState({ flashcards: [makeCard('a', { deck: 'School' })] }))
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    mountView({ remote })
    await flush()
    goTab(en['tab.flashcards'])
    fireEvent.click(screen.getByRole('button', { name: en['cards.exportTsv'] }))
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    expect(clickSpy).toHaveBeenCalledTimes(1)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:practice-tsv')

    cleanup()
    const empty = makeRemote()
    mountView({ remote: empty })
    await flush()
    goTab(en['tab.flashcards'])
    fireEvent.click(screen.getByRole('button', { name: en['cards.exportTsv'] }))
    expect(noticeText()).toBe(en['tsv.empty'])
  })

  it('imports Anki TSV through the hidden input with a preview popover, duplicate skipping and default deck/tags', async () => {
    const remote = makeRemote()
    remote.get.mockResolvedValueOnce(makeState({ flashcards: [makeCard('a', { front: 'Existing', back: 'Card' })] }))
    mountView({ remote })
    await flush()
    goTab(en['tab.flashcards'])
    const tsvContents = 'Existing\tCard\tmath\nFresh\tCard\t\nDecked\tCard\tdeck: School'
    fireFiles(fileInputByLabel(en['cards.importTsv']), [textFile('deck.tsv', tsvContents)])
    const preview = await screen.findByRole('dialog', { name: en['cards.importPreviewTitle'] })
    expect(within(preview).getByText(/3 cards detected/u)).toBeTruthy()
    expect(within(preview).getByText(/1 duplicates skipped/u)).toBeTruthy()

    // Applying a default deck fills cards without their own deck column.
    fireEvent.change(within(preview).getByLabelText(en['cards.importDefaultDeck']), { target: { value: 'Imported' } })
    fireEvent.change(within(preview).getByLabelText(en['cards.importDefaultTags']), { target: { value: 'batch' } })
    fireEvent.click(within(preview).getByRole('button', { name: t('cards.importConfirm', { count: 3 }) }))
    await flush()
    expect(remote.importFlashcards).toHaveBeenCalledWith({
      sessionId: 'session-1',
      cards: [
        { front: 'Fresh', back: 'Card', tags: ['batch'], deck: 'Imported' },
        { front: 'Decked', back: 'Card', tags: ['deck:', 'School'], deck: 'Imported' },
      ],
    })
    expect(noticeText()).toBe(t('cards.importedNotice', { count: 2 }))
    expect(screen.queryByRole('dialog', { name: en['cards.importPreviewTitle'] })).toBeNull()
  })

  it('imports without duplicate skipping when the toggle is off, and reports empty or malformed files', async () => {
    const remote = makeRemote()
    remote.get.mockResolvedValueOnce(makeState({ flashcards: [makeCard('a', { front: 'Existing', back: 'Card' })] }))
    mountView({ remote })
    await flush()
    goTab(en['tab.flashcards'])
    fireFiles(fileInputByLabel(en['cards.importTsv']), [textFile('deck.tsv', 'Existing\tCard\nFresh\tCard')])
    const preview = await screen.findByRole('dialog', { name: en['cards.importPreviewTitle'] })
    fireEvent.click(within(preview).getByLabelText(en['cards.importSkipDuplicates']))
    fireEvent.click(within(preview).getByRole('button', { name: t('cards.importConfirm', { count: 2 }) }))
    await flush()
    expect(remote.importFlashcards).toHaveBeenCalledWith({
      sessionId: 'session-1',
      cards: [
        { front: 'Existing', back: 'Card', tags: [] },
        { front: 'Fresh', back: 'Card', tags: [] },
      ],
    })

    // All-duplicate import with skipping on reports the nothing-to-import notice.
    cleanup()
    const r2 = makeRemote()
    r2.get.mockResolvedValueOnce(makeState({ flashcards: [makeCard('a', { front: 'Existing', back: 'Card' })] }))
    mountView({ remote: r2 })
    await flush()
    goTab(en['tab.flashcards'])
    fireFiles(fileInputByLabel(en['cards.importTsv']), [textFile('deck.tsv', 'Existing\tCard')])
    const preview2 = await screen.findByRole('dialog', { name: en['cards.importPreviewTitle'] })
    fireEvent.click(within(preview2).getByRole('button', { name: en['cards.importConfirmOne'] }))
    await flush()
    expect(r2.importFlashcards).not.toHaveBeenCalled()
    expect(noticeText()).toBe(en['cards.importNothingNotice'])

    // Empty file and unparseable content surface typed errors.
    fireFiles(fileInputByLabel(en['cards.importTsv']), [textFile('empty.tsv', '   ')])
    await flush()
    expect(noticeText()).toBe(en['cards.importEmptyFile'])
    fireFiles(fileInputByLabel(en['cards.importTsv']), [textFile('headers.tsv', '#separator:tab\n#html:true\n')])
    await flush()
    expect(noticeText()).toBe(en['cards.importError'])
  })
})

describe('ExamPracticeView: PDF exam library, upload, metadata and deletion (preserved)', () => {
  it('renders library rows from Host summaries and IndexedDB metas with status detail and filters', async () => {
    const remote = makeRemote()
    remote.listExamLibrary.mockResolvedValueOnce({
      exams: [
        makeSummary('host:a.pdf', { title: 'Alpha', status: 'not-started' }),
        makeSummary('host:b.pdf', { title: 'Beta', status: 'in-progress', progress: makeProgress(), questionCount: 4, answeredCount: 1 }),
        makeSummary('host:c.pdf', { title: 'Gamma', status: 'completed', lastResult: makeResult() }),
      ],
      sandboxAvailable: true,
      folderLabel: '/study/exams',
    })
    mocks.listStoredPdfMetas.mockResolvedValue([meta('local.pdf')])
    mountView({ remote })
    await flush()
    goTab(en['tab.exams'])
    expect(screen.getByText('Alpha')).toBeTruthy()
    expect(screen.getByText('local.pdf')).toBeTruthy()
    expect(within(rowWrap('host:b.pdf')).getByText(t('pdf.statusInProgress', { answered: 1, total: 4 }))).toBeTruthy()
    expect(within(rowWrap('host:c.pdf')).getByRole('button', { name: en['pdf.reviewAction'] })).toBeTruthy()
    expect(within(rowWrap('host:a.pdf')).getByRole('button', { name: en['pdf.startAction'] })).toBeTruthy()

    // Filter chips narrow the rows.
    fireEvent.click(screen.getByRole('button', { name: en['pdf.filterCompleted'] }))
    expect(screen.queryByText('Alpha')).toBeNull()
    expect(screen.getByText('Gamma')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en['pdf.filterAll'] }))
    expect(screen.getByText('Alpha')).toBeTruthy()
  })

  it('uploads PDFs to the Host and falls back to IndexedDB with a unique name', async () => {
    const remote = makeRemote()
    remote.listExamLibrary
      .mockResolvedValueOnce({ exams: [makeSummary('host:existing.pdf', { title: 'Existing' })], sandboxAvailable: true, folderLabel: '' })
      .mockResolvedValue({ exams: [makeSummary('host:existing.pdf', { title: 'Existing' })], sandboxAvailable: true, folderLabel: '' })
    remote.uploadExamPdf.mockRejectedValueOnce(new Error('offline'))
    mocks.listStoredPdfMetas.mockResolvedValue([meta('existing.pdf')])
    mountView({ remote })
    await flush()
    goTab(en['tab.exams'])
    fireFiles(fileInputByLabel(en['pdf.addPdf']), [new File([PDF_BYTES], 'existing.pdf', { type: 'application/pdf' })])
    await flush()
    expect(remote.uploadExamPdf).toHaveBeenCalledTimes(1)
    expect(mocks.saveStoredPdf).toHaveBeenCalledTimes(1)
    expect(mocks.saveStoredPdf.mock.calls[0]?.[0]).toMatchObject({ fileName: 'existing-2.pdf' })
    expect(mocks.cachePdfRecord).toHaveBeenCalledTimes(1)
    expect(remote.savePdfExamProgress).toHaveBeenCalledTimes(1)
    expect(screen.getByText('existing-2.pdf')).toBeTruthy()

    // Invalid PDF magic produces the upload error notice.
    mocks.readBrowserFileBytes.mockImplementationOnce(async () => Uint8Array.from([1, 2, 3]))
    fireFiles(fileInputByLabel(en['pdf.addPdf']), [new File([Uint8Array.from([1, 2, 3])], 'broken.pdf', { type: 'application/pdf' })])
    await flush()
    expect(noticeText()).toBe(en['pdf.uploadError'])
  })

  it('edits row metadata inline for host and IndexedDB rows and saves through the Host', async () => {
    const remote = makeRemote()
    remote.listExamLibrary.mockResolvedValueOnce({
      exams: [makeSummary('host:a.pdf', { title: 'Alpha' })],
      sandboxAvailable: true,
      folderLabel: '',
    })
    mocks.listStoredPdfMetas.mockResolvedValue([meta('local.pdf', 'Other')])
    mountView({ remote })
    await flush()
    goTab(en['tab.exams'])

    // Host row: edit title and category, save.
    fireEvent.click(within(rowWrap('host:a.pdf')).getByRole('button', { name: en['pdf.editAction'] }))
    const titleInput = document.querySelector<HTMLInputElement>('#edit-title-host\\:a\\.pdf')
    if (titleInput === null) throw new Error('edit title input missing')
    fireEvent.change(titleInput, { target: { value: 'Renamed Alpha' } })
    const categorySelect = document.querySelector<HTMLSelectElement>('#edit-cat-host\\:a\\.pdf')
    if (categorySelect === null) throw new Error('edit category select missing')
    fireEvent.change(categorySelect, { target: { value: 'IELTS' } })
    fireEvent.click(within(rowWrap('host:a.pdf')).getByRole('button', { name: en['pdf.saveMeta'] }))
    await flush()
    expect(remote.updateExamMetadata).toHaveBeenCalledWith({ sessionId: 'session-1', key: 'host:a.pdf', title: 'Renamed Alpha', category: 'IELTS' })
    expect(mocks.cachePdfRecord).toHaveBeenCalledTimes(1)
    expect(mocks.cachePdfRecord.mock.calls[0]?.[0]).toMatchObject({ key: 'host:a.pdf', title: 'Renamed Alpha', category: 'IELTS', origin: 'local' })

    // IndexedDB row: the local meta is rewritten alongside the Host call.
    fireEvent.click(within(rowWrap(indexedDbPdfKey('local.pdf'))).getByRole('button', { name: en['pdf.editAction'] }))
    const localTitle = document.querySelector<HTMLInputElement>('#edit-title-idb\\:local\\.pdf')
    if (localTitle === null) throw new Error('idb edit title input missing')
    fireEvent.change(localTitle, { target: { value: 'Local Renamed' } })
    fireEvent.click(within(rowWrap(indexedDbPdfKey('local.pdf'))).getByRole('button', { name: en['pdf.saveMeta'] }))
    await flush()
    expect(remote.updateExamMetadata).toHaveBeenLastCalledWith({ sessionId: 'session-1', key: 'idb:local.pdf', title: 'Local Renamed', category: 'Other' })
    expect(screen.getByText('Local Renamed')).toBeTruthy()
  })

  it('deletes host rows via the Host endpoint and IndexedDB rows locally, with failure feedback', async () => {
    const remote = makeRemote()
    remote.listExamLibrary.mockResolvedValueOnce({
      exams: [makeSummary('host:a.pdf', { title: 'Alpha' })],
      sandboxAvailable: true,
      folderLabel: '',
    })
    remote.deleteExamFile.mockResolvedValueOnce({ ok: true, value: makeState() })
    mountView({ remote })
    await flush()
    goTab(en['tab.exams'])

    fireEvent.click(within(rowWrap('host:a.pdf')).getByRole('button', { name: en['pdf.deleteAction'] }))
    fireEvent.click(within(screen.getByRole('dialog', { name: t('sheets.deleteConfirmTitle', { title: 'Alpha' }) })).getByRole('button', { name: en['sheets.confirmDelete'] }))
    await flush()
    expect(remote.deleteExamFile).toHaveBeenCalledWith({ sessionId: 'session-1', key: 'host:a.pdf', fileName: 'a.pdf' })
    expect(noticeText()).toBe(en['pdf.deletedNotice'])
    expect(screen.queryByText('Alpha')).toBeNull()

    // Host deletion that refuses keeps the row and shows the error notice.
    cleanup()
    const r2 = makeRemote()
    r2.listExamLibrary.mockResolvedValue({ exams: [makeSummary('host:a.pdf', { title: 'Alpha' })], sandboxAvailable: true, folderLabel: '' })
    r2.deleteExamFile.mockResolvedValueOnce(undefined)
    mountView({ remote: r2 })
    await flush()
    goTab(en['tab.exams'])
    fireEvent.click(within(rowWrap('host:a.pdf')).getByRole('button', { name: en['pdf.deleteAction'] }))
    fireEvent.click(within(screen.getByRole('dialog', { name: t('sheets.deleteConfirmTitle', { title: 'Alpha' }) })).getByRole('button', { name: en['sheets.confirmDelete'] }))
    await flush()
    expect(noticeText()).toBe(en['error.save'])
    expect(screen.getByText('Alpha')).toBeTruthy()

    cleanup()
    const r3 = makeRemote()
    mocks.listStoredPdfMetas.mockResolvedValue([meta('local.pdf')])
    mountView({ remote: r3 })
    await flush()
    goTab(en['tab.exams'])
    fireEvent.click(within(rowWrap(indexedDbPdfKey('local.pdf'))).getByRole('button', { name: en['pdf.deleteAction'] }))
    fireEvent.click(within(screen.getByRole('dialog', { name: t('sheets.deleteConfirmTitle', { title: 'local.pdf' }) })).getByRole('button', { name: en['sheets.confirmDelete'] }))
    await flush()
    expect(r3.deleteExamFile).toHaveBeenCalledTimes(1)
    expect(mocks.deleteStoredPdf).toHaveBeenCalledWith('local.pdf')
    expect(mocks.deleteCachedPdfRecord).toHaveBeenCalledWith('idb:local.pdf')
    expect(noticeText()).toBe(en['pdf.deletedNotice'])
  })

  it('opens the split PDF viewer from a row Start and wires readPdfBytes through', async () => {
    const remote = makeRemote()
    remote.listExamLibrary.mockResolvedValueOnce({
      exams: [makeSummary('host:a.pdf', { title: 'Alpha' })],
      sandboxAvailable: true,
      folderLabel: '',
    })
    mountView({ remote })
    await flush()
    goTab(en['tab.exams'])
    fireEvent.click(within(rowWrap('host:a.pdf')).getByRole('button', { name: en['pdf.startAction'] }))
    expect(screen.getByTestId('mock-pdf-viewer')).toBeTruthy()
    expect((lastViewerProps().row as LibraryExamSummary).key).toBe('host:a.pdf')
    expect(typeof lastViewerProps().readPdfBytes).toBe('function')
    remote.readExamPdf.mockResolvedValueOnce({ ok: true, value: { data: PDF_BYTES } })
    const bytes = await (lastViewerProps().readPdfBytes as (fileName: string, storage: string) => Promise<Uint8Array | null>)('a.pdf', 'host')
    expect(Array.from(bytes ?? [])).toEqual(Array.from(PDF_BYTES))
    fireEvent.click(screen.getByText('ViewerBack'))
    await flush()
    expect(screen.queryByTestId('mock-pdf-viewer')).toBeNull()
    expect(remote.listExamLibrary).toHaveBeenCalledTimes(2) // refreshed on viewer back
  })

  it('imports a JSON exam pack through the Advanced disclosure and surfaces parse/read errors', async () => {
    const remote = makeRemote()
    const pack = makePack('imported-1', [makeQuestion('q1'), makeQuestion('q2')])
    remote.saveExam.mockResolvedValueOnce({ ok: true, value: makeState({ exams: [pack] }) })
    mountView({ remote })
    await flush()
    goTab(en['tab.exams'])
    fireEvent.click(screen.getByText(en['pdf.advancedImport']))
    fireEvent.click(screen.getByRole('button', { name: en['import'] }))
    fireFiles(fileInputByLabel(en['import']), [textFile('pack.json', JSON.stringify(pack), 'application/json')])
    await flush()
    expect(remote.saveExam).toHaveBeenCalledTimes(1)
    expect(remote.saveExam.mock.calls[0]?.[0].exam.id).toBe('imported-1')
    expect(noticeText()).toBe(en['loaded'])

    // Invalid JSON body -> read error; schema-invalid pack -> import error.
    cleanup()
    const r2 = makeRemote()
    mountView({ remote: r2 })
    await flush()
    goTab(en['tab.exams'])
    fireEvent.click(screen.getByText(en['pdf.advancedImport']))
    fireEvent.click(screen.getByRole('button', { name: en['import'] }))
    fireFiles(fileInputByLabel(en['import']), [textFile('pack.json', '{not json', 'application/json')])
    await flush()
    expect(noticeText()).toBe(en['error.read'])
    fireFiles(fileInputByLabel(en['import']), [textFile('pack.json', JSON.stringify({ hello: 1 }), 'application/json')])
    await flush()
    expect(noticeText()).toBe(en['error.import'])
  })
})

describe('ExamPracticeView: JSON pack runner, timers and mistake review (preserved)', () => {
  it('runs an imported pack: answers, recordAnswer, next/finish and the result screen', async () => {
    vi.useFakeTimers()
    const questions = [makeQuestion('q1'), makeQuestion('q2', { answerIndex: 0 })]
    const remote = makeRemote()
    remote.get.mockResolvedValueOnce(makeState({ exams: [makePack('run-1', questions)] }))
    mountView({ remote })
    await flush()
    goTab(en['tab.exams'])
    fireEvent.click(within(rowWrap('pack:run-1')).getByRole('button', { name: en['start.exam'] }))
    expect(screen.getByText('Prompt q1')).toBeTruthy()
    expect(screen.getByText(t('question', { current: 1, total: 2 }))).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: `1. ${questions[0]?.options[0]}` }))
    await advance(0)
    expect(remote.recordAnswer).toHaveBeenCalledWith({ sessionId: 'session-1', correct: false })
    expect(screen.getByRole('button', { name: `1. ${questions[0]?.options[0]}` }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: en['next'] }))
    expect(screen.getByText('Prompt q2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: `1. ${questions[1]?.options[0]}` }))
    await advance(0)
    fireEvent.click(screen.getByRole('button', { name: en['finish'] }))
    expect(screen.getByText(en['result.title'])).toBeTruthy()
    expect(screen.getByText(`${en.score}: 1 / 2`)).toBeTruthy()
    expect(screen.getByRole('button', { name: `${en['review.open']} (1)` }).hasAttribute('disabled')).toBe(false)
    // Back to library resets the runner.
    fireEvent.click(screen.getByRole('button', { name: en['tab.exams'] }))
    expect(screen.queryByText(en['result.title'])).toBeNull()
  })

  it('reviews wrong answers with Ask Why, prev/next navigation, and finishes on countdown expiry', async () => {
    vi.useFakeTimers()
    const questions = [makeQuestion('q1'), makeQuestion('q2', { answerIndex: 0 })]
    const pack = makePack('run-2', questions)
    const remote = makeRemote()
    remote.get.mockResolvedValueOnce(makeState({ exams: [pack] }))
    remote.recordAnswer.mockResolvedValue({ ok: true, value: makeState({ exams: [pack] }) })
    const inputActions = { setDraft: vi.fn(), submit: vi.fn() }
    mountView({ remote, inputActions })
    await flush()
    goTab(en['tab.exams'])
    fireEvent.click(within(rowWrap('pack:run-2')).getByRole('button', { name: en['start.exam'] }))
    fireEvent.click(screen.getByRole('button', { name: `1. ${questions[0]?.options[0]}` }))
    await advance(0)
    fireEvent.click(screen.getByRole('button', { name: en['next'] }))
    // Wrong on q2 as well, then finish.
    fireEvent.click(screen.getByRole('button', { name: `3. ${questions[1]?.options[2]}` }))
    await advance(0)
    fireEvent.click(screen.getByRole('button', { name: en['finish'] }))
    expect(screen.getByRole('button', { name: `${en['review.open']} (2)` }).hasAttribute('disabled')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: `${en['review.open']} (2)` }))
    expect(screen.getByText('Prompt q1')).toBeTruthy()
    expect(screen.getAllByText(`${en['your.answer']}: ${questions[0]?.options[0]}`).length).toBeGreaterThan(0)
    expect(screen.getByText(`${en['correct.answer']}: ${questions[0]?.options[1]}`)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en['ask.why'] }))
    expect(inputActions.setDraft).toHaveBeenCalledTimes(1)
    expect(inputActions.submit).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: en['pdf.prevPage'] }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: en['next'] }))
    expect(screen.getByText('Prompt q2')).toBeTruthy()
    expect(screen.getByRole('button', { name: en['next'] }).hasAttribute('disabled')).toBe(true)

    // Countdown expiry finishes the exam and shows the result screen.
    fireEvent.click(screen.getByRole('button', { name: en['pdf.backToLibrary'] }))
    fireEvent.click(within(rowWrap('pack:run-2')).getByRole('button', { name: en['start.exam'] }))
    await advance(361_000)
    expect(screen.getByText(en['result.title'])).toBeTruthy()
  })

  it('rejects starting packs without questions with the no-questions error', async () => {
    const remote = makeRemote()
    remote.get.mockResolvedValueOnce(makeState({ exams: [makePack('empty-1', [])] }))
    mountView({ remote })
    await flush()
    goTab(en['tab.exams'])
    fireEvent.click(within(rowWrap('pack:empty-1')).getByRole('button', { name: en['start.exam'] }))
    expect(noticeText()).toBe(en['error.no.questions'])
    expect(screen.queryByText(en['result.title'])).toBeNull()
  })
})

describe('ExamPracticeView: Mistake Notebook (preserved)', () => {
  function notebookRemote(): { remote: RemoteMock; inputActions: { setDraft: ReturnType<typeof vi.fn>; submit: ReturnType<typeof vi.fn> } } {
    const remote = makeRemote()
    remote.get.mockResolvedValueOnce(makeState({
      pdfExams: [
        makeRecord({
          key: 'host:rec.pdf',
          lastResult: makeResult({ wrongItems: [1], blankItems: [2], resolvedItems: [] }),
        }),
      ],
    }))
    return { remote, inputActions: { setDraft: vi.fn(), submit: vi.fn() } }
  }

  it('lists unresolved items with chosen/correct answers, asks why, and resolves through the Host', async () => {
    const { remote, inputActions } = notebookRemote()
    remote.setPdfMistakeResolved.mockResolvedValueOnce({
      ok: true,
      value: makeState({ pdfExams: [makeRecord({ key: 'host:rec.pdf', lastResult: makeResult({ wrongItems: [1], blankItems: [2], resolvedItems: [1] }) })] }),
    })
    mountView({ remote, inputActions })
    await flush()
    goTab(en['tab.mistakes'])
    expect(screen.getByText(t('mistakes.itemLabel', { exam: 'Rec PDF', number: 1 }))).toBeTruthy()
    expect(screen.getByText(t('mistakes.itemLabel', { exam: 'Rec PDF', number: 2 }))).toBeTruthy()
    expect(screen.getByText(t('mistakes.chosen', { answer: 'C' }))).toBeTruthy()
    expect(screen.getByText(t('mistakes.correct', { answer: 'A' }))).toBeTruthy()
    expect(screen.getByText(t('mistakes.chosen', { answer: en['mistakes.kindBlank'] }))).toBeTruthy()
    expect(screen.getAllByText(en['mistakes.pdfTag']).length).toBe(2)

    // Ask Why fills the composer draft with the Socratic prompt.
    fireEvent.click(screen.getAllByRole('button', { name: en['ask.why'] })[0] as HTMLElement)
    expect(inputActions.setDraft).toHaveBeenCalledTimes(1)
    expect(String(inputActions.setDraft.mock.calls[0]?.[0])).toContain('Rec PDF')

    // Resolve through the Host: the item moves to the resolved disclosure.
    fireEvent.click(screen.getAllByRole('button', { name: en['mistakes.resolve'] })[0] as HTMLElement)
    await flush()
    expect(remote.setPdfMistakeResolved).toHaveBeenCalledWith({ sessionId: 'session-1', key: 'host:rec.pdf', question: 1, resolved: true })
    expect(screen.getByText(t('mistakes.resolvedSummary', { count: 1 }))).toBeTruthy()
  })

  it('falls back to local record updates and IndexedDB caching when the Host resolve is unavailable', async () => {
    const { remote } = notebookRemote()
    remote.setPdfMistakeResolved.mockResolvedValueOnce(undefined)
    mountView({ remote })
    await flush()
    goTab(en['tab.mistakes'])
    fireEvent.click(screen.getAllByRole('button', { name: en['mistakes.resolve'] })[0] as HTMLElement)
    await flush()
    expect(remote.setPdfMistakeResolved).toHaveBeenCalledTimes(1)
    expect(mocks.cachePdfRecord).toHaveBeenCalledTimes(1)
    expect(mocks.cachePdfRecord.mock.calls[0]?.[0].lastResult?.resolvedItems).toEqual([1])
    expect(screen.getByText(t('mistakes.resolvedSummary', { count: 1 }))).toBeTruthy()
  })

  it('shows the calm empty state when no mistakes remain', async () => {
    mountView()
    await flush()
    goTab(en['tab.mistakes'])
    expect(screen.getByText(en['mistakes.empty'])).toBeTruthy()
    expect(document.querySelector('[data-mistake-id]')).toBeNull()
  })
})
