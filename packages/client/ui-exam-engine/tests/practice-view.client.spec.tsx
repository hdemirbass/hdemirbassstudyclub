// @vitest-environment jsdom
import type { ComponentProps } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ExamCategory, ExamPack, ExamQuestion, ExamStorageKind, Flashcard, LibraryExamSummary, PdfExamConfig,
  PdfExamProgress, PdfExamRecord, PdfExamResult, PracticeState,
} from '@deepseek-ai/dsh-exam-engine/types'
import { ExamPracticeView } from '../src/client/PracticeView.tsx'
import { indexedDbPdfKey } from '../src/client/pdf-model.ts'
import type { IndexedDbPdfMeta } from '../src/client/pdf-model.ts'
import { samplePacks } from '../src/client/samples.ts'
import { en, type ExamEngineKey } from '../src/client/locales.ts'

const mocks = vi.hoisted(() => ({
  readBrowserFileBytes: vi.fn(),
  cachePdfRecord: vi.fn(),
  deleteCachedPdfRecord: vi.fn(),
  deleteStoredPdf: vi.fn(),
  listCachedPdfRecords: vi.fn(),
  listStoredPdfMetas: vi.fn(),
  pdfBytesToBlob: vi.fn(),
  readStoredPdfBytes: vi.fn(),
  saveStoredPdf: vi.fn(),
  viewerProps: [] as Array<Record<string, unknown>>,
}))

vi.mock('../src/client/PdfExamViewer.tsx', async () => {
  const { createElement } = await import('react')
  const PdfExamViewerMock = (props: Record<string, unknown>): unknown => {
    mocks.viewerProps.push(props)
    const row = props.row as LibraryExamSummary
    return createElement('div', { 'data-testid': 'mock-pdf-viewer', 'data-row-key': row.key }, `MockViewer:${row.title}`)
  }
  return { PdfExamViewer: PdfExamViewerMock }
})

vi.mock('../src/client/pdf-model.ts', async (orig) => ({
  ...(await orig<typeof import('../src/client/pdf-model.ts')>()),
  readBrowserFileBytes: mocks.readBrowserFileBytes,
}))

vi.mock('../src/client/pdf-store.ts', () => ({
  cachePdfRecord: mocks.cachePdfRecord,
  deleteCachedPdfRecord: mocks.deleteCachedPdfRecord,
  deleteStoredPdf: mocks.deleteStoredPdf,
  listCachedPdfRecords: mocks.listCachedPdfRecords,
  listStoredPdfMetas: mocks.listStoredPdfMetas,
  pdfBytesToBlob: mocks.pdfBytesToBlob,
  readStoredPdfBytes: mocks.readStoredPdfBytes,
  saveStoredPdf: mocks.saveStoredPdf,
}))

const t = (key: ExamEngineKey, params?: Record<string, unknown>): string =>
  en[key].replace(/\{(\w+)\}/g, (_m, name: string) => String(params?.[name] ?? ''))

const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])

type Props = ComponentProps<typeof ExamPracticeView>
type RemoteMethodKey =
  | 'get' | 'listExamLibrary' | 'saveFlashcard' | 'reviewFlashcard' | 'uploadExamPdf'
  | 'savePdfExamProgress' | 'readExamPdf' | 'saveExam' | 'updateExamMetadata'
  | 'deleteExamFile' | 'setPdfMistakeResolved' | 'recordAnswer'
type RemoteMock = Record<RemoteMethodKey, ReturnType<typeof vi.fn>> & { [key: string]: ReturnType<typeof vi.fn> }

function makeRemote(): RemoteMock {
  return {
    get: vi.fn(async () => makeState()),
    listExamLibrary: vi.fn(async () => ({ exams: [], sandboxAvailable: true, folderLabel: '/study/exams' })),
    saveFlashcard: vi.fn(async () => makeState()),
    reviewFlashcard: vi.fn(async () => makeState()),
    uploadExamPdf: vi.fn(async () => undefined),
    savePdfExamProgress: vi.fn(async () => undefined),
    readExamPdf: vi.fn(async () => undefined),
    saveExam: vi.fn(async () => makeState()),
    updateExamMetadata: vi.fn(async () => undefined),
    deleteExamFile: vi.fn(async () => undefined),
    setPdfMistakeResolved: vi.fn(async () => undefined),
    recordAnswer: vi.fn(async () => makeState()),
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

function makeConfig(overrides: Partial<PdfExamConfig> = {}): PdfExamConfig {
  return {
    questionCount: 3,
    choiceCount: 5,
    timerMode: 'countdown',
    durationSeconds: 120,
    yksPenalty: true,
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
  mocks.deleteCachedPdfRecord.mockReset().mockResolvedValue(true)
  mocks.deleteStoredPdf.mockReset().mockResolvedValue(true)
  mocks.listCachedPdfRecords.mockReset().mockResolvedValue([])
  mocks.listStoredPdfMetas.mockReset().mockResolvedValue([])
  mocks.pdfBytesToBlob.mockReset().mockImplementation(() => new Blob([]))
  mocks.readStoredPdfBytes.mockReset().mockResolvedValue(null)
  mocks.saveStoredPdf.mockReset().mockResolvedValue(true)
  mocks.viewerProps.length = 0
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:practice-tsv') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

type PropsInput = Record<string, unknown>

function mountView(initialProps: PropsInput = {}): {
  view: ReturnType<typeof render>
  props: Props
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
  const view = render(<ExamPracticeView {...props} />)
  return { view, props, remote: remote as RemoteMock, inputActions }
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

function tabBtn(label: string): HTMLElement {
  return screen.getByRole('tab', { name: label })
}

function goTab(label: string): void {
  fireEvent.click(tabBtn(label))
}

function noticeText(): string | undefined {
  return screen.queryByRole('status')?.textContent
}

/** Find `props.readPdfBytes` or another callback from the most recently rendered mocked PdfExamViewer. */
function lastViewerProps(): Record<string, unknown> {
  const last = mocks.viewerProps[mocks.viewerProps.length - 1]
  if (last === undefined) throw new Error('Mock PdfExamViewer was never rendered')
  return last
}

/** Dispatch a real change event on an input after defining its `.files` value. */
function fireFiles(input: HTMLElement, files: unknown): void {
  Object.defineProperty(input, 'files', { configurable: true, value: files })
  fireEvent.change(input)
}

describe('ExamPracticeView: mount data loading, loadLibrary envelopes, tabs & keyboard', () => {
  it('shows initial empty defaults while remote.get is pending and handles get responses including envelopes, null and reject', async () => {
    let resolveGet!: (v: unknown) => void
    const getPromise = new Promise(resolve => { resolveGet = resolve })
    const remote = makeRemote()
    remote.get.mockImplementationOnce(() => getPromise)
    mountView({ remote })
    expect(screen.getByRole('main').getAttribute('aria-label')).toBe(en.title)
    expect(screen.getByText(t('dueToday', { count: 0 }))).toBeTruthy()
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('study-practice-tab-overview')

    await act(async () => { resolveGet({ ok: true, value: makeState({ xp: 42, dailyStreak: 1, hearts: 2 }) }); await Promise.resolve() })
    await flush()
    expect(screen.getByText('42')).toBeTruthy() // xp = 42
    expect(screen.getByText(`1 ${en['streak.unitOne']}`)).toBeTruthy() // dailyStreak === 1 -> streak.unitOne

    cleanup()
    // get returns non-unwrap (`ok: false`) -> EMPTY_STATE.
    const r2 = makeRemote()
    r2.get.mockResolvedValueOnce({ ok: false })
    mountView({ remote: r2 })
    await flush()
    expect(screen.getByText(`0 ${en['streak.unitMany']}`)).toBeTruthy() // dailyStreak 0 -> unitMany branch

    cleanup()
    // get returns null -> unwrapRemote `response === null` branch.
    const rNull = makeRemote()
    rNull.get.mockResolvedValueOnce(null)
    mountView({ remote: rNull })
    await flush()

    cleanup()
    // get rejects while alive -> EMPTY_STATE + error.load notice (noticeKind === 'error').
    const rErr = makeRemote()
    rErr.get.mockRejectedValueOnce(new Error('workspace load fail'))
    mountView({ remote: rErr })
    await flush()
    expect(noticeText()).toBe(en['error.load'])
  })

  it('guards mount async completions when unmounted before settle (`alive === false` on all three promises and get catch)', async () => {
    let resolveGet!: (v: unknown) => void
    let rejectGet!: (e: Error) => void
    let resolveMetas!: (m: IndexedDbPdfMeta[]) => void
    let resolveCached!: (r: PdfExamRecord[]) => void

    const rThen = makeRemote()
    rThen.get.mockImplementationOnce(() => new Promise(r => { resolveGet = r }))
    mocks.listStoredPdfMetas.mockReturnValueOnce(new Promise<IndexedDbPdfMeta[]>(r => { resolveMetas = r }))
    mocks.listCachedPdfRecords.mockReturnValueOnce(new Promise<PdfExamRecord[]>(r => { resolveCached = r }))
    const v1 = mountView({ remote: rThen }).view
    v1.unmount()
    await act(async () => {
      resolveGet(makeState({ xp: 555 }))
      resolveMetas([meta('late-idb.pdf')])
      resolveCached([makeRecord({ key: 'idb:late-cached' })])
      await Promise.resolve()
    })
    expect(document.body.textContent).not.toContain('555')

    const rCatch = makeRemote()
    rCatch.get.mockImplementationOnce(() => new Promise((_res, rej) => { rejectGet = rej }))
    const v2 = mountView({ remote: rCatch }).view
    v2.unmount()
    await act(async () => {
      rejectGet(new Error('rejected after unmount'))
      await Promise.resolve()
    })
  })

  it('loadLibrary handles envelope shapes, missing/non-array exams, non-string folderLabel, and rejection plus Refresh button', async () => {
    // First call: folderLabel non-string (123) and exams array with PDF & JSON summary (without pack)
    const r = makeRemote()
    r.listExamLibrary
      .mockResolvedValueOnce({
        exams: [makeSummary('host:a.pdf', { title: 'Alpha PDF' })],
        sandboxAvailable: false,
        folderLabel: 123,
      })
      .mockResolvedValueOnce({ ok: true, value: { exams: [], sandboxAvailable: false, folderLabel: 'Exams folder' } }) // value envelope + folderLabel non-empty when sandboxAvailable false
      .mockResolvedValueOnce({ exams: 'bad-list' }) // data !== undefined true, Array.isArray(data.exams) false -> else branch
      .mockResolvedValueOnce({ ok: false }) // unwrapRemote data undefined -> else branch
      .mockRejectedValueOnce(new Error('list failed')) // loadLibrary catch -> sets sandboxAvailable false
      .mockResolvedValueOnce({ exams: [makeSummary('host:b.pdf', { title: 'Bravo PDF' })], sandboxAvailable: true, folderLabel: '/ok' })

    mountView({ remote: r })
    await flush()
    expect(screen.getByText(en['pdf.folderFallbackNote'])).toBeTruthy() // sandboxAvailable === false && folderLabel === '' branch
    expect(screen.getByText('Alpha PDF')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: en['pdf.refreshLabel'] }))
    await flush()
    expect(screen.getByText(t('pdf.libraryHint', { folder: 'Exams folder' }))).toBeTruthy()
    expect(screen.getByText(en['pdf.folderFallbackNote'])).toBeTruthy()

    // Bad exams array -> else sets sandboxAvailable false (and clears folderLabel? Source else doesn't reset folderLabel — keep assertion to sandboxAvailable fallback note presence)
    fireEvent.click(screen.getByRole('button', { name: en['pdf.refreshLabel'] }))
    await flush()
    expect(screen.getByText(en['pdf.folderFallbackNote'])).toBeTruthy()

    // { ok: false } unwrapRemote undefined -> else
    fireEvent.click(screen.getByRole('button', { name: en['pdf.refreshLabel'] }))
    await flush()
    expect(screen.getByText(en['pdf.folderFallbackNote'])).toBeTruthy()

    // Reject -> catch sets sandboxAvailable false
    fireEvent.click(screen.getByRole('button', { name: en['pdf.refreshLabel'] }))
    await flush()
    expect(screen.getByText(en['pdf.folderFallbackNote'])).toBeTruthy()

    // Refresh back to sandboxAvailable true -> fallback note removed (`sandboxAvailable === false` false branch)
    fireEvent.click(screen.getByRole('button', { name: en['pdf.refreshLabel'] }))
    await flush()
    expect(screen.queryByText(en['pdf.folderFallbackNote'])).toBeNull()
    expect(screen.getByText('Bravo PDF')).toBeTruthy()
  })

  it('switches all four tabs by click and via ArrowLeft/ArrowRight wrap, Home, End and ignores other keys', async () => {
    mountView()
    await flush()
    const panelId = (): string | null => screen.getByRole('tabpanel').getAttribute('aria-labelledby')
    expect(panelId()).toBe('study-practice-tab-overview')

    const tablist = screen.getByRole('tablist')
    // Ignored key 'Enter' -> `next === undefined` return branch
    fireEvent.keyDown(tablist, { key: 'Enter' })
    expect(panelId()).toBe('study-practice-tab-overview')

    fireEvent.keyDown(tablist, { key: 'ArrowRight' })
    expect(panelId()).toBe('study-practice-tab-flashcards')
    fireEvent.keyDown(tablist, { key: 'End' })
    expect(panelId()).toBe('study-practice-tab-mistakes')
    // ArrowRight from last wraps to index 0
    fireEvent.keyDown(tablist, { key: 'ArrowRight' })
    expect(panelId()).toBe('study-practice-tab-overview')
    // ArrowLeft from index 0 wraps to mistakes (index 3)
    fireEvent.keyDown(tablist, { key: 'ArrowLeft' })
    expect(panelId()).toBe('study-practice-tab-mistakes')
    fireEvent.keyDown(tablist, { key: 'ArrowLeft' })
    expect(panelId()).toBe('study-practice-tab-exams')
    fireEvent.keyDown(tablist, { key: 'Home' })
    expect(panelId()).toBe('study-practice-tab-overview')
  })

  it('renders empty library messages via filter/search and exercises all four filter chips and search inputs', async () => {
    const r = makeRemote()
    r.listExamLibrary.mockResolvedValueOnce({
      exams: [
        makeSummary('host:ns.pdf', { status: 'not-started', title: 'Fresh PDF', questionCount: 8 }),
        makeSummary('host:ip.pdf', { status: 'in-progress', title: 'Halfway PDF', config: makeConfig({ questionCount: 20 }), progress: makeProgress({ answers: { '1': 'A', '2': 'B' } }) }),
        makeSummary('host:done.pdf', { status: 'completed', title: 'Done PDF', lastResult: makeResult({ net: 3.5 }), answeredCount: 10 }),
      ],
      sandboxAvailable: true,
      folderLabel: '/exams',
    })
    const { view } = mountView({ remote: r })
    const container = view.container
    await flush()

    // All three `statusDetailContent` kinds in rows (`in-progress`, `completed`, default `not-started`).
    expect(container.textContent).toContain(t('pdf.statusInProgress', { answered: 2, total: 20 }))
    expect(container.textContent).toContain(t('pdf.statusCompleted', { net: '3.5' }))
    expect(container.textContent).toContain(t('pdf.statusNotStarted', { count: 8 }))

    // Filter chips on Overview (`filterLocaleKey` all four cases rendered via LIBRARY_FILTERS.map).
    fireEvent.click(screen.getByRole('button', { name: en['pdf.filterCompleted'] }))
    expect(screen.getByText('Done PDF')).toBeTruthy()
    expect(screen.queryByText('Fresh PDF')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: en['pdf.filterInProgress'] }))
    expect(screen.getByText('Halfway PDF')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en['pdf.filterNotStarted'] }))
    expect(screen.getByText('Fresh PDF')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en['pdf.filterAll'] }))

    // Search that matches nothing -> `overviewRows.length === 0` true and `libraryEmptyCopy` (`mergedRows.length === 0` false -> emptyFiltered).
    fireEvent.change(screen.getByLabelText(en['pdf.searchLabel']), { target: { value: 'zzz-no-match-xyz' } })
    expect(screen.getByText(en['pdf.emptyFiltered'])).toBeTruthy()
    fireEvent.change(screen.getByLabelText(en['pdf.searchLabel']), { target: { value: 'fresh' } })
    expect(screen.getByText('Fresh PDF')).toBeTruthy()

    // Switch to Exams tab (`next !== 'exams'` branch) and repeat filter/search behavior on `exams-library` controls.
    goTab(en['tab.exams'])
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('study-practice-tab-exams')
    fireEvent.click(screen.getByRole('button', { name: en['pdf.refreshLabel'] }))
    fireEvent.click(screen.getByRole('button', { name: en['pdf.filterCompleted'] }))
    expect(within(rowWrap('host:done.pdf')).getByText('Done PDF')).toBeTruthy()
    expect(container.textContent).not.toContain('Fresh PDF')
    fireEvent.click(screen.getByRole('button', { name: en['pdf.filterInProgress'] }))
    fireEvent.click(screen.getByRole('button', { name: en['pdf.filterNotStarted'] }))
    fireEvent.click(screen.getByRole('button', { name: en['pdf.filterAll'] }))
    fireEvent.change(screen.getByLabelText(en['pdf.searchLabel']), { target: { value: 'no-such-row-999' } })
    expect(screen.getByText(en['pdf.emptyFiltered'])).toBeTruthy()

    // JSON rows on Exams tab (`!compact && row.kind === 'json'`) — pack defined vs pack undefined from hostSummaries!
    cleanup()
    const customJ = makePack('custom-j', [makeQuestion('cj-1')])
    const packLessJson = makeSummary('host:no-pack.json', { kind: 'json', badge: 'json', fileName: 'no-pack.json', pack: undefined })
    const packedJson = makeSummary('host:with-pack.json', { kind: 'json', badge: 'json', fileName: 'with-pack.json', pack: customJ, title: 'Packed JSON' })
    const rj = makeRemote()
    rj.listExamLibrary.mockResolvedValueOnce({ exams: [packLessJson, packedJson], sandboxAvailable: true, folderLabel: '' })
    mountView({ remote: rj })
    await flush()
    goTab(en['tab.exams'])
    // `pack` undefined on JSON row -> Start Language Class NOT rendered for packLessJson; primary button still rendered!
    const lessWrap = rowWrap('host:no-pack.json')
    expect(within(lessWrap).queryByRole('button', { name: en['start.class'] })).toBeNull()
    // Primary button for JSON rows in non-compact mode has copy `start.exam`.
    fireEvent.click(within(lessWrap).getByRole('button', { name: en['start.exam'] }))
    // `runRowPrimary` sees `row.pack === undefined` -> startPack NOT called, stays in library (no pack runner).
    expect(rowWrap('host:no-pack.json')).toBeTruthy() // still in library rows because pack was undefined
    expect(screen.queryByRole('region', { name: customJ.title })).toBeNull()

    // packedJson row has `pack` defined -> both primary `start.exam` and `start.class` buttons exist!
    const packWrap = rowWrap('host:with-pack.json')
    fireEvent.click(within(packWrap).getByRole('button', { name: en['start.exam'] }))
    expect(screen.getByRole('region', { name: customJ.title })).toBeTruthy()
  })
})

describe('ExamPracticeView: PDF opening, mocked viewer callbacks, record change and readPdfBytesForRow', () => {
  it('opens PDF viewer from row Start, handles viewer Back, onRecordChange with/without hostState and before state loads, and PDF row primary labels', async () => {
    let resolveGet!: (s: PracticeState) => void
    const getPromise = new Promise<PracticeState>(r => { resolveGet = r })
    const r = makeRemote()
    r.get.mockImplementationOnce(() => getPromise)
    r.listExamLibrary.mockResolvedValue({
      exams: [
        makeSummary('host:not.pdf', { status: 'not-started', title: 'Start PDF' }),
        makeSummary('host:res.pdf', { status: 'in-progress', title: 'Resume PDF', progress: makeProgress() }),
        makeSummary('host:rev.pdf', { status: 'completed', title: 'Review PDF', lastResult: makeResult() }),
      ],
      sandboxAvailable: true,
      folderLabel: '',
    })
    mocks.listCachedPdfRecords.mockResolvedValueOnce([
      makeRecord({ key: 'idb:cached-only', status: 'in-progress' }),
      makeRecord({ key: 'host:rec-merge', status: 'in-progress', updatedAt: 10 }),
    ])

    mountView({ remote: r })
    await flush()
    // Primary copy on Overview (compact: `!compact && row.kind === 'json'` false and Start/Resume/Review).
    expect(within(rowWrap('host:not.pdf')).getByRole('button', { name: en['pdf.startAction'] })).toBeTruthy()
    expect(within(rowWrap('host:res.pdf')).getByRole('button', { name: en['pdf.resumeAction'] })).toBeTruthy()
    expect(within(rowWrap('host:rev.pdf')).getByRole('button', { name: en['pdf.reviewAction'] })).toBeTruthy()

    // Open viewer while `state` still undefined (`remote.get` deferred).
    fireEvent.click(within(rowWrap('host:not.pdf')).getByRole('button', { name: en['pdf.startAction'] }))
    expect(screen.getByTestId('mock-pdf-viewer').getAttribute('data-row-key')).toBe('host:not.pdf')
    // `history` prop of viewer comes from mergedRecords — mergedRecords currently includes cached records.
    expect(mocks.viewerProps.length).toBeGreaterThan(0)

    // `handleRecordChange` when `prev === undefined` (`state` still undefined because `getPromise` unresolved).
    const fakeRec = makeRecord({ key: 'host:not.pdf', title: 'Updated in progress', status: 'in-progress' })
    act(() => {
      ;(lastViewerProps().onRecordChange as (r: PdfExamRecord) => void)(fakeRec)
    })
    // No crash while state prev undefined (`{ ...EMPTY_STATE, pdfExams: [record] }` branch!).

    // onRecordChange with hostState defined sets state directly; also exercise `prev.pdfExams ?? []` when hostState.pdfExams omitted:
    const hostStateNoPdfExams = makeState({ xp: 77, pdfExams: undefined })
    act(() => {
      ;(lastViewerProps().onRecordChange as (r: PdfExamRecord, hs?: PracticeState) => void)(fakeRec, hostStateNoPdfExams)
    })
    // Now state is hostStateNoPdfExams (pdfExams undefined). Next onRecordChange without hostState hits `prev.pdfExams ?? []` right branch and `prev !== undefined` branch!
    act(() => {
      ;(lastViewerProps().onRecordChange as (r: PdfExamRecord) => void)(makeRecord({ key: 'host:other-rec.pdf' }))
    })
    // And with `state.pdfExams` defined (non-undefined) -> `(prev.pdfExams ?? [])` left branch:
    act(() => {
      ;(lastViewerProps().onRecordChange as (r: PdfExamRecord, hs?: PracticeState) => void)(fakeRec, makeState({ pdfExams: [fakeRec] }))
    })
    act(() => {
      ;(lastViewerProps().onRecordChange as (r: PdfExamRecord) => void)(fakeRec) // replaces existing record in prev.pdfExams via filter!
    })

    // Resolve initial get late -> replaces state (`setState(data)` normal alive branch).
    await act(async () => {
      resolveGet(makeState({ xp: 12, pdfExams: [fakeRec] }))
      await Promise.resolve()
    })
    await flush()

    // Viewer Back -> `handlePdfViewerBack` sets pdfOpenKey null (back to tab panel) and calls `loadLibrary()` (listExamLibrary called again!).
    const beforeList = r.listExamLibrary.mock.calls.length
    ;(lastViewerProps().onBack as () => void)()
    await flush()
    expect(screen.queryByTestId('mock-pdf-viewer')).toBeNull()
    expect(r.listExamLibrary.mock.calls.length).toBe(beforeList + 1)

    // Open review PDF row (Review label already checked) and verify history prop on viewer from mergedRecords for matching record:
    // Also exercise `readPdfBytesForRow` through captured `props.readPdfBytes`.
    goTab(en['tab.exams'])
    fireEvent.click(within(rowWrap('host:res.pdf')).getByRole('button', { name: en['pdf.resumeAction'] }))
    expect(screen.getByTestId('mock-pdf-viewer')).toBeTruthy()

    const readPdfBytes = lastViewerProps().readPdfBytes as (fn: string, storage: ExamStorageKind) => Promise<Uint8Array | null>

    // 1. storage host (skips idb first read) -> remote.readExamPdf returns `{ data }` (unwrapRemote direct response).
    r.readExamPdf.mockResolvedValueOnce({ data: PDF_BYTES })
    const fromHost = await readPdfBytes('host-file.pdf', 'host')
    expect(fromHost).toEqual(new Uint8Array(PDF_BYTES))

    // 2. storage indexeddb -> `readStoredPdfBytes` returns non-null bytes on first call (`stored !== null` true branch) -> remote.readExamPdf NOT called!
    const idbBytes = new Uint8Array([1, 2, 3])
    mocks.readStoredPdfBytes.mockResolvedValueOnce(idbBytes)
    const rCallsBefore = r.readExamPdf.mock.calls.length
    const fromIdb = await readPdfBytes('idb-stored.pdf', 'indexeddb')
    expect(fromIdb).toBe(idbBytes)
    expect(r.readExamPdf.mock.calls.length).toBe(rCallsBefore)

    // 3. storage indexeddb with `readStoredPdfBytes` returning null -> falls through to remote.readExamPdf returning `{ value: { data } }` (`value` envelope).
    mocks.readStoredPdfBytes.mockResolvedValueOnce(null)
    r.readExamPdf.mockResolvedValueOnce({ value: { data: [7, 8] } })
    const fromIdbFallback = await readPdfBytes('idb-missing-in-idb.pdf', 'indexeddb')
    expect(Array.from(fromIdbFallback ?? [])).toEqual([7, 8])

    // 4. remote.readExamPdf REJECTS -> `.catch(() => undefined)` -> payload undefined (`payload !== undefined` false) -> final `readStoredPdfBytes` fallback value returned!
    mocks.readStoredPdfBytes.mockReset().mockResolvedValueOnce(null).mockResolvedValueOnce(new Uint8Array([99])) // first null in idb block, second [99] at end!
    r.readExamPdf.mockRejectedValueOnce(new Error('host read rejected'))
    const finalFallback = await readPdfBytes('idb-host-down.pdf', 'indexeddb')
    expect(Array.from(finalFallback ?? [])).toEqual([99])

    // 5. `payload` defined (`{}`) but `payload.data === undefined` -> second `&&` operand false -> final fallback!
    mocks.readStoredPdfBytes.mockReset().mockResolvedValueOnce(null).mockResolvedValueOnce(null)
    r.readExamPdf.mockResolvedValueOnce({})
    const noDataRes = await readPdfBytes('storage-indexeddb-no-data.pdf', 'indexeddb')
    expect(noDataRes).toBeNull()

    // 6. `memoryCopy !== undefined` branch: upload a PDF first so `pdfBlobsInSession` has fileName bytes, then verify memoryCopy returned without store/host!
  })

  it('readPdfBytesForRow returns session-memory copy after upload without hitting store or host', async () => {
    const fileName = 'memory-cached.pdf'
    const r = makeRemote()
    r.uploadExamPdf.mockResolvedValueOnce({ state: makeState(), exam: makeSummary(`host:${fileName}`, { fileName }) })
    r.listExamLibrary.mockResolvedValue({
      exams: [makeSummary(`host:${fileName}`, { fileName })],
      sandboxAvailable: true,
      folderLabel: '',
    })
    mountView({ remote: r })
    await flush()

    const pdfInput = screen.getByLabelText(en['pdf.addPdf']) // hidden file input with aria-label pdf.addPdf (button has aria-hidden '+' text + 'Add PDF' so its name is also 'Add PDF' -> filter input!)
    expect(pdfInput.tagName).toBe('INPUT')
    const input = screen.getByRole('main').querySelector('input[type="file"]') as HTMLElement
    fireFiles(input, [{ name: fileName } as File])
    await flush()
    expect(r.uploadExamPdf).toHaveBeenCalled()

    // Open uploaded row's viewer (`row` key from listExamLibrary row -> `host:memory-cached.pdf`); readPdfBytes called for same `fileName` hits `memoryCopy !== undefined`!
    fireEvent.click(within(rowWrap(`host:${fileName}`)).getByRole('button', { name: en['pdf.startAction'] }))
    const readFn = lastViewerProps().readPdfBytes as (fn: string, st: ExamStorageKind) => Promise<Uint8Array | null>
    mocks.readStoredPdfBytes.mockClear()
    const res = await readFn(fileName, 'indexeddb')
    expect(res).toEqual(PDF_BYTES)
    expect(mocks.readStoredPdfBytes).not.toHaveBeenCalled()
    expect(r.readExamPdf).not.toHaveBeenCalled()
  })
})

describe('ExamPracticeView: Overview trend, weak topics, flashcards, grading and TSV export', () => {
  it('renders trend chart when >= 2 points and weakTopics categories, and covers hearts/filled HeartGlyph branches', async () => {
    const rec1 = makeRecord({
      key: 'host:t1.pdf',
      status: 'completed',
      lastResult: makeResult({ net: 10, completedAt: 10, category: 'IELTS' }),
      history: [{ completedAt: 10, correct: 5, wrong: 1, blank: 1, net: 4.5 }],
    })
    const rec2 = makeRecord({
      key: 'host:t2.pdf',
      status: 'completed',
      lastResult: makeResult({
        net: 8, completedAt: 20, category: 'YKS/AYT', wrongItems: [2], blankItems: [],
      }),
    })
    const r = makeRemote()
    r.get.mockResolvedValueOnce(makeState({ xp: 3, hearts: 2, dailyStreak: 4, pdfExams: [rec1, rec2] }))
    mountView({ remote: r })
    await flush()

    expect(screen.getByRole('img', { name: en['pdf.trendLabel'] })).toBeTruthy() // svg trend rendered (`trendScores.length >= 2` true)
    expect(screen.getByText(t('pdf.trendCaption', { from: '4.5', to: '8' }))).toBeTruthy()
    // Weak categories > 0 (`weakTopics.length > 0` true branch) with YKS/AYT and YKS/TYT or IELTS categories.
    expect(screen.getByText(en['pdf.catAyt'])).toBeTruthy()
  })

  it('renders trend empty state and no weakTopics when mergedRecords have no scores or mistakes', async () => {
    mountView() // default state has empty pdfExams and empty hostSummaries -> mergedRecords empty -> weakTopics 0, trend 0
    await flush()
    expect(screen.getByText(en['pdf.trendEmpty'])).toBeTruthy()
  })

  it('flashcards: shows empty copy variants (`empty.flashcards` vs `flashcards.caughtUp` and state undefined), shows answer, grades all three grades and handles remote shapes/errors', async () => {
    // Initial state undefined while get deferred -> flashcards tab `(state?.flashcards.length ?? 0) === 0` -> `empty.flashcards`, `dueCards` `(state?.flashcards ?? [])` fallback.
    let resolveGet!: (s: PracticeState) => void
    const rPending = makeRemote()
    rPending.get.mockImplementationOnce(() => new Promise(r => { resolveGet = r }))
    mountView({ remote: rPending })
    goTab(en['tab.flashcards'])
    expect(screen.getByText(en['empty.flashcards'])).toBeTruthy()
    // Add flashcard section pill list `(state?.flashcards.length ?? 0) > 0` false branch!
    expect((screen.getByRole('button', { name: en['save.card'] }) as HTMLButtonElement).disabled).toBe(true)

    // With flashcards all NOT due (future dueAt) -> `state.flashcards.length > 0` and `dueCards.length === 0` -> `flashcards.caughtUp` empty copy AND mini pill list rendered below add-card form!
    const futureCards = [
      makeCard('fc-future', { front: 'FutureCardFront', tags: ['onlyOneTag'], dueAt: Date.now() + 9_000_000 }),
      makeCard('fc-future-2', { front: 'FutureTwo', tags: [], dueAt: Date.now() + 12_000_000 }), // tags empty -> slice(0,2).join(', ') = ''
    ]
    resolveGet(makeState({ flashcards: futureCards, hearts: 5 }))
    await flush()
    // Note `activeTab` is already flashcards so Flashcards panel active.
    expect(screen.getByText(en['flashcards.caughtUp'])).toBeTruthy()
    expect(screen.getByText('FutureCardFront')).toBeTruthy()

    // Also test `state.flashcards` empty [] with state defined -> `(state?.flashcards.length ?? 0) > 0` false while `state` defined.
    cleanup()
    const rNoCards = makeRemote()
    rNoCards.get.mockResolvedValueOnce(makeState({ flashcards: [] }))
    mountView({ remote: rNoCards })
    await flush()
    goTab(en['tab.flashcards'])
    expect(screen.getByText(en['empty.flashcards'])).toBeTruthy()

    // Due cards present (3 due cards) -> `activeDueCard !== undefined` true, `card.count` text, showBack flow, grade `again` (state update), `hard` (null response), `good` (reject).
    cleanup()
    const dueCards = [
      makeCard('due-1', { front: 'Due Card One', dueAt: Date.now() - 1000 }),
      makeCard('due-2', { front: 'Due Card Two', dueAt: Date.now() - 2000 }),
    ]
    const rDue = makeRemote()
    rDue.get.mockResolvedValueOnce(makeState({ flashcards: dueCards }))
    mountView({ remote: rDue })
    await flush()
    goTab(en['tab.flashcards'])

    expect(screen.getByText(t('card.count', { current: 1, total: 2 }))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en['show.answer'] }))
    expect(screen.getByText((_, node) => node?.textContent === `${en.back}: ${dueCards[0]?.back ?? ''}`)).toBeTruthy()

    // Grade 'again' -> remote.reviewFlashcard resolves new state with remaining due cards (`data !== undefined` true).
    rDue.reviewFlashcard.mockResolvedValueOnce({ ok: true, value: makeState({ flashcards: dueCards }) })
    fireEvent.click(screen.getByRole('button', { name: en['grade.again'] }))
    await flush()
    expect(rDue.reviewFlashcard).toHaveBeenCalledWith(expect.objectContaining({ cardId: 'due-1', grade: 'again' }))
    expect(screen.getByText(t('card.count', { current: 2, total: 2 }))).toBeTruthy() // cardIndex advanced to 1 (dueCards length 2)

    // Grade 'hard' -> remote returns `undefined` (`data !== undefined` false -> does NOT setState).
    fireEvent.click(screen.getByRole('button', { name: en['show.answer'] }))
    rDue.reviewFlashcard.mockResolvedValueOnce(undefined)
    fireEvent.click(screen.getByRole('button', { name: en['grade.hard'] }))
    await flush()
    expect(screen.getByText(t('card.count', { current: 1, total: 2 }))).toBeTruthy() // cardIndex wrapped from 1 to 0 (`(index + 1) % 2`)

    // Grade 'good' -> remote rejects -> `.catch` sets error.save notice (`noticeKind === 'error'`).
    fireEvent.click(screen.getByRole('button', { name: en['show.answer'] }))
    rDue.reviewFlashcard.mockRejectedValueOnce(new Error('review net error'))
    fireEvent.click(screen.getByRole('button', { name: en['grade.good'] }))
    await flush()
    expect(noticeText()).toBe(en['error.save'])

    // Overview review CTA `start.flashcards` (`reviewDueCards`) resets cardIndex & showBack and switches tab to flashcards.
    goTab(en['tab.overview'])
    fireEvent.click(screen.getByRole('button', { name: en['start.flashcards'] }))
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('study-practice-tab-flashcards')
  })

  it('exportTsv covers empty cards, non-empty cards with createObjectURL, and missing createObjectURL', async () => {
    const r = makeRemote()
    r.get.mockResolvedValueOnce(makeState({ flashcards: [makeCard('tsv-1', { front: 'Term\tWith\tTabs', back: 'Meaning' })] }))
    mountView({ remote: r })
    await flush()

    const createMock = URL.createObjectURL as ReturnType<typeof vi.fn>
    const revokeMock = URL.revokeObjectURL as ReturnType<typeof vi.fn>
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    // Non-empty flashcards -> blob created, anchor clicked & revoked, noticeText set to '' (no status role).
    fireEvent.click(screen.getByRole('button', { name: en['export.tsv'] }))
    await flush()
    expect(createMock).toHaveBeenCalledTimes(1)
    expect(revokeMock).toHaveBeenCalledWith('blob:practice-tsv')
    expect(anchorClick).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('status')).toBeNull()

    // `typeof URL.createObjectURL !== 'function'` branch (`cards.length > 0` reached, then returns early).
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: undefined })
    fireEvent.click(screen.getByRole('button', { name: en['export.tsv'] }))
    await flush()
    expect(screen.queryByRole('status')).toBeNull()
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createMock })

    // Empty cards -> `tsv.empty` notice (`noticeKind` info).
    cleanup()
    const rEmpty = makeRemote() // flashcards []
    mountView({ remote: rEmpty })
    await flush()
    fireEvent.click(screen.getByRole('button', { name: en['export.tsv'] }))
    await flush()
    expect(noticeText()).toBe(en['tsv.empty'])

    // state undefined -> `state?.flashcards ?? []` in exportTsv (`cards = []`) -> also `tsv.empty`.
    cleanup()
    const rPend = makeRemote()
    rPend.get.mockImplementationOnce(() => new Promise(() => {}))
    mountView({ remote: rPend })
    fireEvent.click(screen.getByRole('button', { name: en['export.tsv'] }))
    expect(noticeText()).toBe(en['tsv.empty'])
  })

  it('saveFlashcard guards empty front/back via direct handlers, sends trimmed fields & max 12 tags, and handles success/null/throw', async () => {
    const r = makeRemote()
    r.get.mockResolvedValueOnce(makeState({ flashcards: [makeCard('fc-existing')] }))
    mountView({ remote: r })
    await flush()
    goTab(en['tab.flashcards'])

    const frontInput = screen.getByLabelText(en.front) as HTMLInputElement
    const backInput = screen.getByLabelText(en.back) as HTMLInputElement
    const tagsInput = screen.getByLabelText(en.tags) as HTMLInputElement
    const saveBtn = screen.getByRole('button', { name: en['save.card'] })

    // Direct click handler bypassing disabled button to hit guards:
    // Only back filled -> `!cleanFront` true.
    fireEvent.change(backInput, { target: { value: 'Back text' } })
    act(() => invokeOnClick(saveBtn))
    expect(r.saveFlashcard).not.toHaveBeenCalled()

    // Front filled -> cleanFront truthy (`!cleanFront` false), back `'   '` trims to empty (`!cleanBack` true).
    fireEvent.change(frontInput, { target: { value: ' Front text ' } })
    fireEvent.change(backInput, { target: { value: '   ' } })
    act(() => invokeOnClick(saveBtn))
    expect(r.saveFlashcard).not.toHaveBeenCalled()

    // Both non-empty + 14 tags -> slice(0, 12) -> 12 tags (`filter(Boolean)` also filters empty tags from consecutive commas).
    fireEvent.change(backInput, { target: { value: ' Back value ' } })
    const manyTags = ['t1', '', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10', 't11', 't12', 't13', 't14']
    fireEvent.change(tagsInput, { target: { value: manyTags.join(', ') } })
    r.saveFlashcard.mockResolvedValueOnce(makeState({ flashcards: [makeCard('new-c', { front: 'Front text', back: 'Back value' })] }))
    fireEvent.click(saveBtn)
    await flush()
    const payload = r.saveFlashcard.mock.calls[0]?.[0] as { front: string; back: string; tags: string[] }
    expect(payload.front).toBe('Front text')
    expect(payload.back).toBe('Back value')
    expect(payload.tags.length).toBe(12)
    expect(frontInput.value).toBe('') // inputs reset on success
    expect(screen.getAllByText('Front text').length).toBeGreaterThan(0) // mini list / due card shows saved flashcard front

    // `data === undefined` path (`saveFlashcard` resolves `null` — covers unwrapRemote `response === null` true) -> `error.save` notice.
    fireEvent.change(frontInput, { target: { value: 'F2' } })
    fireEvent.change(backInput, { target: { value: 'B2' } })
    r.saveFlashcard.mockResolvedValueOnce(null)
    fireEvent.click(saveBtn)
    await flush()
    expect(noticeText()).toBe(en['error.save'])

    // Reject path (`.catch`) -> `error.save`.
    r.saveFlashcard.mockRejectedValueOnce(new Error('save rejected'))
    fireEvent.click(saveBtn)
    await flush()
    expect(noticeText()).toBe(en['error.save'])

    // Notice cleared on subsequent successful save (`noticeText` set to '' -> `noticeText !== ''` false in JSX).
    r.saveFlashcard.mockResolvedValueOnce(makeState())
    fireEvent.click(saveBtn)
    await flush()
    expect(screen.queryByRole('status')).toBeNull()
  })
})

function invokeOnClick(node: Element): void {
  const key = Object.keys(node).find(k => k.startsWith('__reactProps$'))
  const table = node as never as Record<string, Record<string, (() => void) | undefined>>
  const fn = key === undefined ? undefined : table[key]?.onClick
  if (fn !== undefined) fn()
}

function pdfInputEl(): HTMLInputElement {
  return document.querySelector('input[type="file"][accept="application/pdf,.pdf"]') as HTMLInputElement
}

function jsonInputEl(): HTMLInputElement {
  return document.querySelector('input[type="file"][accept="application/json,.json"]') as HTMLInputElement
}

function fakeJsonFile(name: string, raw: string | undefined, useTextMethod: boolean): File {
  if (useTextMethod) {
    return {
      name,
      text: async () => raw ?? '',
    } as never as File
  }
  const enc = new TextEncoder().encode(raw ?? '')
  const buffer = enc.buffer.slice(enc.byteOffset, enc.byteOffset + enc.byteLength)
  return {
    name,
    text: undefined,
    arrayBuffer: async () => buffer,
  } as never as File
}

describe('ExamPracticeView: Add PDF button, PDF upload flow and IndexedDB fallback', () => {
  it('handles null/undefined/empty file lists and clicks Add PDF buttons via refs', async () => {
    const inputClickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
    mountView()
    await flush()

    // Click `Add PDF` button on Overview -> `pdfInputRef.current?.click()` called!
    const addBtns = screen.getAllByRole('button', { name: en['pdf.addPdf'] })
    fireEvent.click(addBtns[0] as HTMLElement)
    expect(inputClickSpy).toHaveBeenCalled()

    goTab(en['tab.exams'])
    const addBtnsExams = screen.getAllByRole('button', { name: en['pdf.addPdf'] })
    fireEvent.click(addBtnsExams[0] as HTMLElement)

    // Direct file list shapes via input onChange.
    const input = pdfInputEl()
    fireFiles(input, null) // files === null true branch
    fireFiles(input, undefined) // files === null false, files === undefined true branch
    fireFiles(input, []) // list.length === 0 branch
    await flush()
  })

  it('upload failures only (read throw, non-.pdf name, invalid PDF magic) -> error notice and anySessionOnly/anyFailed summary branches', async () => {
    const r = makeRemote()
    mountView({ remote: r })
    await flush()

    mocks.readBrowserFileBytes
      .mockRejectedValueOnce(new Error('disk read failed')) // file 0 catch -> anyFailed true, continue
      .mockResolvedValueOnce(PDF_BYTES) // file 1 'notes.txt' -> `!pdfName` true (pdfName lowercase check) -> continue
      .mockResolvedValueOnce(new Uint8Array(20)) // file 2 'magic.pdf' -> pdfName true, looksLikePdfBytes false -> continue
    fireFiles(pdfInputEl(), [{ name: 'broken.pdf' }, { name: 'notes.txt' }, { name: 'magic.pdf' }])
    await flush()

    expect(noticeText()).toBe(en['pdf.uploadError']) // `if (anyFailed)` branch with `noticeKind` error (`anyFailed && !anySaved`)
    expect(r.uploadExamPdf).not.toHaveBeenCalled()
  })

  it('mixed upload failure + Host successes (state present, state missing, value envelope) -> savedOnHost paths and notice summary `anyFailed` + `anySaved`', async () => {
    const r = makeRemote()
    r.listExamLibrary.mockResolvedValue({ exams: [], sandboxAvailable: true, folderLabel: '/ex' })
    r.uploadExamPdf
      .mockResolvedValueOnce({ state: makeState({ xp: 21 }), exam: makeSummary('host:ok1.pdf', { title: 'ok1.pdf' }) }) // `payload.state !== undefined` true -> setState
      .mockResolvedValueOnce({ ok: true, value: { exam: makeSummary('host:ok2.pdf', { title: 'ok2.pdf' }) } }) // value envelope, `payload.state` undefined -> state check false branch!
    mountView({ remote: r })
    await flush()

    mocks.readBrowserFileBytes.mockImplementation(async (f: { name: string }) =>
      f.name === 'bad.txt' ? new Uint8Array(10) : PDF_BYTES) // `.txt` rejected by !pdfName anyway; bytes fine
    r.uploadExamPdf.mockClear()
    fireFiles(pdfInputEl(), [{ name: 'bad.txt' }, { name: 'ok1.pdf' }, { name: 'ok2.pdf' }])
    await flush()

    expect(r.uploadExamPdf).toHaveBeenCalledTimes(2)
    expect(noticeText()).toBe(en['pdf.uploadError']) // `anyFailed` true while `anySaved` true (`anyFailed && !anySaved` false, `if (anyFailed)` still first!)
    expect(r.listExamLibrary.mock.calls.length).toBeGreaterThanOrEqual(3) // initial loadLibrary + two Host-saved loadLibrary calls
  })

  it('IndexedDB fallback uploads cover name collision, saveStoredPdf true/false, savePdfExamProgress catch, and uploadedNotice/sessionOnlyNotice', async () => {
    const r = makeRemote()
    r.listExamLibrary.mockResolvedValue({
      exams: [makeSummary('host:dup.pdf', { fileName: 'dup.pdf', title: 'Host Dup PDF' })], // `taken` already contains 'dup.pdf'
      sandboxAvailable: true,
      folderLabel: '',
    })
    mocks.listStoredPdfMetas.mockResolvedValue([meta('existing-meta.pdf')])
    // Host upload: 1st rejects, 2nd returns `{ state }` without `exam` (`payload.exam !== undefined` false), 3rd returns `undefined` (`payload !== undefined` false).
    r.uploadExamPdf
      .mockRejectedValueOnce(new Error('host upload down'))
      .mockResolvedValueOnce({ state: makeState() })
      .mockResolvedValueOnce(undefined)
    r.savePdfExamProgress.mockRejectedValue(new Error('progress mirror fail')) // `.catch(() => undefined)` callback runs!

    mountView({ remote: r })
    await flush()

    // First two valid PDFs fallback: first `saveStoredPdf` returns false (`anySessionOnly` true), second returns true (`!savedInIdb` false).
    mocks.saveStoredPdf.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    fireFiles(pdfInputEl(), [{ name: 'dup.pdf' }, { name: 'second.pdf' }])
    await flush()

    // Target names: `'dup.pdf'` collides with hostSummaries -> `'dup-2.pdf'`; `'second.pdf'` unclaimed -> `'second.pdf'`.
    expect(mocks.saveStoredPdf).toHaveBeenCalledTimes(2)
    expect(mocks.cachePdfRecord).toHaveBeenCalledWith(expect.objectContaining({
      key: 'idb:dup-2.pdf', fileName: 'dup-2.pdf', origin: 'indexeddb', status: 'not-started',
    }))
    expect(mocks.cachePdfRecord).toHaveBeenCalledWith(expect.objectContaining({
      key: 'idb:second.pdf', fileName: 'second.pdf',
    }))
    expect(noticeText()).toBe(en['pdf.sessionOnlyNotice']) // `anyFailed` false, `anySessionOnly` true -> sessionOnlyNotice branch!
    expect(screen.getByText('dup-2.pdf')).toBeTruthy() // idbMetas updated -> row added!

    // Third PDF fallback also Host-fails with `uploadExamPdf` resolving undefined and `saveStoredPdf` true -> allSaved without anySessionOnly? anySessionOnly already true from before; use fresh test for `uploadedNotice`!
    cleanup()
    const r2 = makeRemote()
    r2.uploadExamPdf.mockRejectedValue(new Error('always fallback')) // all fallback, `!pdfName` false & `looksLikePdfBytes` true!
    mountView({ remote: r2 })
    await flush()
    fireFiles(pdfInputEl(), [{ name: 'clean.pdf' }])
    await flush()
    expect(noticeText()).toBe(en['pdf.uploadedNotice']) // `anyFailed` false, `anySessionOnly` false, `anySaved` true (`else if (anySaved)` branch!)

    // Uppercase `.PDF` extension (`file.name.toLowerCase().endsWith('.pdf')` passes for `.PDF`)!
    cleanup()
    const r3 = makeRemote()
    r3.uploadExamPdf.mockResolvedValue({ state: makeState(), exam: makeSummary('host:UPPER.pdf', { fileName: 'UPPER.pdf' }) })
    r3.listExamLibrary.mockResolvedValue({ exams: [], sandboxAvailable: true, folderLabel: '' })
    mountView({ remote: r3 })
    await flush()
    fireFiles(pdfInputEl(), [{ name: 'UPPER.PDF' }])
    await flush()
    expect(r3.uploadExamPdf).toHaveBeenCalledWith(expect.objectContaining({ fileName: 'UPPER.PDF' }))
    expect(noticeText()).toBe(en['pdf.uploadedNotice'])
  })
})


describe('ExamPracticeView: JSON import inside Advanced disclosure', () => {
  it('clicks import ref, ignores missing files, reads via text() or arrayBuffer(), and covers parse/save errors and success', async () => {
    const inputClickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
    const r = makeRemote()
    const packA = makePack('import-pack-a', [makeQuestion('qa-1')], { durationSeconds: 120, questionTimeSeconds: 45 })
    const packB = makePack('import-pack-b', [makeQuestion('qb-1')], { durationSeconds: 200, questionTimeSeconds: 60, mode: 'class' })
    const packC = makePack('import-pack-c', [makeQuestion('qc-1')])
    r.saveExam
      .mockResolvedValueOnce({ ok: true, value: makeState({ exams: [packA] }) }) // value envelope -> nextState defined
      .mockResolvedValueOnce(makeState({ exams: [packA, packB] })) // direct state -> nextState defined
      .mockResolvedValueOnce({ ok: false }) // record.ok === false -> unwrapRemote undefined -> error.import
      .mockRejectedValueOnce(new Error('saveExam network fail')) // catch -> error.read

    mountView({ remote: r })
    await flush()
    goTab(en['tab.exams'])
    expect(jsonInputEl()).toBeTruthy()

    // Click visible Import button -> `jsonInputRef.current?.click()` runs (`current` non-null).
    fireEvent.click(screen.getByRole('button', { name: en['import'] }))
    expect(inputClickSpy).toHaveBeenCalled()

    // `files` has no [0] (`files?.[0]` undefined -> `file === undefined` true return).
    fireFiles(jsonInputEl(), [])
    await flush()
    expect(r.saveExam).not.toHaveBeenCalled()

    // 1. Valid JSON via `file.text()` + `{ ok: true, value }` envelope -> `loaded` notice; switch tab right after dispatching so `jsonInputRef.current` becomes null before promise settles!
    fireFiles(jsonInputEl(), [fakeJsonFile('pack-a.json', JSON.stringify(packA), true)])
    goTab(en['tab.overview']) // input unmounts -> jsonInputRef.current === null at end of importExam!
    await flush()
    expect(noticeText()).toBe(en['loaded'])
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('study-practice-tab-exams') // setTab('exams') ran!
    expect(r.saveExam).toHaveBeenCalledTimes(1)

    // 2. Valid JSON via `file.arrayBuffer()` fallback (`typeof file.text !== 'function'`) -> saveExam direct state -> `loaded`.
    goTab(en['tab.exams'])
    fireFiles(jsonInputEl(), [fakeJsonFile('pack-b.json', JSON.stringify(packB), false)])
    await flush()
    expect(noticeText()).toBe(en['loaded'])
    expect(noticeText()).toBe(t('loaded'))
    expect(r.saveExam).toHaveBeenCalledTimes(2)
    expect(screen.getByText(packA.title)).toBeTruthy() // state.exams custom packs merged into Exams library rows!

    // 3. Invalid pack shape (valid JSON, `parseExamPack` undefined) -> `error.import`, `saveExam` NOT called.
    fireFiles(jsonInputEl(), [fakeJsonFile('invalid-pack.json', JSON.stringify({ id: 'only-id' }), true)])
    await flush()
    expect(noticeText()).toBe(en['error.import'])
    expect(r.saveExam).toHaveBeenCalledTimes(2)

    // 4. Malformed JSON syntax (`JSON.parse` throws) -> `catch` -> `error.read`.
    fireFiles(jsonInputEl(), [fakeJsonFile('syntax-broken.json', '{broken json', true)])
    await flush()
    expect(noticeText()).toBe(en['error.read'])

    // 5. `saveExam` resolves `{ ok: false }` -> `nextState === undefined` -> `error.import` and `jsonInputRef.current.value = ''` runs after branch!
    fireFiles(jsonInputEl(), [fakeJsonFile('pack-c.json', JSON.stringify(packC), true)])
    await flush()
    expect(noticeText()).toBe(en['error.import'])

    // 6. `saveExam` rejects -> `catch` -> `error.read`.
    fireFiles(jsonInputEl(), [fakeJsonFile('pack-c.json', JSON.stringify(packC), true)])
    await flush()
    expect(noticeText()).toBe(en['error.read'])
  })
})

describe('ExamPracticeView: row metadata editing and confirmed deletion', () => {
  it('toggles edit panel open/closed, cancels, and saves metadata for host and indexeddb rows covering spreads, history and remote results', async () => {
    const s1 = makeSummary('host:e1.pdf', {
      title: 'Original One', fileName: 'e1.pdf', status: 'in-progress',
      config: makeConfig(), progress: makeProgress(), lastResult: makeResult(),
    })
    const s2 = makeSummary('host:e2.pdf', { title: 'Original Two', fileName: 'e2.pdf', status: 'not-started' })
    const r = makeRemote()
    r.get.mockResolvedValueOnce(makeState({
      pdfExams: [
        makeRecord({
          key: 'host:e1.pdf',
          title: 'Original One',
          progress: makeProgress(),
          history: [{ completedAt: 9, correct: 5, wrong: 2, blank: 1, net: 3.8 }],
        }),
        makeRecord({ key: 'host:e2.pdf', title: 'Original Two', lastResult: undefined }), // no history -> priorHistory undefined!
      ],
    }))
    r.listExamLibrary.mockResolvedValueOnce({ exams: [s1, s2], sandboxAvailable: true, folderLabel: '' })
    mocks.listStoredPdfMetas.mockResolvedValueOnce([meta('idb-edit.pdf'), meta('idb-other.pdf')])
    r.updateExamMetadata
      .mockResolvedValueOnce(makeState({ xp: 88 })) // nextState defined -> setState
      .mockResolvedValueOnce(undefined) // nextState undefined -> skip setState
      .mockRejectedValueOnce(new Error('metadata reject')) // `.catch(() => undefined)` -> response undefined

    mountView({ remote: r })
    await flush()

    // Start edit on s1 (`editingKey` initially undefined -> prev !== row.key -> sets key).
    const row1Edit = (): HTMLElement => within(rowWrap('host:e1.pdf')).getByRole('button', { name: en['pdf.editAction'] })
    fireEvent.click(row1Edit())
    expect(screen.getByLabelText(en['pdf.metaTitle'])).toBeTruthy()

    // Click Edit on s1 AGAIN -> `prev === row.key` true branch closes panel!
    fireEvent.click(row1Edit())
    expect(screen.queryByLabelText(en['pdf.metaTitle'])).toBeNull()

    // Click Edit on s1, switch to Edit on s2? No — first edit s1 with whitespace-only title (`cleanTitle` falls back `row.title` via `||`):
    fireEvent.click(row1Edit())
    const titleInput = screen.getByLabelText(en['pdf.metaTitle'])
    const catSelect = screen.getByLabelText(en['pdf.metaCategory'])
    fireEvent.change(titleInput, { target: { value: '   ' } }) // trim -> '' -> `|| row.title` fallback branch!
    fireEvent.change(catSelect, { target: { value: 'IELTS' } })
    fireEvent.click(screen.getByRole('button', { name: en['pdf.saveMeta'] }))
    await flush()
    expect(r.updateExamMetadata).toHaveBeenCalledWith(expect.objectContaining({ key: 'host:e1.pdf', title: 'Original One', category: 'IELTS' }))

    // Edit host row s2 (row.storage !== 'indexeddb' false branch on `row.storage === 'indexeddb'`), clean title long (>160 chars -> slice(0,160)) and Cancel button:
    fireEvent.click(within(rowWrap('host:e2.pdf')).getByRole('button', { name: en['pdf.editAction'] }))
    fireEvent.change(screen.getByLabelText(en['pdf.metaTitle']), { target: { value: 'X'.repeat(170) } })
    fireEvent.click(screen.getByRole('button', { name: en['pdf.cancel'] }))
    expect(screen.queryByLabelText(en['pdf.metaTitle'])).toBeNull()

    // Click Edit s2 then click PDF primary Start on s2? (`runRowPrimary` calls `setEditingKey(undefined); setConfirmKey(undefined)`!) -> covers runRowPrimary clearing edit/confirm states!
    fireEvent.click(within(rowWrap('host:e2.pdf')).getByRole('button', { name: en['pdf.editAction'] }))
    expect(screen.getByLabelText(en['pdf.metaTitle'])).toBeTruthy()
    fireEvent.click(within(rowWrap('host:e2.pdf')).getByRole('button', { name: en['pdf.startAction'] }))
    expect(screen.getByTestId('mock-pdf-viewer')).toBeTruthy()
    expect(screen.queryByLabelText(en['pdf.metaTitle'])).toBeNull()

    // Switch tabs closes pdf viewer (`switchTab` sets pdfOpenKey null). Go to exams tab and open indexeddb PDF row edit.
    goTab(en['tab.exams'])
    expect(screen.queryByTestId('mock-pdf-viewer')).toBeNull()
    const idbKey = indexedDbPdfKey('idb-edit.pdf')
    expect(rowWrap(idbKey)).toBeTruthy()
    fireEvent.click(within(rowWrap(idbKey)).getByRole('button', { name: en['pdf.editAction'] }))
    fireEvent.change(screen.getByLabelText(en['pdf.metaTitle']), { target: { value: 'Updated IndexedDB Title' } })
    fireEvent.change(screen.getByLabelText(en['pdf.metaCategory']), { target: { value: 'YKS/AYT' } })
    fireEvent.click(screen.getByRole('button', { name: en['pdf.saveMeta'] }))
    await flush()
    // `row.storage === 'indexeddb'` true branch -> idbMetas mapped (2 items so match true & false), cleanTitle non-fallback!
    expect(within(rowWrap(idbKey)).getByText('Updated IndexedDB Title')).toBeTruthy()

    // Now Edit an indexeddb row and trigger reject on `updateExamMetadata` (rejects caught inside saveMetadata -> `.catch` branch):
    fireEvent.click(within(rowWrap(indexedDbPdfKey('idb-other.pdf'))).getByRole('button', { name: en['pdf.editAction'] }))
    fireEvent.click(screen.getByRole('button', { name: en['pdf.saveMeta'] }))
    await flush()
    expect(screen.queryByLabelText(en['pdf.metaTitle'])).toBeNull()
  })

  it('localRecordFromRow includes lastResult and progress/optional absence (covers conditional spread branches)', async () => {
    const completedRow = makeSummary('host:comp-meta.pdf', {
      fileName: 'comp-meta.pdf', status: 'completed', lastResult: makeResult(), config: makeConfig(),
    })
    const plainRow = makeSummary('host:plain-meta.pdf', {
      fileName: 'plain-meta.pdf', status: 'not-started',
    })
    const r = makeRemote()
    r.listExamLibrary.mockResolvedValueOnce({ exams: [completedRow, plainRow], sandboxAvailable: true, folderLabel: '' })
    // Prior history from localRecords cache (mergePdfExamRecords merges cached records into mergedRecords):
    mocks.listCachedPdfRecords.mockResolvedValueOnce([makeRecord({
      key: 'host:comp-meta.pdf', title: completedRow.title, history: [{ completedAt: 1, correct: 3, wrong: 1, blank: 0, net: 2.2 }],
    })])
    mountView({ remote: r })
    await flush()

    // Open PDF then Back to clear viewer cleanly; also test BeginEditMetadata when confirmKey is open -> `setConfirmKey(undefined)` in beginEditMetadata!
    const wrapC = rowWrap('host:comp-meta.pdf')
    fireEvent.click(within(wrapC).getByRole('button', { name: en['pdf.deleteAction'] }))
    expect(screen.getByText(t('pdf.deleteConfirmTitle', { title: completedRow.title }))).toBeTruthy()
    fireEvent.click(within(wrapC).getByRole('button', { name: en['pdf.editAction'] })) // setConfirmKey(undefined) + sets editingKey!
    expect(screen.queryByText(t('pdf.deleteConfirmTitle', { title: completedRow.title }))).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: en['pdf.saveMeta'] }))
    await flush()
    expect(r.updateExamMetadata).toHaveBeenCalledWith(expect.objectContaining({ key: 'host:comp-meta.pdf' }))

    // Edit plainRow too -> config undefined, progress undefined, lastResult undefined, history undefined spreads false!
    fireEvent.click(within(rowWrap('host:plain-meta.pdf')).getByRole('button', { name: en['pdf.editAction'] }))
    fireEvent.click(screen.getByRole('button', { name: en['pdf.saveMeta'] }))
    await flush()
    expect(r.updateExamMetadata).toHaveBeenCalledWith(expect.objectContaining({ key: 'host:plain-meta.pdf' }))
  })

  it('delete confirmation toggles, cancel, host failure, reject on host, local/IDB success, host success, and state undefined paths', async () => {
    const hOk = makeSummary('host:del-ok.pdf', { fileName: 'del-ok.pdf', title: 'Host Del Ok' })
    const hNoResp = makeSummary('host:del-null.pdf', { fileName: 'del-null.pdf', title: 'Host Del Null' })
    const hReject = makeSummary('host:del-rej.pdf', { fileName: 'del-rej.pdf', title: 'Host Del Reject' })
    const weirdStorageKey = makeSummary('weird-non-host-key', {
      fileName: 'weird-key.pdf', title: 'Weird Storage Key', storage: 'host', key: 'weird-non-host-key',
    }) // `row.storage === 'host'` true & `startsWith('host:')` false!
    const r = makeRemote()
    r.listExamLibrary.mockResolvedValueOnce({
      exams: [hOk, hNoResp, hReject, weirdStorageKey],
      sandboxAvailable: true,
      folderLabel: '',
    })
    r.deleteExamFile
      .mockResolvedValueOnce(undefined) // hOk attempt 1 -> nextState undefined -> hostDeleted false -> !hostDeleted error branch!
      .mockRejectedValueOnce(new Error('del network error')) // hReject (host file) catch -> hostDeleted = !isHostFile = false -> error!
      .mockResolvedValueOnce(makeState({ pdfExams: [makeRecord({ key: 'other-keep' })] })) // nextState defined -> hostDeleted true, hostNext defined
      .mockResolvedValueOnce({ ok: true, value: undefined }) // `record.value !== undefined` false in unwrapRemote -> returns response (`{ok:true, value:undefined}` is an object without ok:false -> unwrapRemote returns response itself!). Let's make `unwrapRemote` return undefined via `{ ok: false }` or `null`:
    // Use `null` (response === null branch inside unwrapRemote!) for 4th call (weirdStorageKey: isHostFile false -> initial hostDeleted true -> stays true!):
    r.deleteExamFile.mockReset()
      .mockResolvedValueOnce(undefined) // 1. hOk -> hostDeleted stays false -> error notice!
      .mockRejectedValueOnce(new Error('del network error')) // 2. hReject -> catch sets hostDeleted false -> error notice!
      .mockResolvedValueOnce({ ok: false }) // 3. weirdStorageKey -> nextState undefined, initial hostDeleted true -> proceeds with hostNext undefined! Also row.storage === 'host' -> `row.storage !== 'indexeddb'` true on filter.
      .mockResolvedValueOnce({ ok: false }) // 4. idb:del-idb -> catch? No, idb deleteExamFile rejects on 5th! Let's wire explicit sequence per button instead of order-shared assumptions:
    const delCounts = new Map<string, number>()
    r.deleteExamFile.mockReset().mockImplementation(async (args: { key: string }) => {
      const k = args.key
      const n = (delCounts.get(k) ?? 0) + 1
      delCounts.set(k, n)
      if (k === 'host:del-ok.pdf' && n === 1) return undefined
      if (k === 'host:del-rej.pdf') throw new Error('network')
      if (k === 'host:del-null.pdf') return null // unwrapRemote(null) -> response === null true branch -> nextState undefined
      if (k === 'host:host-with-data.pdf') return { ok: true, value: makeState({ pdfExams: [makeRecord({ key: 'other-keep' })] }) }
      if (k === indexedDbPdfKey('del-idb-reject.pdf')) throw new Error('idb del reject') // catch on non-host row -> hostDeleted = !isHostFile = true!
      return { ok: false }
    })

    mocks.listStoredPdfMetas.mockResolvedValueOnce([meta('del-idb.pdf'), meta('del-idb-reject.pdf'), meta('del-idb-null.pdf')])

    mountView({ remote: r })
    await flush()

    // Toggle confirm box on hNoResp twice (open then click deleteAction again -> `prev === row.key ? undefined : row.key` true branch!), then open & Cancel!
    const delBtn = (key: string): HTMLElement => within(rowWrap(key)).getByRole('button', { name: en['pdf.deleteAction'] })
    fireEvent.click(delBtn('host:del-null.pdf'))
    expect(screen.getByText(t('pdf.deleteConfirmTitle', { title: hNoResp.title }))).toBeTruthy()
    fireEvent.click(delBtn('host:del-null.pdf'))
    expect(screen.queryByText(t('pdf.deleteConfirmTitle', { title: hNoResp.title }))).toBeNull()
    fireEvent.click(delBtn('host:del-null.pdf'))
    fireEvent.click(within(rowWrap('host:del-null.pdf')).getAllByRole('button', { name: en['pdf.cancel'] })[0] as HTMLElement)
    expect(screen.queryByText(t('pdf.deleteConfirmTitle', { title: hNoResp.title }))).toBeNull()

    // 1. Host delete `!hostDeleted` failure (`deleteExamFile` returns undefined) -> `error.save` notice, row still in list!
    fireEvent.click(delBtn('host:del-ok.pdf'))
    fireEvent.click(within(rowWrap('host:del-ok.pdf')).getByRole('button', { name: en['pdf.confirmDelete'] }))
    await flush()
    expect(noticeText()).toBe(en['error.save'])
    expect(rowWrap('host:del-ok.pdf')).toBeTruthy()

    // 2. Host delete rejects (`catch` sets `hostDeleted = !isHostFile = false`) -> error notice!
    fireEvent.click(delBtn('host:del-rej.pdf'))
    fireEvent.click(within(rowWrap('host:del-rej.pdf')).getByRole('button', { name: en['pdf.confirmDelete'] }))
    await flush()
    expect(noticeText()).toBe(en['error.save'])

    // 3. Weird key (`row.storage === 'host'` true, `startsWith('host:')` false -> isHostFile false -> hostDeleted true initially!) & `{ ok: false }` response -> proceeds, `hostNext === undefined` so `setState(hostNext)` skipped -> `pdf.deletedNotice`!
    fireEvent.click(delBtn('weird-non-host-key'))
    fireEvent.click(within(rowWrap('weird-non-host-key')).getByRole('button', { name: en['pdf.confirmDelete'] }))
    await flush()
    expect(noticeText()).toBe(en['pdf.deletedNotice'])
    expect(screen.queryByRole('button', { name: en['pdf.confirmDelete'] })).toBeNull()

    // 4. IDB rows: delete two indexeddb rows (`row.storage === 'indexeddb'` true in `row.storage !== 'indexeddb'` filter AND `item.fileName !== row.fileName` true/false over 3 idbMetas)!
    for (const nm of ['del-idb-reject.pdf', 'del-idb.pdf']) {
      const key = indexedDbPdfKey(nm)
      fireEvent.click(delBtn(key))
      fireEvent.click(within(rowWrap(key)).getByRole('button', { name: en['pdf.confirmDelete'] }))
      await flush()
      expect(noticeText()).toBe(en['pdf.deletedNotice'])
    }
    expect(mocks.deleteStoredPdf).toHaveBeenCalledWith('del-idb.pdf')
    expect(mocks.deleteCachedPdfRecord).toHaveBeenCalled()

    // 5. Delete `host:host-with-data.pdf`? Not in list — use hNoResp for nextState defined: override handler temporarily for hNoResp to return state with `pdfExams` non-empty -> covers `prev.pdfExams` both branches!
    r.deleteExamFile.mockImplementationOnce(async () => ({ ok: true, value: makeState({ pdfExams: [makeRecord({ key: 'host:del-null.pdf' })] }) }))
    fireEvent.click(delBtn('host:del-null.pdf'))
    fireEvent.click(within(rowWrap('host:del-null.pdf')).getByRole('button', { name: en['pdf.confirmDelete'] }))
    await flush()
    expect(noticeText()).toBe(en['pdf.deletedNotice'])

    // 6. `state` undefined during confirmDelete -> `prev === undefined ? prev : ...` true branch (on non-host storage row so `hostDeleted` starts true without needing `hostNext`).
    cleanup()
    const r3 = makeRemote()
    const idbHostSummary = makeSummary('idb:pend-storage.pdf', {
      fileName: 'pend-storage.pdf', title: 'Pending IDB', storage: 'indexeddb', status: 'not-started',
    })
    r3.get.mockImplementationOnce(() => new Promise(() => {})) // state undefined!
    r3.listExamLibrary.mockResolvedValueOnce({ exams: [idbHostSummary], sandboxAvailable: true, folderLabel: '' })
    r3.deleteExamFile.mockResolvedValueOnce(null)
    mountView({ remote: r3 })
    await flush()
    fireEvent.click(delBtn('idb:pend-storage.pdf'))
    fireEvent.click(within(rowWrap('idb:pend-storage.pdf')).getByRole('button', { name: en['pdf.confirmDelete'] }))
    await flush()
    expect(noticeText()).toBe(en['pdf.deletedNotice'])
  })
})

describe('ExamPracticeView: Mistake Notebook tab', () => {
  it('renders empty state, unresolved and resolved items with chosen/correct presence variants, asks why with/without inputActions, and resolves/unresolves via host or local updates', async () => {
    // First mount with zero mistakes -> `unresolvedMistakes.length === 0` and `resolvedMistakes.length === 0` false (`resolvedMistakes.length > 0` false branch).
    mountView()
    await flush()
    goTab(en['tab.mistakes'])
    expect(screen.getByText(en['mistakes.empty'])).toBeTruthy()

    cleanup()
    const recA = makeRecord({
      key: 'host:mistake-a.pdf',
      fileName: 'mistake-a.pdf',
      title: 'Mistake Paper A',
      category: 'YKS/TYT',
      status: 'completed',
      lastResult: makeResult({
        wrongItems: [1, 3, 4],
        blankItems: [2],
        answers: { '1': 'D' }, // q1 chosen 'D', correct 'A'; q3 chosen undefined, correct 'E'!
        answerKey: { '1': 'A', '3': 'E' },
        resolvedItems: [4], // q4 in wrongItems and resolvedItems -> appears in resolvedMistakes!
      }),
    })
    const recB = makeRecord({
      key: 'host:mistake-b.pdf',
      fileName: 'mistake-b.pdf',
      title: 'Mistake Paper B',
      category: 'IELTS',
      status: 'completed',
      lastResult: makeResult({
        category: 'IELTS',
        wrongItems: [10],
        blankItems: [],
        answers: { '10': 'B' },
        answerKey: { '10': 'C' },
        resolvedItems: undefined, // `resolvedItems ?? []` right branch!
      }),
    })
    const r = makeRemote()
    r.get.mockResolvedValueOnce(makeState({ pdfExams: [recA, recB] }))
    r.setPdfMistakeResolved
      .mockResolvedValueOnce(makeState({ pdfExams: [recA, recB] })) // nextState defined, `nextState.pdfExams ?? []` defined, `.find` finds item.key -> hostRecord found!
      .mockResolvedValueOnce(makeState({ pdfExams: [recB] })) // nextState.pdfExams array without recB key? Call for recB item (#10) while passing pdfExams [recB] -> finds recB; instead mock pdfExams [recA] so `.find` undefined -> `?? updated` fallback!
      .mockResolvedValueOnce(makeState({ pdfExams: undefined })) // `nextState.pdfExams ?? []` right branch -> `?? updated` fallback!
      .mockResolvedValueOnce(undefined) // `nextState === undefined` false branch -> `handleRecordChange(updated)`
      .mockRejectedValueOnce(new Error('resolve remote rejected')) // `.catch(() => undefined)` branch!
      .mockResolvedValueOnce(makeState({ pdfExams: [] })) // unresolve with hostState defined and pdfExams [] -> handleRecordChange(hostRecord, nextState)!

    const inputActions = { setDraft: vi.fn(), submit: vi.fn() }
    mountView({ remote: r, inputActions })
    await flush()
    goTab(en['tab.mistakes'])

    // Unresolved items: q1 (chosen D, correct A, kind wrong), q2 (blank -> chosen undefined -> `mistakes.kindBlank` fallback, correct undefined -> '' fallback), q3 (chosen undefined, correct E), q10 (chosen B, correct C).
    // Resolved items: q4 (wrongItems [1,3,4] includes 4, resolvedItems [4]) -> `resolvedMistakes.length > 0` true!
    expect(screen.queryByText(en['mistakes.empty'])).toBeNull()
    expect(screen.getByText(t('mistakes.itemLabel', { exam: 'Mistake Paper B', number: 10 }))).toBeTruthy()
    // Summary text for resolved disclosure:
    expect(screen.getByText(t('mistakes.resolvedSummary', { count: 1 }))).toBeTruthy()

    // Ask Why on q1 (`inputActions` defined, chosen defined, correct defined): find mistake card by `data-mistake-id`.
    const mistakeCard = (id: string): HTMLElement => {
      const el = document.querySelector(`[data-mistake-id="${id}"]`)
      if (!(el instanceof HTMLElement)) throw new Error(`Mistake card not found: ${id}`)
      return el
    }
    fireEvent.click(within(mistakeCard(`${recA.key}#1`)).getByRole('button', { name: en['ask.why'] }))
    expect(inputActions.setDraft).toHaveBeenCalledTimes(1)
    expect(inputActions.submit).toHaveBeenCalledTimes(1)
    const draft1 = inputActions.setDraft.mock.calls[0]?.[0] as string
    expect(draft1).toContain('Mistake Paper A')
    expect(draft1).toContain('My answer: D')

    // Ask Why on q2 (chosen undefined -> chosenValue = tExam('mistakes.kindBlank'), correct undefined -> ''):
    fireEvent.click(within(mistakeCard(`${recA.key}#2`)).getByRole('button', { name: en['ask.why'] }))
    expect(inputActions.setDraft.mock.calls[1]?.[0]).toContain(en['mistakes.kindBlank'])

    // Ask Why on resolved item (`resolved` disclosure button also `ask.why`) with `item.correct` defined branch covered:
    fireEvent.click(within(mistakeCard(`${recA.key}#4`)).getByRole('button', { name: en['ask.why'] }))
    expect(inputActions.submit).toHaveBeenCalledTimes(3)

    // Resolve q1 of recA (`resolved = true` add branch) -> remote gives state with pdfExams [recA, recB] (`nextState.pdfExams` left `??`, `.find` hits recA -> hostRecord = found -> `handleRecordChange(hostRecord, nextState)` + cachePdfRecord):
    fireEvent.click(within(mistakeCard(`${recA.key}#1`)).getByRole('button', { name: en['mistakes.resolve'] }))
    await flush()
    expect(r.setPdfMistakeResolved).toHaveBeenCalledWith(expect.objectContaining({ key: recA.key, question: 1, resolved: true }))
    expect(mocks.cachePdfRecord).toHaveBeenCalled()

    // Resolve #10 of recB -> 2nd mock returns pdfExams [recB] (`hostRecord` = found recB). Also override 3rd/4th cleanly:
    r.setPdfMistakeResolved.mockReset()
      .mockResolvedValueOnce(makeState({ pdfExams: [] })) // `.find` undefined -> `?? updated` right branch!
      .mockResolvedValueOnce(makeState({ pdfExams: undefined })) // `nextState.pdfExams ?? []` right branch!
      .mockResolvedValueOnce(undefined) // `nextState === undefined` -> local `handleRecordChange(updated)`!
      .mockRejectedValueOnce(new Error('remote resolve rejected')) // reject catch -> local `handleRecordChange(updated)`!
      .mockResolvedValueOnce(makeState({ pdfExams: [recB] })) // unresolve path below!

    // Resolve #10 via 1st -> q10 moves to resolved list! Re-query DOM by data-mistake-id (now has `data-resolved="true"` and `mistakes.unresolve` button).
    fireEvent.click(within(mistakeCard(`${recB.key}#10`)).getByRole('button', { name: en['mistakes.resolve'] }))
    await flush()
    expect(within(mistakeCard(`${recB.key}#10`)).queryByRole('button', { name: en['mistakes.unresolve'] })).toBeTruthy()

    // Unresolve #10 (`mistakes.unresolve`, `resolved` false -> delete branch) -> 2nd mock returns `pdfExams: undefined` (`nextState.pdfExams ?? []` right branch -> `?? updated`)!
    fireEvent.click(within(mistakeCard(`${recB.key}#10`)).getByRole('button', { name: en['mistakes.unresolve'] }))
    await flush()
    expect(r.setPdfMistakeResolved).toHaveBeenLastCalledWith(expect.objectContaining({ question: 10, resolved: false }))

    // Unresolve q4 (resolvedItems [4] was in sourceRecord -> `previousResolved.delete(4)` on Set with 4) via local fallback (3rd mock undefined -> `nextState === undefined` branch -> `handleRecordChange(updated)`):
    fireEvent.click(within(mistakeCard(`${recA.key}#4`)).getByRole('button', { name: en['mistakes.unresolve'] }))
    await flush()
    expect(within(mistakeCard(`${recA.key}#4`)).getByRole('button', { name: en['mistakes.resolve'] })).toBeTruthy() // q4 back among unresolved items

    // Resolve q2 via rejected remote (`catch` -> `nextState` undefined -> `handleRecordChange(updated)` local):
    fireEvent.click(within(mistakeCard(`${recA.key}#2`)).getByRole('button', { name: en['mistakes.resolve'] }))
    await flush()
    expect(within(mistakeCard(`${recA.key}#2`)).getByRole('button', { name: en['mistakes.unresolve'] })).toBeTruthy()

    // Mount with `inputActions: undefined` -> `askWhyPdfMistake` sees `inputActions === undefined` false branch!
    cleanup()
    const rNoInput = makeRemote()
    rNoInput.get.mockResolvedValueOnce(makeState({ pdfExams: [recA] }))
    mountView({ remote: rNoInput, inputActions: undefined })
    await flush()
    goTab(en['tab.mistakes'])
    fireEvent.click(within(mistakeCard(`${recA.key}#3`)).getByRole('button', { name: en['ask.why'] })) // q3: chosen undefined, correct 'E' defined!
    // Also Ask Why on Overview notebook review CTA (`notebook.review` -> switchTab('mistakes')) from overview tab:
    goTab(en['tab.overview'])
    fireEvent.click(screen.getByRole('button', { name: en['notebook.review'] }))
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('study-practice-tab-mistakes')
  })
})

describe('ExamPracticeView: JSON pack runner, timers, result and mistake review', () => {
  it('startPack rejects empty questions, runs exam mode timers with wrong/correct/timeout answers, next/finish labels and Back to library', async () => {
    vi.useFakeTimers()
    const pack = makePack('runner-pack', [
      makeQuestion('rq-1', { prompt: 'RQ one prompt', answerIndex: 0, options: ['rq1-a', 'rq1-b', 'rq1-c'], timeLimitSeconds: 20 }),
      makeQuestion('rq-2', { prompt: 'RQ two prompt', answerIndex: 2, options: ['rq2-a', 'rq2-b', 'rq2-c'] }), // timeLimitSeconds undefined -> questionTimeSeconds 40
    ], { durationSeconds: 300, questionTimeSeconds: 40 })

    const emptyPack = makePack('empty-runner-pack', [])
    const r = makeRemote()
    r.get.mockResolvedValueOnce(makeState({ exams: [pack, emptyPack] }))
    r.listExamLibrary.mockResolvedValue({ exams: [], sandboxAvailable: true, folderLabel: '' })
    r.recordAnswer
      .mockResolvedValueOnce({ ok: true, value: makeState({ xp: 15, exams: [pack, emptyPack] }) }) // unwrapRemote via `value` -> nextState defined -> setState!
      .mockResolvedValueOnce(undefined) // `nextState === undefined` false branch -> skip setState
      .mockResolvedValue(makeState({ exams: [pack, emptyPack], xp: 20 }))

    const inputActions = { setDraft: vi.fn(), submit: vi.fn() }
    mountView({ remote: r, inputActions })
    await flush()
    goTab(en['tab.exams'])

    // 1. Empty questions pack row (`pack:empty-runner-pack`) -> `startPack` length 0 -> `error.no.questions` notice!
    fireEvent.click(within(rowWrap('pack:empty-runner-pack')).getByRole('button', { name: en['start.exam'] }))
    expect(noticeText()).toBe(en['error.no.questions'])
    expect(screen.queryByRole('region', { name: emptyPack.title })).toBeNull()

    // 2. Start via custom pack row's `start.exam` button -> startPack('exam') -> `playMode === 'exam'` true -> header tag shows `exam.timer`:
    fireEvent.click(within(rowWrap(`pack:${pack.id}`)).getByRole('button', { name: en['start.exam'] }))
    const runner = (): HTMLElement => screen.getByRole('region', { name: pack.title })
    expect(within(runner()).getByText(`${en['exam.timer']}: 05:00`)).toBeTruthy() // 300s formatted by formatClock!
    expect(within(runner()).getByText(`${en['question.timer']}: 00:20`)).toBeTruthy() // `timeLimitSeconds` 20 branch!

    // 3. Answer Q1 WRONG (index 1, answerIndex 0) -> `choice` non-null (`1`) and `correct` false -> inline panel renders chosen `rq1-b` (`options[1] ?? ''` left) & correct `rq1-a`!
    const wrongOptBtn = within(runner()).getByRole('button', { name: '2. rq1-b' })
    fireEvent.click(wrongOptBtn)
    await flush()
    expect(r.recordAnswer).toHaveBeenCalledWith(expect.objectContaining({ correct: false }))
    expect(within(runner()).getByText((_, node) => node?.tagName === 'P' && node.textContent === `${en['your.answer']}: rq1-b`)).toBeTruthy()
    expect(within(runner()).getByText((_, node) => node?.tagName === 'P' && node.textContent === `${en['correct.answer']}: rq1-a`)).toBeTruthy()

    // Ask Why on inline wrong panel (`askWhyJson` -> inputActions.setDraft + submit):
    fireEvent.click(within(runner()).getByRole('button', { name: en['ask.why'] }))
    expect(inputActions.setDraft).toHaveBeenCalledTimes(1)
    expect(inputActions.submit).toHaveBeenCalledTimes(1)

    // Direct `invokeOnClick` on disabled answered option -> `packAnswers[questionIndex] !== undefined` guard true branch (`recordAnswer` NOT called again):
    act(() => invokeOnClick(wrongOptBtn))
    expect(r.recordAnswer).toHaveBeenCalledTimes(1)

    // Advance 1s while on Q1 -> interval ticks `questionSeconds` and `examSeconds` (`playMode === 'exam'` true):
    await advance(1000)
    expect(within(runner()).getByText(`${en['question.timer']}: 00:19`)).toBeTruthy()
    expect(within(runner()).getByText(`${en['exam.timer']}: 04:59`)).toBeTruthy()

    // Next question button (`questionIndex + 1 === pack.questions.length` false -> `next` copy):
    fireEvent.click(within(runner()).getByRole('button', { name: en['next'] }))
    expect(within(runner()).getByText('RQ two prompt')).toBeTruthy()
    expect(within(runner()).getByText(`${en['question.timer']}: 00:40`)).toBeTruthy() // `timeLimitSeconds` undefined -> `questionTimeSeconds` 40!

    // 4. Advance 40s via timer -> `questionSeconds` hits 0 -> effect `if (questionSeconds === 0) answerPackQuestion(null)` (`playMode === 'exam' && examSeconds === 0` false since examSeconds ~260) -> choice null, correct false! `recordAnswer` 2nd call returns undefined!
    await advance(40_000)
    expect(r.recordAnswer).toHaveBeenCalledTimes(2)
    expect(r.recordAnswer).toHaveBeenLastCalledWith(expect.objectContaining({ correct: false }))
    expect(within(runner()).getByText((_, node) => node?.tagName === 'P' && node.textContent === `${en['your.answer']}: ${en['wrong']}`)).toBeTruthy()

    // Last question answered -> Next label switches to `finish` (`questionIndex + 1 === pack.questions.length` true branch):
    const finishBtn = within(runner()).getByRole('button', { name: en['finish'] })
    fireEvent.click(finishBtn)
    expect(within(runner()).getByText(en['result.title'])).toBeTruthy() // packFinished true, packReviewOpen false!

    // Result has `tab.exams` button (`onClick={() => setActivePack(undefined)}`):
    fireEvent.click(within(runner()).getByRole('button', { name: en['tab.exams'] }))
    expect(screen.queryByRole('region', { name: pack.title })).toBeNull()

    // Open sample TYT pack (`pack:sample-yks-tyt-mini`) and click header `pdf.backToLibrary` while in `class` mode via `start.class` on pack row (`!compact && row.kind === 'json' && pack !== undefined`):
    fireEvent.click(within(rowWrap(`pack:${pack.id}`)).getByRole('button', { name: en['start.class'] }))
    expect(within(runner()).getByText(en['pack.class'])).toBeTruthy() // `playMode === 'exam'` false in header!
    await advance(1000) // interval runs with `playMode === 'exam'` false (`setExamSeconds` skipped)!
    expect(within(runner()).getByText(`${en['question.timer']}: 00:19`)).toBeTruthy()

    // Click 'exams' tab while activePack is defined -> `switchTab` `next !== 'exams'` FALSE branch (activePack stays mounted!):
    fireEvent.click(tabBtn(en['tab.exams']))
    expect(screen.getByRole('region', { name: pack.title })).toBeTruthy()

    // Click `pdf.backToLibrary` button in pack card header -> `setActivePack(undefined); setPackReviewOpen(false)`:
    fireEvent.click(screen.getByRole('button', { name: en['pdf.backToLibrary'] }))
    expect(screen.queryByRole('region', { name: pack.title })).toBeNull()

    // Start sample pack again and click `overview` tab -> `switchTab` `next !== 'exams'` TRUE branch (`setActivePack(undefined)`):
    fireEvent.click(within(rowWrap(`pack:${pack.id}`)).getByRole('button', { name: en['start.exam'] }))
    expect(screen.getByRole('region', { name: pack.title })).toBeTruthy()
    fireEvent.click(tabBtn(en['tab.overview']))
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('study-practice-tab-overview')
  })

  it('finishes exam mode when `examSeconds` reaches zero via interval', async () => {
    vi.useFakeTimers()
    const timedPack = makePack('exam-countdown-pack', [
      makeQuestion('tc-1', { prompt: 'TC one', timeLimitSeconds: 200 }),
    ], { durationSeconds: 3, questionTimeSeconds: 120 })
    const r = makeRemote()
    r.listExamLibrary.mockResolvedValueOnce({
      exams: [makeSummary('host:timed-pack.json', { kind: 'json', badge: 'json', fileName: 'timed-pack.json', pack: timedPack })],
      sandboxAvailable: true,
      folderLabel: '',
    })
    mountView({ remote: r })
    await flush()
    goTab(en['tab.exams'])
    fireEvent.click(within(rowWrap('host:timed-pack.json')).getByRole('button', { name: en['start.exam'] }))
    const runner = (): HTMLElement => screen.getByRole('region', { name: timedPack.title })
    expect(within(runner()).getByText(`${en['exam.timer']}: 00:03`)).toBeTruthy()
    await advance(1000) // examSeconds 3 -> 2 (`examSeconds === 0` false)
    await advance(2000) // examSeconds 2 -> 0 (`examSeconds === 0` true, `questionSeconds` 200 -> 197 not 0!)
    expect(within(runner()).getByText(en['result.title'])).toBeTruthy()
  })

  it('covers review flow (multiple wrong items, prev/next navigation, choice non-null vs null, askWhy without inputActions, 0-mistake review guard, switchTab)', async () => {
    vi.useFakeTimers()
    const pack = makePack('review-pack', [
      makeQuestion('rv-1', { prompt: 'Review Q1', answerIndex: 2, options: ['o1-a', 'o1-b', 'o1-c'], timeLimitSeconds: 20 }),
      makeQuestion('rv-2', { prompt: 'Review Q2', answerIndex: 0, options: ['o2-a', 'o2-b', 'o2-c'], timeLimitSeconds: 5 }),
      makeQuestion('rv-3', { prompt: 'Review Q3', answerIndex: 1, options: ['o3-a', 'o3-b', 'o3-c'], timeLimitSeconds: 20 }),
      makeQuestion('rv-4', { prompt: 'Review Q4', answerIndex: 0, options: ['o4-a', 'o4-b', 'o4-c'], timeLimitSeconds: 20 }),
    ], { durationSeconds: 600, questionTimeSeconds: 30 })
    const allRightPack = makePack('all-right-pack', [
      makeQuestion('ar-1', { prompt: 'AllRight Q1', answerIndex: 0, options: ['a', 'b'], timeLimitSeconds: 20 }),
    ], { durationSeconds: 100 })

    const r = makeRemote()
    r.get.mockResolvedValueOnce(makeState({ exams: [pack, allRightPack] }))
    r.recordAnswer.mockRejectedValueOnce(new Error('recordAnswer offline')).mockResolvedValue(makeState({ exams: [pack, allRightPack] })) // `.catch(() => {})` branch on first answer!
    mountView({ remote: r, inputActions: undefined }) // `inputActions === undefined` branch on askWhyJson!
    await flush()
    goTab(en['tab.exams'])
    fireEvent.click(within(rowWrap('pack:review-pack')).getByRole('button', { name: en['start.exam'] }))
    const runner = (): HTMLElement => screen.getByRole('region', { name: pack.title })

    // Q1 (index 0): choose wrong choice index 1 (`choice` non-null wrong!) -> recordAnswer rejects (handled in .catch).
    fireEvent.click(within(runner()).getByRole('button', { name: '2. o1-b' }))
    fireEvent.click(within(runner()).getByRole('button', { name: en['next'] })) // advance to index 1 (`timeLimitSeconds` 5)
    expect(within(runner()).getByText('Review Q2')).toBeTruthy()

    // Q2 (index 1): let timer run to 0 -> auto answerPackQuestion(null) -> wrong answer with `choice: null`!
    await advance(5000)
    expect(within(runner()).getByRole('button', { name: en['next'] })).toBeTruthy()
    fireEvent.click(within(runner()).getByRole('button', { name: en['next'] })) // advance to index 2 (`timeLimitSeconds` 20)

    // Q3 (index 2): answer CORRECT (choice = 1 = answerIndex) -> `item.correct` true in filter -> not in `packWrongQuestions`!
    fireEvent.click(within(runner()).getByRole('button', { name: '2. o3-b' })) // options: ['o3-a'(0), 'o3-b'(1), 'o3-c'(2)], answerIndex 1 -> label `2. o3-b`!
    fireEvent.click(within(runner()).getByRole('button', { name: en['next'] })) // advance to index 3 (`questions[3]` has `timeLimitSeconds: 20`)
    expect(within(runner()).getByText('Review Q4')).toBeTruthy()

    // Q4 (index 3, last): answer correct (`choice` 0 = answerIndex) -> Finish button:
    fireEvent.click(within(runner()).getByRole('button', { name: '1. o4-a' }))
    fireEvent.click(within(runner()).getByRole('button', { name: en['finish'] }))
    expect(within(runner()).getByText(en['result.title'])).toBeTruthy()
    // Score should be 2 / 4 (Q3 & Q4 correct; Q1 & Q2 wrong -> packWrongQuestions.length = 2):
    expect(within(runner()).getByText((_, node) => node?.textContent === `${en.score}: 2 / 4`)).toBeTruthy()

    // Open Review (`packReviewOpen` false -> true on `setPackReviewOpen(true)`):
    const reviewBtn = (): HTMLElement => {
      const btn = within(runner()).getAllByRole('button').find(b => b.textContent?.startsWith(en['review.open']) === true)
      if (btn === undefined) throw new Error('review open button missing')
      return btn
    }
    fireEvent.click(reviewBtn())
    expect(within(runner()).getByText('Review Q1')).toBeTruthy()
    // First wrong entry (Q1) has `choice` 1 -> `chosenOption` 'o1-b' (`entry.answer.choice !== null` true branch, `chosenOption ?? tExam('wrong')` defined):
    expect(within(runner()).getByText((_, node) => node?.tagName === 'P' && node.textContent === `${en['your.answer']}: o1-b`)).toBeTruthy()

    // Prev button disabled at index 0 (`reviewIndex <= 0` true value); invoke directly to run updater `Math.max(0, 0 - 1)`:
    const prevBtn = (): HTMLElement => within(runner()).getByRole('button', { name: en['pdf.prevPage'] })
    act(() => invokeOnClick(prevBtn()))
    // Next button (`setReviewIndex(i => Math.min(len - 1, i + 1))`) moves to index 1 (Review Q2):
    fireEvent.click(within(runner()).getByRole('button', { name: en['next'] }))
    expect(within(runner()).getByText('Review Q2')).toBeTruthy()
    // Second wrong entry (Q2) has `choice: null` (`entry.answer.choice !== null` false -> `chosenOption` undefined -> `chosenText` falls back `tExam('wrong')`!):
    expect(within(runner()).getByText((_, node) => node?.tagName === 'P' && node.textContent === `${en['your.answer']}: ${en['wrong']}`)).toBeTruthy()
    // Ask Why inside Review (`askWhyJson(question, entry.answer)` with `inputActions === undefined` -> no throw):
    fireEvent.click(within(runner()).getByRole('button', { name: en['ask.why'] }))

    // Prev button enabled at index 1 -> normal click (`setReviewIndex(i => Math.max(0, i - 1))` back to 0):
    fireEvent.click(prevBtn())
    expect(within(runner()).getByText('Review Q1')).toBeTruthy()
    // Next + invoke next at upper bound:
    fireEvent.click(within(runner()).getByRole('button', { name: en['next'] }))
    act(() => invokeOnClick(within(runner()).getByRole('button', { name: en['next'] })))

    // Switch tab to Mistakes via `switchTab` (`activePack` closed via `next !== 'exams'`):
    fireEvent.click(tabBtn(en['tab.mistakes']))
    expect(screen.queryByRole('region', { name: pack.title })).toBeNull()

    // Now run `allRightPack` and answer 1/1 correct -> result `packWrongQuestions.length === 0` (`disabled` true on Review button); bypass disabled with `invokeOnClick` so `packReviewOpen = true` and `packWrongQuestions.length === 0` true -> renders `tExam('review.empty')`!
    goTab(en['tab.exams'])
    fireEvent.click(within(rowWrap('pack:all-right-pack')).getByRole('button', { name: en['start.exam'] }))
    const allRunner = (): HTMLElement => screen.getByRole('region', { name: allRightPack.title })
    fireEvent.click(within(allRunner()).getByRole('button', { name: '1. a' }))
    fireEvent.click(within(allRunner()).getByRole('button', { name: en['finish'] }))
    expect(within(allRunner()).getByText(en['result.title'])).toBeTruthy()
    const review0 = within(allRunner()).getAllByRole('button').find(b => b.textContent?.startsWith(en['review.open']) === true)
    expect(review0).toBeTruthy()
    expect((review0 as HTMLButtonElement).disabled).toBe(true) // `packWrongQuestions.length === 0` true!
    act(() => {
      if (review0 !== undefined) invokeOnClick(review0)
    })
    expect(within(allRunner()).getByText(en['review.empty'])).toBeTruthy() // `review.empty` branch!

    // Also render `pack:sample-ielts-mini` via rowPrimary -> start.exam (`startPack` sets `questionSeconds` from `pack.questionTimeSeconds` when Q1 `timeLimitSeconds` undefined — `samplePacks` has undefined `timeLimitSeconds`!):
    fireEvent.click(screen.getByRole('button', { name: en['pdf.backToLibrary'] }))
    fireEvent.click(within(rowWrap(`pack:${samplePacks[1]?.id ?? 'sample-ielts-mini'}`)).getByRole('button', { name: en['start.exam'] }))
    expect(document.body.textContent).toContain(`${en['question.timer']}: 01:15`) // ielts-mini questionTimeSeconds 75 -> 01:15!
  })
})

describe('ExamPracticeView: extra lifecycle edge cases for coverage', () => {
  it('clears pdfInputRef value after upload when still mounted and skips assignment when ref detached by unmount mid-upload', async () => {
    // 1. Normal mounted upload -> pdfInputRef.current non-null at end of handlePdfUpload.
    mountView()
    await flush()
    mocks.readBrowserFileBytes.mockResolvedValueOnce(PDF_BYTES)
    fireFiles(pdfInputEl(), [{ name: 'normal-fallback.pdf' }])
    await flush()
    expect(pdfInputEl().value).toBe('')

    cleanup()
    // 2. Unmount while handlePdfUpload awaits readBrowserFileBytes -> pdfInputRef.current becomes null -> false branch of `pdfInputRef.current !== null`!
    let resolveBytes!: (b: Uint8Array) => void
    mocks.readBrowserFileBytes.mockImplementationOnce(() => new Promise(r => { resolveBytes = r }))
    const v = mountView().view
    fireFiles(pdfInputEl(), [{ name: 'unmounted-mid-upload.pdf' }])
    v.unmount()
    await act(async () => {
      resolveBytes(PDF_BYTES)
      for (let i = 0; i < 10; i += 1) await Promise.resolve()
    })
  })

  it('confirmDelete handles prev.pdfExams undefined via host state with undefined pdfExams', async () => {
    const row = makeSummary('host:no-pdfexams-del.pdf', { fileName: 'no-pdfexams-del.pdf', title: 'No PdfExams Delete' })
    mocks.listCachedPdfRecords.mockResolvedValueOnce([
      makeRecord({ key: 'host:no-pdfexams-del.pdf', title: 'No PdfExams Delete' }),
      makeRecord({ key: 'host:keep-local-cached' }),
    ])
    const r = makeRemote()
    r.get.mockResolvedValueOnce(makeState({ pdfExams: undefined }))
    r.listExamLibrary.mockResolvedValueOnce({ exams: [row], sandboxAvailable: true, folderLabel: '' })
    r.deleteExamFile.mockResolvedValueOnce({ ok: true, value: makeState({ pdfExams: undefined }) })
    mountView({ remote: r })
    await flush()
    fireEvent.click(within(rowWrap('host:no-pdfexams-del.pdf')).getByRole('button', { name: en['pdf.deleteAction'] }))
    fireEvent.click(within(rowWrap('host:no-pdfexams-del.pdf')).getByRole('button', { name: en['pdf.confirmDelete'] }))
    await flush()
    expect(noticeText()).toBe(en['pdf.deletedNotice'])
  })
})
