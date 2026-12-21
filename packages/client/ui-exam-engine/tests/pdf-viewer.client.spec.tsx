// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ExamStorageKind, LibraryExamSummary, PdfExamConfig, PdfExamHistoryPoint, PdfExamProgress,
  PdfExamRecord, PdfExamResult, PracticeState,
} from '@deepseek-ai/dsh-exam-engine/types'
import { PdfExamViewer, type PdfExamViewerProps } from '../src/client/PdfExamViewer.tsx'
import type { PdfDocumentSession } from '../src/client/pdf-runtime.ts'
import { choiceRangeLabel } from '../src/client/optical.ts'
import { formatNet, formatTimer } from '../src/client/pdf-model.ts'
import { en, type ExamEngineKey } from '../src/client/locales.ts'

const mocks = vi.hoisted(() => ({
  cachePdfRecord: vi.fn(),
  readStoredPdfBytes: vi.fn(),
  openPdfDocument: vi.fn(),
}))

vi.mock('../src/client/pdf-store.ts', () => ({
  cachePdfRecord: mocks.cachePdfRecord,
  readStoredPdfBytes: mocks.readStoredPdfBytes,
}))

vi.mock('../src/client/pdf-runtime.ts', () => ({
  openPdfDocument: mocks.openPdfDocument,
}))

type Translate = PdfExamViewerProps['t']

const t: Translate = (key: ExamEngineKey, params?: Record<string, unknown>): string =>
  en[key].replace(/\{(\w+)\}/g, (_match, name: string) => String(params?.[name] ?? ''))

const PDF_MAGIC = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3])

function makeConfig(overrides: Partial<PdfExamConfig> = {}): PdfExamConfig {
  return {
    questionCount: 4,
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
    flags: [1],
    page: 2,
    elapsedSeconds: 12,
    paused: false,
    startedAt: 1000,
    updatedAt: 2000,
    ...overrides,
  }
}

function makeResult(overrides: Partial<PdfExamResult> = {}): PdfExamResult {
  return {
    correct: 1,
    wrong: 1,
    blank: 1,
    net: 0.75,
    wrongItems: [2],
    blankItems: [3],
    answers: { '1': 'A', '2': 'B' },
    answerKey: { '1': 'A', '2': 'C', '3': 'B' },
    category: 'YKS/TYT',
    completedAt: 5000,
    ...overrides,
  }
}

function makeRow(overrides: Partial<LibraryExamSummary> = {}): LibraryExamSummary {
  return {
    key: 'host:exam-a.pdf',
    fileName: 'exam-a.pdf',
    title: 'Exam A',
    category: 'YKS/TYT',
    badge: 'local',
    storage: 'host',
    kind: 'pdf',
    size: 1234,
    status: 'not-started',
    questionCount: 4,
    answeredCount: 0,
    updatedAt: 1000,
    ...overrides,
  }
}

function makePracticeState(overrides: Partial<PracticeState> = {}): PracticeState {
  return {
    xp: 10,
    dailyXp: 5,
    dailyStreak: 1,
    hearts: 5,
    lastActiveDate: '2026-12-20',
    flashcards: [],
    exams: [],
    pdfExams: [],
    ...overrides,
  }
}

function makeRecord(overrides: Partial<PdfExamRecord> = {}): PdfExamRecord {
  return {
    key: 'host:exam-a.pdf',
    fileName: 'exam-a.pdf',
    title: 'Exam A',
    category: 'YKS/TYT',
    origin: 'local',
    size: 1234,
    status: 'completed',
    updatedAt: 3000,
    ...overrides,
  }
}

interface RenderCall {
  readonly canvas: unknown
  readonly viewport: { readonly width: number; readonly height: number }
  readonly transform?: readonly number[]
}

interface DocHarness {
  readonly session: PdfDocumentSession
  readonly getPage: ReturnType<typeof vi.fn>
  readonly getViewport: ReturnType<typeof vi.fn>
  readonly getTextContent: ReturnType<typeof vi.fn>
  readonly render: ReturnType<typeof vi.fn>
  readonly cancel: ReturnType<typeof vi.fn>
  readonly dispose: ReturnType<typeof vi.fn>
  readonly renderCalls: RenderCall[]
  readonly tasks: Array<{ promise: Promise<unknown>; cancel: () => void }>
}

function makeHarness(options: { numPages?: number; unitWidth?: number } = {}): DocHarness {
  const numPages = options.numPages ?? 3
  const unitWidth = options.unitWidth ?? 612
  const cancel = vi.fn()
  const dispose = vi.fn(async () => {})
  const renderCalls: RenderCall[] = []
  const tasks: Array<{ promise: Promise<unknown>; cancel: () => void }> = []
  const getTextContent = vi.fn(async () => ({ items: [{ str: 'Page text' }] }))
  const getViewport = vi.fn(({ scale }: { scale: number }) => ({ width: unitWidth * scale, height: 792 * scale }))
  const render = vi.fn((call: RenderCall) => {
    renderCalls.push(call)
    const task = { promise: Promise.resolve() as Promise<unknown>, cancel }
    tasks.push(task)
    return task
  })
  const pageObj = { getViewport, getTextContent, render }
  const getPage = vi.fn(async (_page: number) => pageObj)
  const session = {
    document: { numPages, getPage },
    dispose,
  } as never as PdfDocumentSession
  return { session, getPage, getViewport, getTextContent, render, cancel, dispose, renderCalls, tasks }
}

interface MockRemote {
  readExamPdf: ReturnType<typeof vi.fn>
  savePdfExamProgress: ReturnType<typeof vi.fn>
  gradePdfExam: ReturnType<typeof vi.fn>
}

function makeRemote(): MockRemote {
  return {
    readExamPdf: vi.fn(async () => ({ fileName: 'exam-a.pdf', data: PDF_MAGIC })),
    savePdfExamProgress: vi.fn(async () => undefined),
    gradePdfExam: vi.fn(async () => undefined),
  }
}

interface Kit {
  row: LibraryExamSummary
  props: PdfExamViewerProps
  harness: DocHarness
  openDocument: ReturnType<typeof vi.fn>
  readPdfBytes: ReturnType<typeof vi.fn>
  remote: MockRemote
  onBack: ReturnType<typeof vi.fn>
  onRecordChange: ReturnType<typeof vi.fn>
  inputActions: { setDraft: ReturnType<typeof vi.fn>; submit: ReturnType<typeof vi.fn> }
}

function makeKit(options: {
  row?: Partial<LibraryExamSummary>
  harness?: { numPages?: number; unitWidth?: number }
  props?: Record<string, unknown> | undefined
} = {}): Kit {
  const row = makeRow(options.row)
  const harness = makeHarness(options.harness)
  const openDocument = vi.fn(async (_bytes: Uint8Array, _signal: AbortSignal) => harness.session)
  const readPdfBytes = vi.fn(async (_fileName: string, _storage: ExamStorageKind) => PDF_MAGIC as Uint8Array | null)
  const remote = makeRemote()
  const onBack = vi.fn()
  const onRecordChange = vi.fn()
  const inputActions = { setDraft: vi.fn(), submit: vi.fn() }
  const props = {
    row,
    sessionId: 'session-1',
    remote,
    inputActions,
    t,
    onBack,
    onRecordChange,
    openDocument,
    readPdfBytes,
    ...options.props,
  } as never as PdfExamViewerProps
  return { row, props, harness, openDocument, readPdfBytes, remote, onBack, onRecordChange, inputActions }
}

interface FakeRO {
  cb: (entries: Array<{ contentRect: { width: number } }>) => void
  observe: ReturnType<typeof vi.fn<(target: Element) => void>>
  disconnect: ReturnType<typeof vi.fn<() => void>>
}

const roInstances: FakeRO[] = []
const origScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')

class FakeResizeObserver {
  readonly record: FakeRO
  constructor(cb: FakeRO['cb']) {
    this.record = { cb, observe: vi.fn<(target: Element) => void>(), disconnect: vi.fn<() => void>() }
    roInstances.push(this.record)
  }
  observe(target: Element): void {
    this.record.observe(target)
  }
  unobserve(): void {}
  disconnect(): void {
    this.record.disconnect()
  }
}

beforeEach(() => {
  mocks.cachePdfRecord.mockReset().mockResolvedValue(true)
  mocks.readStoredPdfBytes.mockReset().mockResolvedValue(null)
  mocks.openPdfDocument.mockReset()
  roInstances.length = 0
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    configurable: true,
    writable: true,
    value: undefined,
  })
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: () => null,
  })
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1 })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  if (origScrollIntoView !== undefined) Object.defineProperty(Element.prototype, 'scrollIntoView', origScrollIntoView)
})

async function flush(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 6; index += 1) await Promise.resolve()
  })
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(ms)
    for (let index = 0; index < 6; index += 1) await Promise.resolve()
  })
}

/** Call a rendered element's onClick directly so guarded handlers can be invoked even while disabled. */
function invokeClick(node: Element): void {
  const key = Object.keys(node).find(name => name.startsWith('__reactProps$'))
  const table = node as never as Record<string, Record<string, (() => void) | undefined>>
  const handler = (key === undefined ? {} : table[key] ?? {}).onClick
  if (handler !== undefined) handler()
}

function pdfBtn(label: string): HTMLElement {
  return screen.getByRole('button', { name: label })
}

function bubbleBtn(row: Element, question: number, letter: string): HTMLElement {
  return within(row as HTMLElement).getByRole('button', { name: t('pdf.bubbleAriaLabel', { number: question, letter }) })
}

function activeRowGroup(question: number): HTMLElement {
  return screen.getByRole('group', { name: t('pdf.activeQuestion', { number: question }) })
}

function timerText(): string {
  return screen.getByTestId('pdf-timer').textContent ?? ''
}

describe('PdfExamViewer: initial modes, setup form, and loading sources', () => {
  it('renders setup defaults for not-started rows without config and without questionCount', async () => {
    const kit = makeKit({ row: { status: 'not-started', questionCount: 0 } })
    const { container } = render(<PdfExamViewer {...kit.props} />)
    expect(screen.getByText(en['pdf.setupHeading'])).toBeTruthy()
    expect((screen.getByLabelText(en['pdf.setupQuestionCount']) as HTMLInputElement).value).toBe('40')
    expect((screen.getByLabelText(en['pdf.setupDurationMinutes']) as HTMLInputElement).value).toBe('60')
    expect((screen.getByLabelText(en['pdf.yksRule']) as HTMLInputElement).checked).toBe(true)
    expect(screen.getByRole('button', { name: choiceRangeLabel(5) }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByTestId('pdf-timer')).toBeNull()
    expect(kit.readPdfBytes).toHaveBeenCalledWith('exam-a.pdf', 'host')
    await flush()
    expect(container.textContent).toContain(t('pdf.pageIndicator', { page: 1, total: 3 }))
  })

  it('uses row.config defaults and clamps tiny duration minutes to the minimum', () => {
    const kit = makeKit({
      row: {
        status: 'not-started',
        questionCount: 7,
        config: makeConfig({ questionCount: 2, choiceCount: 4, durationSeconds: 5, yksPenalty: false }),
      },
    })
    render(<PdfExamViewer {...kit.props} />)
    expect((screen.getByLabelText(en['pdf.setupQuestionCount']) as HTMLInputElement).value).toBe('2')
    expect((screen.getByLabelText(en['pdf.setupDurationMinutes']) as HTMLInputElement).value).toBe('1')
    expect(screen.getByRole('button', { name: choiceRangeLabel(4) }).getAttribute('aria-pressed')).toBe('true')
  })

  it('handles setup inputs, toggles timer mode visibility, choice counts, and yks checkbox', async () => {
    const kit = makeKit({ row: { status: 'not-started', questionCount: 8 } })
    render(<PdfExamViewer {...kit.props} />)
    fireEvent.change(screen.getByLabelText(en['pdf.setupQuestionCount']), { target: { value: '3' } })
    fireEvent.change(screen.getByLabelText(en['pdf.setupDurationMinutes']), { target: { value: '25' } })
    expect((screen.getByLabelText(en['pdf.setupDurationMinutes']) as HTMLInputElement).value).toBe('25')

    fireEvent.click(pdfBtn(choiceRangeLabel(4)))
    expect(pdfBtn(choiceRangeLabel(4)).getAttribute('aria-pressed')).toBe('true')
    expect(pdfBtn(choiceRangeLabel(5)).getAttribute('aria-pressed')).toBe('false')

    const checkbox = screen.getByLabelText(en['pdf.yksRule']) as HTMLInputElement
    fireEvent.click(checkbox)
    expect(checkbox.checked).toBe(false)
    fireEvent.click(checkbox)
    expect(checkbox.checked).toBe(true)

    fireEvent.click(pdfBtn(en['pdf.timerStopwatch']))
    expect(screen.queryByLabelText(en['pdf.setupDurationMinutes'])).toBeNull()
    expect(screen.queryByLabelText(en['pdf.setupDurationMinutes'])).toBeNull()

    fireEvent.click(pdfBtn(en['pdf.timerCountdown']))
    expect(screen.getByLabelText(en['pdf.setupDurationMinutes'])).toBeTruthy()

    fireEvent.click(pdfBtn(en['pdf.timerStopwatch']))
    fireEvent.click(pdfBtn(en['pdf.beginExam']))
    // Stopwatch clock shows elapsedSeconds starting from 0 (cleanDuration keeps config.durationSeconds internally).
    expect(screen.getByTestId('pdf-timer').textContent).toBe(formatTimer(0))
  })

  it('falls back to default questionCount when questionCount is positive vs non-positive and storage indexeddb uses idb bytes', async () => {
    mocks.readStoredPdfBytes.mockResolvedValueOnce(PDF_MAGIC)
    const kit = makeKit({ row: { storage: 'indexeddb', key: 'idb:exam-a.pdf', status: 'not-started', questionCount: 12 }, harness: { numPages: 0 }, props: { readPdfBytes: undefined } })
    render(<PdfExamViewer {...kit.props} />)
    await flush()
    expect(mocks.readStoredPdfBytes).toHaveBeenCalledWith('exam-a.pdf')
    expect(kit.openDocument).toHaveBeenCalledTimes(1)
    expect(kit.remote.readExamPdf).not.toHaveBeenCalled()
    expect(screen.getByText(t('pdf.pageIndicator', { page: 1, total: 1 }))).toBeTruthy()

    // Also exercise questionCount > 0 branch for fallback defaultConfig without config.
    cleanup()
    const kit2 = makeKit({ row: { status: 'not-started', questionCount: 6 } })
    render(<PdfExamViewer {...kit2.props} />)
    expect((screen.getByLabelText(en['pdf.setupQuestionCount']) as HTMLInputElement).value).toBe('6')
  })

  it('shows missing message for null or zero-length bytes and allows Ask page fallback with or without inputActions', async () => {
    const kit = makeKit({ props: { readPdfBytes: vi.fn(async () => null) } })
    const view = render(<PdfExamViewer {...kit.props} />)
    await flush()
    expect(screen.getByText(en['pdf.pdfMissing'])).toBeTruthy()
    expect((pdfBtn(en['pdf.prevPage']) as HTMLButtonElement).disabled).toBe(true)
    expect((pdfBtn(en['pdf.nextPage']) as HTMLButtonElement).disabled).toBe(true)
    expect((pdfBtn(en['pdf.zoomIn']) as HTMLButtonElement).disabled).toBe(true)
    expect((pdfBtn(en['pdf.zoomOut']) as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(pdfBtn(en['pdf.askPage']))
    await flush()
    expect(kit.inputActions.setDraft).toHaveBeenCalledWith(t('pdf.askPageFallbackPrompt', { title: 'Exam A', page: 1 }))
    expect(kit.inputActions.submit).toHaveBeenCalledTimes(1)

    view.rerender(<PdfExamViewer {...kit.props} inputActions={undefined as never} readPdfBytes={vi.fn(async () => new Uint8Array(0))} />)
    await flush()
    expect(screen.getByText(en['pdf.pdfMissing'])).toBeTruthy()
    fireEvent.click(pdfBtn(en['pdf.askPage']))
    await flush()
    expect(kit.inputActions.submit).toHaveBeenCalledTimes(1) // inputActions undefined skips submit
  })

  it('loads host bytes through remote.readExamPdf across envelope shapes and error/empty responses', async () => {
    // 1. Direct payload { data } with host storage and default openPdfDocument runtime loader.
    mocks.openPdfDocument.mockImplementation(async () => makeHarness({ numPages: 2 }).session)
    const base = makeKit({ row: { storage: 'host', key: 'host:exam-a.pdf' }, props: { readPdfBytes: undefined, openDocument: undefined } })
    render(<PdfExamViewer {...base.props} />)
    await flush()
    expect(base.remote.readExamPdf).toHaveBeenCalledWith({ sessionId: 'session-1', fileName: 'exam-a.pdf' })
    expect(screen.getByText(t('pdf.pageIndicator', { page: 1, total: 2 }))).toBeTruthy()
    cleanup()

    // 2. Wrapped { ok: true, value: { data: number[] } } envelope.
    const wrapped = makeKit({ row: { storage: 'host' }, props: { readPdfBytes: undefined, openDocument: undefined } })
    wrapped.remote.readExamPdf.mockResolvedValueOnce({ ok: true, value: { data: [1, 2, 3] } })
    mocks.openPdfDocument.mockImplementationOnce(async () => makeHarness({ numPages: 2 }).session)
    render(<PdfExamViewer {...wrapped.props} />)
    await flush()
    expect(screen.getByText(t('pdf.pageIndicator', { page: 1, total: 2 }))).toBeTruthy()
    cleanup()

    // 3. `{ value: undefined, data }` keeps record.value !== undefined branch false and uses top-level data.
    const valUndef = makeKit({ row: { storage: 'host' }, props: { readPdfBytes: undefined, openDocument: undefined } })
    valUndef.remote.readExamPdf.mockResolvedValueOnce({ value: undefined, data: [9] })
    mocks.openPdfDocument.mockImplementationOnce(async () => makeHarness({ numPages: 2 }).session)
    render(<PdfExamViewer {...valUndef.props} />)
    await flush()
    expect(screen.getByText(t('pdf.pageIndicator', { page: 1, total: 2 }))).toBeTruthy()
    cleanup()

    // 4. `{ data: undefined }` and `{ ok: false }` and `null` yield missing.
    for (const response of [{ data: undefined }, { ok: false }, null] as const) {
      const missingKit = makeKit({ row: { storage: 'host' }, props: { readPdfBytes: undefined, openDocument: undefined } })
      missingKit.remote.readExamPdf.mockResolvedValueOnce(response)
      render(<PdfExamViewer {...missingKit.props} />)
      await flush()
      expect(screen.getByText(en['pdf.pdfMissing'])).toBeTruthy()
      cleanup()
    }

    // 5. Host readExamPdf rejection caught to bytes = null -> missing.
    const throwKit = makeKit({ row: { storage: 'host' }, props: { readPdfBytes: undefined, openDocument: undefined } })
    throwKit.remote.readExamPdf.mockRejectedValueOnce(new Error('fs down'))
    render(<PdfExamViewer {...throwKit.props} />)
    await flush()
    expect(screen.getByText(en['pdf.pdfMissing'])).toBeTruthy()
  })

  it('marks pdfState error when readPdfBytes rejects, openDocument rejects, or indexeddb read throws', async () => {
    const rejectingRead = makeKit({ props: { readPdfBytes: vi.fn(async () => { throw new Error('idb broken') }) } })
    render(<PdfExamViewer {...rejectingRead.props} />)
    await flush()
    expect(screen.getByText(en['pdf.pdfError'])).toBeTruthy()

    cleanup()
    const badBytes = makeKit({ props: { readPdfBytes: vi.fn(async () => PDF_MAGIC) } })
    badBytes.openDocument.mockRejectedValueOnce(new Error('bad pdf header'))
    render(<PdfExamViewer {...badBytes.props} />)
    await flush()
    expect(screen.getByText(en['pdf.pdfError'])).toBeTruthy()

    cleanup()
    const idbThrow = makeKit({ row: { storage: 'indexeddb' }, props: { readPdfBytes: undefined, openDocument: undefined } })
    mocks.readStoredPdfBytes.mockRejectedValueOnce(new Error('idb read failed'))
    render(<PdfExamViewer {...idbThrow.props} />)
    await flush()
    expect(screen.getByText(en['pdf.pdfError'])).toBeTruthy()
  })

  it('ignores late loads after abort, disposes late-opened sessions, and suppresses late errors', async () => {
    let resolveBytes!: (bytes: Uint8Array | null) => void
    const bytesPromise = new Promise<Uint8Array | null>(resolve => { resolveBytes = resolve })
    const kit1 = makeKit({ props: { readPdfBytes: vi.fn(() => bytesPromise) } })
    const view1 = render(<PdfExamViewer {...kit1.props} />)
    view1.unmount()
    await act(async () => {
      resolveBytes(PDF_MAGIC)
      await Promise.resolve()
    })
    expect(kit1.openDocument).not.toHaveBeenCalled()

    // openDocument resolves AFTER unmount -> opened.dispose() called and discarded.
    let resolveOpen!: (s: PdfDocumentSession) => void
    const openPromise = new Promise<PdfDocumentSession>(resolve => { resolveOpen = resolve })
    const lateSession = makeHarness()
    const kit2 = makeKit({ props: { openDocument: vi.fn(() => openPromise) } })
    const view2 = render(<PdfExamViewer {...kit2.props} />)
    await flush()
    view2.unmount()
    await act(async () => {
      resolveOpen(lateSession.session)
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(lateSession.dispose).toHaveBeenCalledTimes(1)

    // readPdfBytes rejects AFTER unmount -> outer load().catch sees aborted signal (L317 path 2) and skips setPdfState.
    let rejectBytes!: (reason: Error) => void
    const lateBytes = new Promise<Uint8Array | null>((_res, rej) => { rejectBytes = rej })
    const kitLoad = makeKit({ props: { readPdfBytes: vi.fn(() => lateBytes) } })
    const viewL = render(<PdfExamViewer {...kitLoad.props} />)
    await flush()
    viewL.unmount()
    await act(async () => {
      rejectBytes(new Error('late bytes fail'))
      await Promise.resolve()
    })

    // openDocument rejects AFTER unmount -> catch sees controller.signal.aborted and does nothing.
    let rejectOpen!: (reason: Error) => void
    const rejectPromise = new Promise<PdfDocumentSession>((_res, rej) => { rejectOpen = rej })
    const kit3 = makeKit({ props: { openDocument: vi.fn(() => rejectPromise) } })
    const view3 = render(<PdfExamViewer {...kit3.props} />)
    await flush()
    view3.unmount()
    await act(async () => {
      rejectOpen(new Error('late fail'))
      await Promise.resolve()
    })

    // Session loaded normally then unmounted -> active.dispose() called via cleanup.
    const kit4 = makeKit()
    const view4 = render(<PdfExamViewer {...kit4.props} />)
    await flush()
    view4.unmount()
    expect(kit4.harness.dispose).toHaveBeenCalledTimes(1)
  })
})

describe('PdfExamViewer: PDF toolbar, zoom, ResizeObserver, and canvas rendering', () => {
  it('navigates pages in setup mode without scheduling progress saves and clamps at bounds', async () => {
    const kit = makeKit({ row: { status: 'not-started', progress: makeProgress({ page: 5, startedAt: 77 }) }, harness: { numPages: 3 } })
    const { container } = render(<PdfExamViewer {...kit.props} />)
    await flush()
    // Initial page 5 is clamped to numPages 3 once session opens.
    expect(container.querySelector('canvas')?.getAttribute('data-page')).toBe('3')
    expect(pdfBtn(en['pdf.nextPage'])).toHaveProperty('disabled', true)
    expect(pdfBtn(en['pdf.prevPage'])).toHaveProperty('disabled', false)

    fireEvent.click(pdfBtn(en['pdf.prevPage']))
    expect(container.querySelector('canvas')?.getAttribute('data-page')).toBe('2')
    fireEvent.click(pdfBtn(en['pdf.nextPage']))
    expect(container.querySelector('canvas')?.getAttribute('data-page')).toBe('3')
    expect(kit.onRecordChange).not.toHaveBeenCalled()
    expect(kit.inputActions.submit).not.toHaveBeenCalled()
  })

  it('schedules progress saves when navigating PDF pages in active mode', async () => {
    vi.useFakeTimers()
    const kit = makeKit({
      row: { status: 'in-progress', progress: makeProgress({ page: 1 }) },
      harness: { numPages: 3 },
    })
    const { container } = render(<PdfExamViewer {...kit.props} />)
    await flush()
    expect(container.querySelector('canvas')?.getAttribute('data-page')).toBe('1')
    fireEvent.click(pdfBtn(en['pdf.nextPage']))
    expect(container.querySelector('canvas')?.getAttribute('data-page')).toBe('2')
    kit.onRecordChange.mockClear()
    await advance(600)
    expect(kit.onRecordChange).toHaveBeenCalled()
  })

  it('handles ResizeObserver undefined, missing entries, zero width, positive width, and clientWidth initial measurement', async () => {
    const prevRO = globalThis.ResizeObserver
    vi.stubGlobal('ResizeObserver', undefined)
    const kitNoRO = makeKit()
    render(<PdfExamViewer {...kitNoRO.props} />)
    await flush()
    expect(kitNoRO.harness.renderCalls.length).toBeGreaterThan(0)
    cleanup()
    vi.stubGlobal('ResizeObserver', prevRO)

    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(650)
    const kitRO = makeKit({ harness: { unitWidth: 612 } })
    render(<PdfExamViewer {...kitRO.props} />)
    await flush()
    const ro = roInstances[roInstances.length - 1] as FakeRO
    expect(ro.observe).toHaveBeenCalledTimes(1)
    // clientWidth = 650 -> scale = (650 - 32) / 612 = 1.0098 -> 101%
    expect(screen.getByText('101%')).toBeTruthy()

    act(() => { ro.cb([]) }) // entries[0] undefined branch
    await flush()
    act(() => { ro.cb([{ contentRect: { width: 0 } }]) }) // first defined, width > 0 false branch
    await flush()
    expect(screen.getByText('101%')).toBeTruthy()

    act(() => { ro.cb([{ contentRect: { width: 10 } }]) }) // scale clamps to 0.35 -> 35%
    await flush()
    expect(screen.getByText('35%')).toBeTruthy()

    act(() => { ro.cb([{ contentRect: { width: 5000 } }]) }) // scale clamps to 3 -> 300%
    await flush()
    expect(screen.getByText('300%')).toBeTruthy()

    const lastRO = roInstances[roInstances.length - 1] as FakeRO
    cleanup()
    expect(lastRO.disconnect).toHaveBeenCalled()
  })

  it('handles unitWidth 0 fallback, manual fit toggling, zoom clamps, and devicePixelRatio variants', async () => {
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 3 })
    const zeroW = makeKit({ harness: { unitWidth: 0 } })
    const { container } = render(<PdfExamViewer {...zeroW.props} />)
    await flush()
    // unitWidth 0 -> fallback 600, containerWidth 720 -> (720-32)/600 = 1.146 -> 115%
    expect(screen.getByText('115%')).toBeTruthy()
    const lastCall = zeroW.harness.renderCalls[zeroW.harness.renderCalls.length - 1] as RenderCall
    expect(lastCall.transform).toEqual([2, 0, 0, 2, 0, 0]) // dpr = min(3, 2) = 2 -> transform added

    // Zoom out once while fitWidth is still true -> covers `fitWidth ? currentScale : manualScale` true on zoomOut.
    fireEvent.click(pdfBtn(en['pdf.zoomOut']))
    await flush()
    expect(pdfBtn(en['pdf.fitWidth']).getAttribute('aria-pressed')).toBe('false')

    // Toggle Fit width ON (`setFitWidth(value => !value)` true update), then Zoom in -> `fitWidth` true branch on zoomIn and turns fitWidth false.
    fireEvent.click(pdfBtn(en['pdf.fitWidth']))
    await flush()
    expect(pdfBtn(en['pdf.fitWidth']).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(pdfBtn(en['pdf.zoomIn']))
    await flush()
    expect(pdfBtn(en['pdf.fitWidth']).getAttribute('aria-pressed')).toBe('false')

    // Continue Zoom in with fitWidth false (`fitWidth` false branch) to clamp at 3.
    for (let i = 0; i < 16; i += 1) {
      fireEvent.click(pdfBtn(en['pdf.zoomIn']))
      await flush()
    }
    expect(screen.getByText('300%')).toBeTruthy()

    // Zoom out repeatedly with fitWidth false below 0.4 to clamp at 0.4 and dpr `|| 1` fallback for devicePixelRatio 0.
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 0 })
    for (let i = 0; i < 22; i += 1) {
      fireEvent.click(pdfBtn(en['pdf.zoomOut']))
      await flush()
    }
    expect(screen.getByText('40%')).toBeTruthy()
    const manualCall = zeroW.harness.renderCalls[zeroW.harness.renderCalls.length - 1] as RenderCall
    expect(manualCall.transform).toBeUndefined()
    expect(container.querySelector('canvas')?.style.width).toBe('1px') // Math.max(1, ...) floor clamp for width 0 viewport
  })

  it('covers pdfErrorDetail on render error / non-Error throws / silent cancel, then clears after good render', async () => {
    const kit = makeKit({ harness: { numPages: 3 } })
    kit.harness.render.mockImplementationOnce(() => ({ promise: Promise.reject(new Error('canvas failed')), cancel: kit.harness.cancel }))
    const { container } = render(<PdfExamViewer {...kit.props} />)
    await flush()
    // pdfState ready so pdf.pdfError appears once without role=status.
    const errorsReady = () => screen.queryAllByText(en['pdf.pdfError']).length
    expect(errorsReady()).toBe(1)
    expect(screen.queryByRole('status')).toBeNull()

    // Next render rejects with plain string -> errorDetail again; also cancelled renders silent.
    kit.harness.render.mockImplementationOnce(() => ({ promise: Promise.reject('string boom'), cancel: kit.harness.cancel }))
    fireEvent.click(pdfBtn(en['pdf.nextPage']))
    await flush()
    expect(errorsReady()).toBe(1)
    expect(kit.harness.cancel).toHaveBeenCalled()

    // Good render first clears the prior detail, then RenderingCancelledException is silent (stays 0).
    fireEvent.click(pdfBtn(en['pdf.prevPage']))
    await flush()
    expect(errorsReady()).toBe(0)
    kit.harness.render.mockImplementationOnce(() => ({
      promise: Promise.reject(Object.assign(new Error('cancelled'), { name: 'RenderingCancelledException' })),
      cancel: kit.harness.cancel,
    }))
    fireEvent.click(pdfBtn(en['pdf.nextPage']))
    await flush()
    expect(errorsReady()).toBe(0)

    // `null` error: error !== null is false branch.
    kit.harness.render.mockImplementationOnce(() => ({ promise: Promise.reject(null), cancel: kit.harness.cancel }))
    fireEvent.click(pdfBtn(en['pdf.zoomIn']))
    await flush()
    expect(errorsReady()).toBe(1)

    // Successful render clears pdfErrorDetail; make cancel() throw in cleanup to hit catch block.
    kit.harness.cancel.mockImplementationOnce(() => { throw new Error('already settled') })
    fireEvent.click(pdfBtn(en['pdf.fitWidth'])) // toggles fitWidth -> re-render (default impl resolves)
    await flush()
    expect(errorsReady()).toBe(0)
    expect(container.querySelector('canvas')).toBeTruthy()
  })

  it('handles cancelled flag before getPage resolves, undefined task on cleanup, and late promise rejection after cancel', async () => {
    const kit = makeKit({ harness: { numPages: 3 } })
    kit.harness.getPage.mockImplementationOnce(() => new Promise<never>(() => {}))
    const { unmount } = render(<PdfExamViewer {...kit.props} />)
    await flush()
    // Ready state, effect 1 waiting on getPage promise -> task undefined when unmount cleanup runs.
    unmount()
    expect(kit.harness.cancel).not.toHaveBeenCalled()

    // Now mount fresh and test: page changes while old getPage pending -> old cancelled===true skips rendering,
    // and a task whose promise rejects after cleanup has cancelled===true (so pdfErrorDetail stays false).
    cleanup()
    const kit2 = makeKit({ harness: { numPages: 3 } })
    let rejectRender!: (reason: Error) => void
    const slowRenderPromise = new Promise((_res, rej) => { rejectRender = rej })
    kit2.harness.render.mockImplementationOnce(() => ({ promise: slowRenderPromise, cancel: kit2.harness.cancel }))
    render(<PdfExamViewer {...kit2.props} />)
    await flush()
    expect(screen.queryByText(en['pdf.pdfError'])).toBeNull()
    fireEvent.click(pdfBtn(en['pdf.nextPage'])) // triggers cleanup of page 1 task (cancel called), cancelled=true for page 1 closure
    await flush()
    await act(async () => {
      rejectRender(new Error('late rejected render'))
      await Promise.resolve()
      await Promise.resolve()
    })
    // Only 1 error detail? Page 2 render resolved with default impl, and late reject should NOT set error.
    expect(screen.queryByText(en['pdf.pdfError'])).toBeNull()
    cleanup()

    // Late getPage resolution after cancel (cancelled === true before task creation).
    const kit3 = makeKit({ harness: { numPages: 3 } })
    let resolveLatePage!: (v: never) => void
    kit3.harness.getPage.mockImplementationOnce(() => new Promise(resolve => { resolveLatePage = resolve as never }))
    render(<PdfExamViewer {...kit3.props} />)
    await flush()
    fireEvent.click(pdfBtn(en['pdf.nextPage']))
    await flush()
    const beforeCount = kit3.harness.render.mock.calls.length
    const { getViewport, getTextContent, render: renderFn } = makeHarness()
    await act(async () => {
      resolveLatePage({ getViewport, getTextContent, render: renderFn } as never)
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(kit3.harness.render.mock.calls.length).toBe(beforeCount)
  })

  it('extracts page text for Ask tutor (skipping non-strings, slicing, trimming), falls back on empty/throw, and skips when not ready', async () => {
    const kit = makeKit()
    const { rerender } = render(<PdfExamViewer {...kit.props} />)
    // While still loading (pdfState === 'loading'), sessionRef is null.
    fireEvent.click(pdfBtn(en['pdf.askPage']))
    await flush()
    expect(kit.inputActions.setDraft).toHaveBeenLastCalledWith(t('pdf.askPageFallbackPrompt', { title: 'Exam A', page: 1 }))

    await flush()
    kit.harness.getTextContent.mockResolvedValueOnce({
      items: [{ str: 'First   part' }, { type: 'span' }, { str: 123 }, { str: 'second' }, { str: '   ' }],
    })
    fireEvent.click(pdfBtn(en['pdf.askPage']))
    await flush()
    expect(kit.inputActions.setDraft).toHaveBeenLastCalledWith(
      t('pdf.askPagePrompt', { title: 'Exam A', page: 1, excerpt: 'First part second' }),
    )

    // Non-string-only items -> excerpt empty -> fallback prompt.
    kit.harness.getTextContent.mockResolvedValueOnce({ items: [{ type: 'mark' }, { str: null }] })
    fireEvent.click(pdfBtn(en['pdf.askPage']))
    await flush()
    expect(kit.inputActions.setDraft).toHaveBeenLastCalledWith(t('pdf.askPageFallbackPrompt', { title: 'Exam A', page: 1 }))

    // getPage rejects -> catch sets excerpt = '' -> fallback prompt.
    kit.harness.getPage.mockRejectedValueOnce(new Error('page gone'))
    fireEvent.click(pdfBtn(en['pdf.askPage']))
    await flush()
    expect(kit.inputActions.setDraft).toHaveBeenLastCalledWith(t('pdf.askPageFallbackPrompt', { title: 'Exam A', page: 1 }))

    // Long excerpt sliced to 1400 characters.
    kit.harness.getTextContent.mockResolvedValueOnce({ items: [{ str: 'x'.repeat(1500) }] })
    fireEvent.click(pdfBtn(en['pdf.askPage']))
    await flush()
    expect(kit.inputActions.setDraft).toHaveBeenLastCalledWith(
      t('pdf.askPagePrompt', { title: 'Exam A', page: 1, excerpt: 'x'.repeat(1400) }),
    )
    expect(kit.inputActions.submit.mock.calls.length).toBeGreaterThanOrEqual(5)
    expect(rerender).toBeDefined()
  })
})

describe('PdfExamViewer: active sheet controls, flags, jump, timer, pause, progress persistence', () => {
  function activeKit(options: { questionCount?: number; progress?: PdfExamProgress; timerMode?: 'countdown' | 'stopwatch'; durationSeconds?: number; row?: Partial<LibraryExamSummary>; props?: Record<string, unknown> } = {}): Kit {
    const qCount = options.questionCount ?? 3
    return makeKit({
      row: {
        status: 'in-progress',
        questionCount: qCount,
        config: makeConfig({
          questionCount: qCount,
          durationSeconds: options.durationSeconds ?? 60,
          timerMode: options.timerMode ?? 'countdown',
        }),
        ...(options.progress !== undefined ? { progress: options.progress } : {}),
        ...options.row,
      },
      props: options.props,
    })
  }

  it('chooses letters, clears active answer, jumps to questions with and without scrollIntoView, toggles flags and pauses', async () => {
    const scrollSpy = vi.fn()
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollSpy })
    const kit = activeKit({ questionCount: 3 })
    render(<PdfExamViewer {...kit.props} />)
    await flush()

    expect(timerText()).toBe(formatTimer(60))
    // Bubble Q2 -> B
    fireEvent.click(bubbleBtn(activeRowGroup(2), 2, 'B'))
    expect(screen.getByText(t('pdf.answeredProgress', { answered: 1, total: 3 }))).toBeTruthy()
    expect(screen.getByText(t('pdf.activeQuestion', { number: 2 })).tagName).toBe('SPAN')
    expect(bubbleBtn(activeRowGroup(2), 2, 'B').getAttribute('aria-pressed')).toBe('true')

    // Jump cell 1 focuses question 1 and scrolls into view.
    fireEvent.click(screen.getByRole('button', { name: t('pdf.jumpToQuestion', { number: 1 }) }))
    expect(scrollSpy).toHaveBeenCalledWith({ block: 'nearest' })
    expect(screen.getByText(t('pdf.activeQuestion', { number: 1 })).tagName).toBe('SPAN')

    // Also cover bubbleNum span click when not paused (sets activeQuestion).
    const row3 = activeRowGroup(3)
    const numSpan = row3.querySelector('span') as HTMLElement
    fireEvent.click(numSpan)
    expect(screen.getByText(t('pdf.activeQuestion', { number: 3 })).tagName).toBe('SPAN')

    // Flag Q3, flag Q1, then unflag Q3.
    fireEvent.click(pdfBtn(en['pdf.flagQuestion']))
    fireEvent.click(screen.getByRole('button', { name: t('pdf.jumpToQuestion', { number: 1 }) }))
    fireEvent.click(pdfBtn(en['pdf.flagQuestion']))
    expect(pdfBtn(en['pdf.flagQuestion']).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(pdfBtn(en['pdf.flagQuestion'])) // removes flag on Q1
    expect(pdfBtn(en['pdf.flagQuestion']).getAttribute('aria-pressed')).toBe('false')

    // Clear Q2 answer after choosing it: jump to Q2 (scrollIntoView undefined branch next).
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: undefined })
    fireEvent.click(bubbleBtn(activeRowGroup(2), 2, 'D'))
    expect(screen.getByText(t('pdf.answeredProgress', { answered: 1, total: 3 }))).toBeTruthy()
    fireEvent.click(pdfBtn(en['pdf.clearAnswer']))
    expect(screen.getByText(t('pdf.answeredProgress', { answered: 0, total: 3 }))).toBeTruthy()

    // Jump to question 2 via jump grid while scrollIntoView is undefined (covers jumpToQuestion guard path 2/2).
    fireEvent.click(screen.getByRole('button', { name: t('pdf.jumpToQuestion', { number: 2 }) }))
    expect(screen.getByText(t('pdf.activeQuestion', { number: 2 })).tagName).toBe('SPAN')
    expect(row3).toBeTruthy()
    fireEvent.click(row3.querySelector('span') as HTMLElement)
    expect(screen.getByText(t('pdf.activeQuestion', { number: 3 })).tagName).toBe('SPAN')

    // Pause shows the paused banner and offers the resume button.
    fireEvent.click(pdfBtn(en['pdf.pause']))
    expect(screen.getByText(en['pdf.pausedBanner'])).toBeTruthy()
    expect(pdfBtn(en['pdf.resumeTimer'])).toBeTruthy()
  })

  it('covers paused/timeUp handler guards, bubbleNum click guards, and stopwatch vs countdown timers', async () => {
    vi.useFakeTimers()
    const kit = activeKit({ questionCount: 2, durationSeconds: 5 })
    render(<PdfExamViewer {...kit.props} />)
    await flush()

    // Countdown ticks down (non-timeUp branch of interval).
    await advance(1000)
    expect(timerText()).toBe(formatTimer(4))

    // BubbleNum click sets activeQuestion 2 while unpaused.
    const r2 = activeRowGroup(2)
    fireEvent.click(r2.querySelector('span') as HTMLElement)

    // 5-second checkpoint timer interval writeProgress with notifyParent = false.
    kit.onRecordChange.mockClear()
    await advance(4000) // reaches t=5s -> also timeUp? durationSeconds 5 and elapsed 1 + 4 = 5 -> timeUp hits here!
    // Let's assert timeUp happened and timer paused.
    expect(screen.getByText(en['pdf.timeUpBanner'])).toBeTruthy()
    expect(timerText()).toBe(formatTimer(0))

    // timeUp true guards on togglePause, chooseLetter, clearActive, toggleFlag via direct handlers:
    invokeClick(pdfBtn(en['pdf.resumeTimer'])) // togglePause sees timeUp -> returns (still timeUp banner, no pause toggle)
    expect(screen.getByText(en['pdf.timeUpBanner'])).toBeTruthy()

    const r1 = activeRowGroup(1)
    invokeClick(bubbleBtn(r1, 1, 'A'))
    expect(screen.getByText(t('pdf.answeredProgress', { answered: 0, total: 2 }))).toBeTruthy()
    invokeClick(pdfBtn(en['pdf.clearAnswer']))
    invokeClick(pdfBtn(en['pdf.flagQuestion']))
    fireEvent.click(r1.querySelector('span') as HTMLElement) // bubbleNum while timeUp/paused -> guard false

    // Pause/resume toggling on a fresh non-expired kit:
    cleanup()
    vi.useRealTimers()
    vi.useFakeTimers()
    const kit2 = activeKit({ questionCount: 2, durationSeconds: 120, progress: makeProgress({ paused: false, elapsedSeconds: 0, answers: {}, flags: [] }) })
    render(<PdfExamViewer {...kit2.props} />)
    await flush()
    fireEvent.click(pdfBtn(en['pdf.pause'])) // pauses, writeProgress with pausedNow true
    expect(screen.getByText(en['pdf.pausedBanner'])).toBeTruthy()
    kit2.onRecordChange.mockClear()
    await advance(3000)
    expect(timerText()).toBe(formatTimer(120)) // interval effect paused branch -> no ticks (countdown remaining stays 120s)

    // While paused: chooseLetter, clearActive, toggleFlag early return via paused branch (not timeUp).
    const r1b = activeRowGroup(1)
    invokeClick(bubbleBtn(r1b, 1, 'B'))
    expect(screen.getByText(t('pdf.answeredProgress', { answered: 0, total: 2 }))).toBeTruthy()
    invokeClick(pdfBtn(en['pdf.flagQuestion']))
    invokeClick(pdfBtn(en['pdf.clearAnswer']))
    fireEvent.click(r1b.querySelector('span') as HTMLElement)

    // Resume via en['pdf.resumeTimer'] button.
    fireEvent.click(pdfBtn(en['pdf.resumeTimer']))
    expect(screen.queryByText(en['pdf.pausedBanner'])).toBeNull()
    await advance(2000)
    expect(timerText()).toBe(formatTimer(120 - 2)) // countdown clock shows remaining seconds

    // 5s checkpoint interval runs with notifyParent=false when not paused & not timeUp:
    kit2.onRecordChange.mockClear()
    await advance(5000)
    expect(kit2.remote.savePdfExamProgress).toHaveBeenCalled() // writes mirror to host
    expect(kit2.onRecordChange).not.toHaveBeenCalled() // notifyParent false skips parent callback (save resolves undefined anyway)
  })

  it('runs stopwatch counting up and handles remainingSeconds clamp to 0 for over-budget elapsed progress', async () => {
    vi.useFakeTimers()
    const kit = activeKit({
      timerMode: 'stopwatch',
      durationSeconds: 100,
      progress: makeProgress({ elapsedSeconds: 40, paused: false }),
    })
    render(<PdfExamViewer {...kit.props} />)
    await flush()
    expect(timerText()).toBe(formatTimer(40)) // stopwatch clock = elapsedSeconds
    await advance(2000)
    expect(timerText()).toBe(formatTimer(42))

    cleanup()
    const overBudget = activeKit({
      timerMode: 'countdown',
      durationSeconds: 30,
      progress: makeProgress({ elapsedSeconds: 500 }),
    })
    render(<PdfExamViewer {...overBudget.props} />)
    await flush()
    expect(timerText()).toBe(formatTimer(0)) // remainingSeconds clamped to 0
  })

  it('mirrors progress to host with envelope shapes and flushes pending saves on unmount or debounce', async () => {
    vi.useFakeTimers()
    const hostState = makePracticeState({ xp: 99 })
    const kit = activeKit({
      questionCount: 2,
      progress: makeProgress({ startedAt: 111, elapsedSeconds: 4 }),
      row: { lastResult: makeResult() },
      props: { history: [{ completedAt: 1, correct: 2, wrong: 0, blank: 0, net: 2 } satisfies PdfExamHistoryPoint] },
    })
    render(<PdfExamViewer {...kit.props} />)
    await flush()

    kit.remote.savePdfExamProgress.mockResolvedValueOnce({ ok: true, value: hostState }) // unwrapValue via value branch
    fireEvent.click(bubbleBtn(activeRowGroup(1), 1, 'C')) // schedules debounced save in 600ms
    await advance(100)
    expect(kit.onRecordChange).not.toHaveBeenCalled()

    // Toggle pause clears pending save timer and writes immediately -> `clearSaveTimer` true branch.
    kit.onRecordChange.mockClear()
    fireEvent.click(pdfBtn(en['pdf.pause']))
    await flush()
    expect(kit.onRecordChange).toHaveBeenCalledTimes(2)
    expect(kit.onRecordChange.mock.calls[0]).toHaveLength(1)
    expect(kit.onRecordChange.mock.calls[1]?.[1]).toBe(hostState)
    const savedRec = kit.onRecordChange.mock.calls[0]?.[0] as PdfExamRecord
    expect(savedRec.progress?.startedAt).toBe(111)
    expect(savedRec.history).toHaveLength(1)

    // Response shapes: direct PracticeState object (`'value' in record` false -> returns response itself),
    // `{ value: undefined, ... }` (`record.value !== undefined` false -> returns response itself).
    kit.remote.savePdfExamProgress.mockReset()
    kit.remote.savePdfExamProgress.mockResolvedValueOnce(hostState)
    kit.onRecordChange.mockClear()
    fireEvent.click(pdfBtn(en['pdf.resumeTimer'])) // paused -> unpaused (writes progress)
    await flush()
    expect(kit.onRecordChange).toHaveBeenCalledTimes(2)
    expect(kit.onRecordChange.mock.calls[1]?.[1]).toBe(hostState)

    // Dirty again, then unmount while timer pending -> cleanup flushes dirty in-progress snapshot.
    fireEvent.click(bubbleBtn(activeRowGroup(1), 1, 'E'))
    kit.onRecordChange.mockClear()
    // Use RTL unmount from latest render? render above returned cleanup-managed view; query root via cleanup is enough,
    // so explicitly unmount by rendering with container handle: instead advance 600ms after choosing letter to fire timer callback.
    await advance(600)
    expect(kit.onRecordChange.mock.calls.some(call => (call[0] as PdfExamRecord).progress?.answers['1'] === 'E')).toBe(true)
  })

  it('handles debounced timer firing, unmount flush when dirty, handleBack in active vs setup/key modes, and save catch', async () => {
    vi.useFakeTimers()
    const kit = activeKit({ questionCount: 2 })
    kit.remote.savePdfExamProgress.mockRejectedValue(new Error('host offline')) // exercises `.catch(() => undefined)` in writeProgress
    const { unmount } = render(<PdfExamViewer {...kit.props} />)
    await flush()

    // chooseLetter -> schedules save (dirtyStatusRef set, saveTimerRef set) -> advance 600ms fires timer callback with pending !== undefined.
    fireEvent.click(bubbleBtn(activeRowGroup(1), 1, 'A'))
    kit.onRecordChange.mockClear()
    await advance(600)
    expect(kit.onRecordChange).toHaveBeenCalledTimes(1)

    // Dirty again, then Back from active mode (`handleBack` active branch flushes immediately).
    fireEvent.click(bubbleBtn(activeRowGroup(1), 1, 'B'))
    kit.onRecordChange.mockClear()
    fireEvent.click(pdfBtn(en['pdf.backToLibrary']))
    expect(kit.onBack).toHaveBeenCalledTimes(1)
    expect(kit.onRecordChange).toHaveBeenCalledTimes(1)
    expect(kit.onRecordChange.mock.calls[0]?.[0]).toMatchObject({ status: 'in-progress' })

    // Re-render fresh in active mode, dirty, and unmount -> unmount flush (dirtyStatusRef.status !== undefined).
    cleanup()
    const kitDirty = activeKit({ questionCount: 2 })
    const mounted = render(<PdfExamViewer {...kitDirty.props} />)
    await flush()
    fireEvent.click(bubbleBtn(activeRowGroup(1), 1, 'C'))
    kitDirty.onRecordChange.mockClear()
    mounted.unmount()
    expect(kitDirty.onRecordChange).toHaveBeenCalledTimes(1)
    expect(kitDirty.remote.savePdfExamProgress).toHaveBeenCalled()
    await flush()

    // Unmount with nothing dirty -> flushProgress returns early on `status === undefined`.
    cleanup()
    const kitClean = activeKit({ questionCount: 2 })
    const cleanView = render(<PdfExamViewer {...kitClean.props} />)
    await flush()
    kitClean.onRecordChange.mockClear()
    cleanView.unmount()
    expect(kitClean.onRecordChange).not.toHaveBeenCalled()
    expect(unmount).toBeDefined()
  })
})

describe('PdfExamViewer: answer key step, validation, scoring, history, review, and new attempt', () => {
  async function enterKeyMode(kit: Kit): Promise<void> {
    render(<PdfExamViewer {...kit.props} />)
    await flush()
    fireEvent.click(pdfBtn(en['finish']))
    expect(screen.getByText(en['pdf.keyHeading'])).toBeTruthy()
  }

  function finishBtn(): HTMLElement {
    return pdfBtn(en['pdf.finishScoring'])
  }

  function validateBtn(): HTMLElement {
    return pdfBtn(en['pdf.validateKey'])
  }

  it('supports paste and tap tabs, paste change/clear/errors, Validate branches, Back to sheet, and Finish with dirty flush', async () => {
    const kit = makeKit({
      row: { status: 'in-progress', config: makeConfig({ questionCount: 2, choiceCount: 4 }), questionCount: 2 },
    })
    render(<PdfExamViewer {...kit.props} />)
    await flush()

    // Enter active progress dirty -> Finish flushes dirty (`dirtyStatusRef.current !== undefined` true).
    fireEvent.click(bubbleBtn(activeRowGroup(1), 1, 'A'))
    fireEvent.click(pdfBtn(en['finish']))
    expect(screen.getByText(en['pdf.keyHeading'])).toBeTruthy()
    expect(screen.getByText(t('pdf.keyFilled', { filled: 0, total: 2 }))).toBeTruthy()

    // Validate with empty pasteText & incomplete keyMap -> keyTab === 'paste' true, pasteText.trim() !== '' false -> bottom branch incomplete.
    fireEvent.click(validateBtn())
    expect(screen.getByText(t('pdf.keyMissingNotice', { missing: 2, total: 2 }))).toBeTruthy()

    // Type invalid key text -> pasteError alert, Validate takes `parsed.error !== undefined && !== 'empty'` branch.
    const pasteArea = screen.getByLabelText(en['pdf.keyPasteLabel']) as HTMLTextAreaElement
    fireEvent.change(pasteArea, { target: { value: 'ZZ' } })
    expect(screen.getByRole('alert').textContent).toBe(en['pdf.keyPasteError'])
    fireEvent.click(validateBtn())
    expect(screen.getByText(t('pdf.keyMissingNotice', { missing: 2, total: 2 }))).toBeTruthy()

    // Partial valid text `'A'` -> `parsed.error !== undefined` false, incomplete key -> missing 1.
    fireEvent.change(pasteArea, { target: { value: 'A' } })
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(validateBtn())
    expect(screen.getByText(t('pdf.keyMissingNotice', { missing: 1, total: 2 }))).toBeTruthy()

    // Complete paste `'AC'` -> hasCompleteAnswerKey true via validateKeyNow branch 1.
    fireEvent.change(pasteArea, { target: { value: 'AC' } })
    fireEvent.click(validateBtn())
    expect(screen.getByText(en['pdf.keyValidNotice'])).toBeTruthy()

    // Whitespace-only change clears pasteError and keyMap.
    fireEvent.change(pasteArea, { target: { value: '   ' } })
    expect(screen.getByText(t('pdf.keyFilled', { filled: 0, total: 2 }))).toBeTruthy()

    // Tap tab: switch, tap letters, check validateKeyNow bottom branch with keyTab === 'paste' false.
    fireEvent.click(pdfBtn(en['pdf.keyTabTap']))
    expect(screen.getByText(en['pdf.keyTapHint'])).toBeTruthy()
    const tapRow1Letter = screen.getAllByRole('button', { name: t('pdf.bubbleAriaLabel', { number: 1, letter: 'B' }) })[0] as HTMLElement
    fireEvent.click(tapRow1Letter)
    expect(tapRow1Letter.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(validateBtn()) // keyTab === 'paste' false, keyMap incomplete -> bottom incomplete branch
    expect(screen.getByText(t('pdf.keyMissingNotice', { missing: 1, total: 2 }))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('pdf.bubbleAriaLabel', { number: 2, letter: 'D' }) }))
    fireEvent.click(validateBtn()) // complete -> valid notice via bottom branch
    expect(screen.getByText(en['pdf.keyValidNotice'])).toBeTruthy()

    // Switch back to paste tab with empty pasteText but complete keyMap -> bottom hasCompleteAnswerKey true.
    fireEvent.click(pdfBtn(en['pdf.keyTabPaste']))
    fireEvent.click(validateBtn())
    expect(screen.getByText(en['pdf.keyValidNotice'])).toBeTruthy()

    // Back to sheet returns to active mode; then Finish with no dirty status covers `dirtyStatusRef.current === undefined`.
    fireEvent.click(pdfBtn(en['pdf.backToSheet']))
    expect(screen.getByTestId('pdf-timer')).toBeTruthy()
    fireEvent.click(pdfBtn(en['finish']))
    expect(screen.getByText(en['pdf.keyHeading'])).toBeTruthy()
  })

  it('finishScoring rejects incomplete keys without calling host grade', async () => {
    const kit = makeKit({ row: { status: 'in-progress', questionCount: 2, config: makeConfig({ questionCount: 2 }) } })
    await enterKeyMode(kit)
    fireEvent.click(finishBtn())
    await flush()
    expect(screen.getByText(t('pdf.keyMissingNotice', { missing: 2, total: 2 }))).toBeTruthy()
    expect(kit.remote.gradePdfExam).not.toHaveBeenCalled()
    expect(screen.getByText(en['pdf.keyHeading'])).toBeTruthy()
  })

  it('finishScoring uses Host grading result with hostRecord history and disables buttons while scoring is busy', async () => {
    let resolveGrade!: (v: unknown) => void
    const kit = makeKit({ row: { key: 'host:exam-a.pdf', status: 'in-progress', questionCount: 2, config: makeConfig({ questionCount: 2, yksPenalty: false }) } })
    kit.remote.gradePdfExam.mockImplementation(() => new Promise(resolve => { resolveGrade = resolve }))
    await enterKeyMode(kit)

    // Type complete key via paste `'AB'`
    fireEvent.change(screen.getByLabelText(en['pdf.keyPasteLabel']), { target: { value: 'AB' } })
    fireEvent.click(finishBtn())
    await flush()
    expect(kit.remote.gradePdfExam).toHaveBeenCalledTimes(1)
    expect(validateBtn()).toHaveProperty('disabled', true)
    expect(finishBtn()).toHaveProperty('disabled', true)

    const hostResult = makeResult({ correct: 2, wrong: 0, blank: 0, net: 2, answers: { '1': 'A', '2': 'B' }, answerKey: { '1': 'A', '2': 'B' }, completedAt: 900 })
    const hostRec = makeRecord({ key: 'host:exam-a.pdf', status: 'completed', lastResult: hostResult, history: [{ completedAt: 900, correct: 2, wrong: 0, blank: 0, net: 2 }] })
    const hostState = makePracticeState({ pdfExams: [hostRec] })
    await act(async () => {
      resolveGrade({ ok: true, value: { state: hostState, result: hostResult } })
      for (let i = 0; i < 6; i += 1) await Promise.resolve()
    })

    // Review mode renders from hostResult; hostRecord from hostState.pdfExams passed to onRecordChange together with hostState.
    expect(screen.getByText(en['pdf.reviewModeLabel'])).toBeTruthy()
    expect(screen.queryByText(en['pdf.yksPenaltyOn'])).toBeNull() // yksPenalty false branch
    expect(kit.onRecordChange).toHaveBeenLastCalledWith(hostRec, hostState)
    expect(activeRowGroup(1).getAttribute('data-review')).toBe('correct')
    expect(activeRowGroup(2).getAttribute('data-review')).toBe('correct')
    expect(screen.getByText(en['pdf.netLabel']).parentElement?.textContent).toBe(`${formatNet(2)}${en['pdf.netLabel']}`)
  })

  it('finishScoring host-success without matching hostRecord, hostRecord without history, and hostState.pdfExams undefined', async () => {
    // Case A: hostResult returned, `state` missing on payload -> hostState undefined; review bubbles for chosen/key mismatches & extra keyLetter undefined.
    const result = makeResult({ correct: 0, wrong: 1, blank: 0, net: -0.25, answers: { '1': 'B' }, answerKey: {} }) // keyLetter undefined, chosen 'B'
    const kitA = makeKit({
      row: {
        status: 'in-progress', questionCount: 1, config: makeConfig({ questionCount: 1, yksPenalty: true }),
      },
      props: { history: [{ completedAt: 1, correct: 1, wrong: 0, blank: 0, net: 1 }] },
    })
    kitA.remote.gradePdfExam.mockResolvedValueOnce({ result }) // `value` not in record, `payload` is `{ result }`, `payload.state` undefined -> hostState undefined
    await enterKeyMode(kitA)
    fireEvent.change(screen.getByLabelText(en['pdf.keyPasteLabel']), { target: { value: 'B' } })
    fireEvent.click(finishBtn())
    await flush()
    expect(screen.getByText(en['pdf.yksPenaltyOn'])).toBeTruthy()
    expect(activeRowGroup(1).getAttribute('data-review')).toBe('wrong')
    expect(activeRowGroup(1).textContent).toContain('✗')
    expect(screen.getByText(formatNet(-0.25))).toBeTruthy()
    expect(kitA.onRecordChange).toHaveBeenCalledWith(expect.objectContaining({ status: 'completed' }), undefined)

    // Case B: hostState defined with `pdfExams` containing hostRecord for key but hostRecord.history undefined -> fallback history from priorHistory (historyCache initial prop history defined -> left of `historyCache ?? history` and right...).
    const stNoPdfExams = makePracticeState()
    const kitB = makeKit({ row: { status: 'in-progress', key: 'host:exam-a.pdf', questionCount: 1, config: makeConfig({ questionCount: 1 }) } })
    kitB.remote.gradePdfExam.mockResolvedValueOnce({ state: stNoPdfExams, result: makeResult({ correct: 1, wrong: 0, blank: 0, net: 1, answers: { '1': 'A' }, answerKey: { '1': 'A' } }) })
    await enterKeyMode(kitB)
    fireEvent.change(screen.getByLabelText(en['pdf.keyPasteLabel']), { target: { value: 'A' } })
    fireEvent.click(finishBtn())
    await flush()
    const recB = kitB.onRecordChange.mock.calls.find(c => (c[0] as PdfExamRecord).status === 'completed')?.[0] as PdfExamRecord
    expect(recB.history).toHaveLength(1)
    expect(recB.history?.[0]?.net).toBe(1)

    // Case C: hostRecord found via state.pdfExams with history defined (hostRecord?.history non-undefined left branch of `??`) and `pdfExams` undefined branch separately.
    const stPdfExamsUndef = makePracticeState({ pdfExams: undefined })
    const kitC = makeKit({ row: { status: 'in-progress', key: 'host:exam-a.pdf', questionCount: 1, config: makeConfig({ questionCount: 1 }) } })
    kitC.remote.gradePdfExam.mockResolvedValueOnce({ state: stPdfExamsUndef, result: makeResult({ correct: 1, wrong: 0, blank: 0, net: 1, completedAt: 444 }) })
    await enterKeyMode(kitC)
    fireEvent.change(screen.getByLabelText(en['pdf.keyPasteLabel']), { target: { value: 'A' } })
    fireEvent.click(finishBtn())
    await flush()
    const recC = kitC.onRecordChange.mock.calls.find(c => (c[0] as PdfExamRecord).status === 'completed')?.[0] as PdfExamRecord
    expect(recC.history?.[0]?.completedAt).toBe(444)

    // Case D: hostRecord present with explicit history array -> uses hostRecord.history directly.
    const historyFromRec = [{ completedAt: 7, correct: 1, wrong: 0, blank: 0, net: 1 }, { completedAt: 8, correct: 2, wrong: 0, blank: 0, net: 2 }]
    const recInState = makeRecord({ key: 'host:exam-a.pdf', status: 'completed', history: historyFromRec })
    const kitD = makeKit({ row: { status: 'in-progress', key: 'host:exam-a.pdf', questionCount: 1, config: makeConfig({ questionCount: 1 }) } })
    kitD.remote.gradePdfExam.mockResolvedValueOnce({ state: makePracticeState({ pdfExams: [recInState] }), result: makeResult() })
    await enterKeyMode(kitD)
    fireEvent.change(screen.getByLabelText(en['pdf.keyPasteLabel']), { target: { value: 'A' } })
    fireEvent.click(finishBtn())
    await flush()
    expect(kitD.onRecordChange).toHaveBeenLastCalledWith(recInState, expect.any(Object))
  })

  it('finishScoring local fallback on undefined payload, `{ result: undefined }` object payload, or rejected gradePdfExam; slices history to 30 and reviews all bubble marks', async () => {
    for (const mode of ['undefined-payload', 'object-no-result', 'reject'] as const) {
      cleanup()
      const priorHist = Array.from({ length: 35 }, (_, i) => ({ completedAt: i, correct: 1, wrong: 0, blank: 0, net: 1 }))
      const kit = makeKit({
        row: {
          key: 'idb:local-a.pdf', storage: 'indexeddb', badge: 'uploaded', questionCount: 3,
          config: makeConfig({ questionCount: 3, yksPenalty: true }),
        },
        props: mode === 'undefined-payload' ? { history: priorHist } : {},
      })
      // Also verify idb key prefix path when storage is indexeddb & row.key does NOT start with `idb:`!
      const rowNoPrefix = makeRow({ key: 'raw-idb-key.pdf', fileName: 'raw-idb-key.pdf', storage: 'indexeddb', badge: 'uploaded', questionCount: 3, config: makeConfig({ questionCount: 3 }), status: 'in-progress' })
      const customProps = { ...kit.props, row: rowNoPrefix } as PdfExamViewerProps
      if (mode === 'undefined-payload') kit.remote.gradePdfExam.mockResolvedValueOnce(undefined)
      if (mode === 'object-no-result') kit.remote.gradePdfExam.mockResolvedValueOnce({ result: undefined })
      if (mode === 'reject') {
        kit.remote.gradePdfExam.mockRejectedValueOnce(new Error('grade offline'))
        kit.remote.savePdfExamProgress.mockRejectedValue(new Error('save offline'))
      }

      render(<PdfExamViewer {...customProps} />)
      await flush()
      // Answer Q1 right (A), Q2 wrong (B when key C), leave Q3 blank!
      fireEvent.click(bubbleBtn(activeRowGroup(1), 1, 'A'))
      fireEvent.click(bubbleBtn(activeRowGroup(2), 2, 'B'))
      expect(screen.getByText(t('pdf.answeredProgress', { answered: 2, total: 3 }))).toBeTruthy()
      fireEvent.click(pdfBtn(en['finish']))

      fireEvent.change(screen.getByLabelText(en['pdf.keyPasteLabel']), { target: { value: 'ACB' } }) // keys 1:A 2:C 3:B
      fireEvent.click(finishBtn())
      await flush()

      expect(screen.getByText(en['pdf.correctLabel'])).toBeTruthy()
    expect(screen.getByText(en['pdf.wrongLabel'])).toBeTruthy()
    expect(screen.getByText(en['pdf.blankLabel'])).toBeTruthy()
      expect(screen.getByText(en['pdf.yksPenaltyOn'])).toBeTruthy()
      expect(activeRowGroup(1).getAttribute('data-review')).toBe('correct')
      expect(activeRowGroup(2).getAttribute('data-review')).toBe('wrong')
      expect(activeRowGroup(3).getAttribute('data-review')).toBe('blank')
      expect(activeRowGroup(3).textContent).toContain('—')
      expect(mocks.cachePdfRecord).toHaveBeenCalledWith(expect.objectContaining({
        key: 'idb:raw-idb-key.pdf', // `idb:${row.fileName}` branch for storage indexeddb without `idb:` prefix!
        status: 'completed',
      }))
      const saved = mocks.cachePdfRecord.mock.calls[mocks.cachePdfRecord.mock.calls.length - 1]?.[0] as PdfExamRecord
      if (mode === 'undefined-payload') expect(saved.history).toHaveLength(30) // `.slice(-30)` on priorHistory of 35 + 1
      else expect(saved.history).toHaveLength(1) // historyCache/history undefined -> `?? []` path
      expect(saved.lastResult?.blank).toBe(1)
      expect(saved.lastResult?.wrong).toBe(1)
      expect(saved.lastResult?.correct).toBe(1)
    }
  })

  it('renders initial review mode (including yksPenalty true/false), Start new attempt flow with persisted lastResult/history in progress writes, and `status: completed` without lastResult -> setup', async () => {
    // Initial review mode from completed row with lastResult & initial keyMap from answerKey.
    const res = makeResult({
      answers: { '1': 'A' }, answerKey: { '1': 'A' }, correct: 1, wrong: 0, blank: 0, net: 1, wrongItems: [], blankItems: [],
    })
    const kit = makeKit({
      row: { status: 'completed', lastResult: res, questionCount: 1, config: makeConfig({ questionCount: 1, yksPenalty: true }) },
      props: { history: undefined },
    })
    render(<PdfExamViewer {...kit.props} />)
    await flush()
    expect(screen.getByText(en['pdf.reviewModeLabel'])).toBeTruthy()
    expect(activeRowGroup(1).getAttribute('data-review')).toBe('correct')
    expect(activeRowGroup(1).textContent).toContain('✓')

    // Start new attempt -> setup; Begin exam -> writeProgress with current.lastResult !== undefined AND historyCache !== undefined (setHistoryCache initial prop undefined? historyCache initial undefined unless history prop set)
    // Give history via `history` prop by re-rendering? Instead just check lastResult !== undefined branch here and historyCache via scoring flow below.
    fireEvent.click(pdfBtn(en['pdf.newAttempt']))
    expect(screen.getByText(en['pdf.setupHeading'])).toBeTruthy()
    fireEvent.click(pdfBtn(en['pdf.beginExam']))
    await flush()
    const inProg = kit.onRecordChange.mock.calls.map(c => c[0] as PdfExamRecord).find(r => r.status === 'in-progress') as PdfExamRecord
    expect(inProg.lastResult).toEqual(res)

    // Completed row WITHOUT lastResult -> `initialModeFor` returns setup (`row.lastResult !== undefined` false and `row.status === 'completed' ? row.lastResult : undefined` undefined lastResult).
    cleanup()
    const kitCompletedNoRes = makeKit({ row: { status: 'completed', lastResult: undefined } })
    render(<PdfExamViewer {...kitCompletedNoRes.props} />)
    expect(screen.getByText(en['pdf.setupHeading'])).toBeTruthy()
  })

  it('carries historyCache from a prior scored attempt into subsequent progress writes and second attempt history', async () => {
    const kit = makeKit({ row: { questionCount: 1, config: makeConfig({ questionCount: 1 }) } })
    kit.remote.gradePdfExam.mockResolvedValueOnce({ result: makeResult({ correct: 1, wrong: 0, blank: 0, net: 1, completedAt: 123 }), state: makePracticeState() })
    render(<PdfExamViewer {...kit.props} />)
    await flush()
    fireEvent.click(pdfBtn(en['pdf.beginExam']))
    await flush()
    fireEvent.click(pdfBtn(en['finish']))
    fireEvent.change(screen.getByLabelText(en['pdf.keyPasteLabel']), { target: { value: 'A' } })
    fireEvent.click(finishBtn())
    await flush()
    expect(screen.getByText(en['pdf.reviewModeLabel'])).toBeTruthy()

    // startNewAttempt resets state to setup and Begin writes progress with lastResult & historyCache non-undefined.
    kit.onRecordChange.mockClear()
    fireEvent.click(pdfBtn(en['pdf.newAttempt']))
    fireEvent.click(pdfBtn(en['pdf.beginExam']))
    await flush()
    const rec = kit.onRecordChange.mock.calls.map(c => c[0] as PdfExamRecord).find(r => r.status === 'in-progress') as PdfExamRecord
    expect(rec.history).toHaveLength(1)
    expect(rec.lastResult?.net).toBe(1)
  })

  it('handles Back to library in review mode via flushProgress (clean) and handleBack else-branch in key mode', async () => {
    const kit = makeKit({ row: { status: 'completed', lastResult: makeResult() } })
    render(<PdfExamViewer {...kit.props} />)
    await flush()
    const backButtons = screen.getAllByRole('button', { name: en['pdf.backToLibrary'] })
    expect(backButtons.length).toBe(2)
    fireEvent.click(backButtons[0] as HTMLElement)
    expect(kit.onBack).toHaveBeenCalledTimes(1)
  })
})
