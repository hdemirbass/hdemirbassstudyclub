import { access, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Service, type Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import ExamEngine from '../src/ExamEngine.ts'
import { ExamLibraryError, ExamLibraryStore } from '../src/exam-library.ts'
import { emptyPracticeState } from '../src/logic.ts'
import { DEFAULT_PDF_QUESTION_COUNT } from '../src/optical.ts'
import { examEngineDomain, practiceStateSchema } from '../src/schema.ts'
import type {
  ExamCategory, ExamPack, LibraryExamSummary, PdfExamConfig, PdfExamRecord, PdfExamResult, PracticeState,
} from '../src/types.ts'

/** Unwrap a value expected by the test to be present, failing with a clear message otherwise. */
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('expected test value to be defined')
  return value
}

const SESSION_ID = 'session-pdf-unit' as SessionId
const SECOND_SESSION_ID = 'session-pdf-unit-2' as SessionId
const FOREIGN_SESSION_ID = 'session-not-in-workspace' as SessionId
const WORKSPACE_ID = 'workspace-pdf-unit' as WorkspaceId
const PDF_BYTES = new TextEncoder().encode('%PDF-1.7\n%host unit test pdf bytes\n%%EOF\n')
const PDF_BASE64 = Buffer.from(PDF_BYTES).toString('base64')

interface CardActionRegistration {
  readonly act: (agent: unknown, proposal: { details: Record<string, unknown>; cardId: string }, verb: string) => Promise<Record<string, unknown>>
}

interface Harness {
  readonly engine: ExamEngine
  readonly store: ExamLibraryStore
  readonly rows: Map<WorkspaceId, PracticeState>
  remoteAllows: (subject: { kind: string; id: string }) => boolean
  memberships: Array<{ id: WorkspaceId; sessionIds: SessionId[] }>
  tablePutFailures: number
}

let tempRoot = ''
let harness: Harness

beforeEach(async () => {
  tempRoot = await realpath(await mkdtemp(path.join(os.tmpdir(), 'dsh-exam-engine-pdf-')))
  harness = createHarness(path.join(tempRoot, 'sandbox'))
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(tempRoot, { recursive: true, force: true })
})

function makeFakeDomain(rows: Map<WorkspaceId, PracticeState>, h?: { tablePutFailures?: number }): Domain<typeof examEngineDomain> {
  return {
    table: (name: string) => {
      if (name !== 'workspaces') throw new Error(`Unexpected domain table ${name}`)
      return {
        get: (key: WorkspaceId): PracticeState | undefined => rows.get(key),
        put: async (key: WorkspaceId, value: PracticeState): Promise<void> => {
          if (h !== undefined && (h.tablePutFailures ?? 0) > 0) {
            h.tablePutFailures = (h.tablePutFailures ?? 1) - 1
            throw new Error('simulated storage failure')
          }
          rows.set(key, structuredClone(value))
        },
        delete: async (key: WorkspaceId): Promise<void> => { rows.delete(key) },
      }
    },
    close: async () => {},
  } as never as Domain<typeof examEngineDomain>
}

function buildEngine(options: {
  domain: Domain<typeof examEngineDomain>
  memberships: Array<{ id: WorkspaceId; sessionIds: SessionId[] }>
  remoteAllows: (subject: { kind: string; id: string }) => boolean
  store?: ExamLibraryStore
}): ExamEngine {
  const ctx = {
    reflect: { provide: () => {} },
    storageDomain: { open: vi.fn(async () => options.domain) },
    effect: () => {},
    actionCards: { register: () => () => {} },
    systemPrompt: { section: () => () => {} },
    workspaceRegistry: { list: () => options.memberships },
    remoteAccess: { allows: options.remoteAllows },
  } as never as Context

  const engine = new ExamEngine(ctx)
  const internals = engine as never as { domain: Domain<typeof examEngineDomain>; libraryStore?: ExamLibraryStore }
  internals.domain = options.domain
  if (options.store !== undefined) internals.libraryStore = options.store
  return engine
}

function createHarness(rootDir: string): Harness {
  const store = new ExamLibraryStore(rootDir)
  const rows = new Map<WorkspaceId, PracticeState>()
  const state: Pick<Harness, 'remoteAllows' | 'memberships' | 'tablePutFailures'> = {
    remoteAllows: () => true,
    memberships: [
      { id: WORKSPACE_ID, sessionIds: [SESSION_ID, SECOND_SESSION_ID] },
      { id: 'workspace-other' as WorkspaceId, sessionIds: [FOREIGN_SESSION_ID] },
    ],
    tablePutFailures: 0,
  }
  // Use a small mutable state object so remoteAccess/workspace mocks read current values.
  const ctx = {
    reflect: { provide: () => {} },
    storageDomain: { open: vi.fn(async () => makeFakeDomain(rows, state)) },
    effect: () => {},
    actionCards: { register: () => () => {} },
    systemPrompt: { section: () => () => {} },
    workspaceRegistry: { list: () => state.memberships },
    remoteAccess: { allows: (subject: { kind: string; id: string }) => state.remoteAllows(subject) },
  } as never as Context
  const engine = new ExamEngine(ctx)
  const internals = engine as never as { domain: Domain<typeof examEngineDomain>; libraryStore: ExamLibraryStore }
  internals.domain = makeFakeDomain(rows, state)
  internals.libraryStore = store
  return {
    engine, store, rows,
    get remoteAllows() { return state.remoteAllows },
    set remoteAllows(fn) { state.remoteAllows = fn },
    get memberships() { return state.memberships },
    set memberships(value) { state.memberships = value },
    get tablePutFailures() { return state.tablePutFailures },
    set tablePutFailures(value) { state.tablePutFailures = value },
  }
}

function config(overrides: Partial<PdfExamConfig> = {}): PdfExamConfig {
  return {
    questionCount: 4, choiceCount: 4, timerMode: 'countdown', durationSeconds: 600, yksPenalty: true, ...overrides,
  }
}

function progress(overrides: Partial<NonNullable<PdfExamRecord['progress']>> = {}): NonNullable<PdfExamRecord['progress']> {
  return {
    answers: { '1': 'B', '3': 'A' }, flags: [3], page: 2, elapsedSeconds: 45, paused: false, startedAt: 1000, updatedAt: 2000,
    ...overrides,
  }
}

describe('ExamEngine service lifecycle and Host-only PDF endpoints', () => {
  it('Service.init opens domain, registers flashcard action card and prompt section, and cleans up disposables', async () => {
    const rows = new Map<WorkspaceId, PracticeState>()
    const domainClose = vi.fn(async () => {})
    const domain = makeFakeDomain(rows)
    const closeableDomain = { ...domain, close: domainClose } as never as Domain<typeof examEngineDomain>
    const disposables: Array<() => void> = []
    const cardRegs: CardActionRegistration[] = []
    const promptSection = vi.fn()
    const domainOpen = vi.fn(async () => closeableDomain)

    const ctx = {
      reflect: { provide: () => {} },
      storageDomain: { open: domainOpen },
      effect: (setup: () => () => void) => { disposables.push(setup()) },
      actionCards: {
        register: (reg: CardActionRegistration) => { cardRegs.push(reg); return () => {} },
        record: vi.fn(),
      },
      systemPrompt: {
        section: (...args: unknown[]) => { promptSection(...args); return () => {} },
      },
      workspaceRegistry: { list: () => [{ id: WORKSPACE_ID, sessionIds: [SESSION_ID] }] },
      remoteAccess: { allows: () => true },
    } as never as Context

    const service = new ExamEngine(ctx)
    expect(service.typertRemote.namespace).toBe('examEngine')
    const initHook = must((service as never as { [key: symbol]: (() => Promise<void>) | undefined })[Service.init])
    expect(initHook).toBeTypeOf('function')
    await initHook.call(service)
    expect(domainOpen).toHaveBeenCalledWith(examEngineDomain)
    expect(cardRegs).toHaveLength(1)
    expect(promptSection).toHaveBeenCalledOnce()
    expect(disposables).toHaveLength(2)

    const reg = must(cardRegs[0])
    const refused = await reg.act({ session: { id: SESSION_ID } }, { details: {}, cardId: 'c1' }, 'discard')
    expect(refused).toEqual({ status: 'refused', reason: 'Unsupported flashcard action.' })

    for (const d of disposables) d()
    expect(domainClose).toHaveBeenCalledOnce()
  })

  it('tutor flashcard action-card `act` saves proposals with tags and refuses bad content or unknown verbs', async () => {
    const rows = new Map<WorkspaceId, PracticeState>()
    const domain = makeFakeDomain(rows)
    const cardRegs: CardActionRegistration[] = []
    const actionRecord = vi.fn()
    const disposables: Array<() => void> = []
    const ctx = {
      reflect: { provide: () => {} },
      storageDomain: { open: async () => domain },
      effect: (setup: () => () => void) => { disposables.push(setup()) },
      actionCards: {
        register: (reg: CardActionRegistration) => { cardRegs.push(reg); return () => {} },
        record: actionRecord,
      },
      systemPrompt: { section: () => () => {} },
      workspaceRegistry: { list: () => [{ id: WORKSPACE_ID, sessionIds: [SESSION_ID] }] },
      remoteAccess: { allows: () => true },
    } as never as Context
    const engine = new ExamEngine(ctx)
    const initHook = must((engine as never as { [key: symbol]: (() => Promise<void>) | undefined })[Service.init])
    await initHook.call(engine)

    const reg = must(cardRegs[0])
    // Non-'save' verb -> refused without writing state.
    const refused = await reg.act({ session: { id: SESSION_ID } }, { details: { front: 'A', back: 'B' }, cardId: 'c0' }, 'edit')
    expect(refused.status).toBe('refused')
    expect(actionRecord).not.toHaveBeenCalled()

    // Valid save with deduplicated trimmed tags; proposal tags omitted -> default [].
    const settled = await reg.act(
      { session: { id: SESSION_ID } },
      { details: { front: '  Ohm law  ', back: '  V = IR ', tags: [' physics ', 'physics', '   '] }, cardId: 'card-1' },
      'save',
    )
    expect(settled.status).toBe('settled')
    expect(actionRecord).toHaveBeenCalledOnce()
    expect(rows.get(WORKSPACE_ID)?.flashcards[0]?.front).toBe('Ohm law')
    expect(rows.get(WORKSPACE_ID)?.flashcards[0]?.tags).toEqual(['physics'])

    const withoutTags = await reg.act(
      { session: { id: SESSION_ID } },
      { details: { front: 'Term', back: 'Definition' }, cardId: 'card-2' },
      'save',
    )
    expect(withoutTags.status).toBe('settled')
    expect(rows.get(WORKSPACE_ID)?.flashcards[0]?.tags).toEqual([])

    // Blank front or blank back in `saveFlashcardForSession` throws invalid-flashcard RemoteError.
    await expect(reg.act({ session: { id: SESSION_ID } }, { details: { front: '   ', back: 'ok' }, cardId: 'c3' }, 'save'))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-flashcard' })
    await expect(reg.act({ session: { id: SESSION_ID } }, { details: { front: 'ok', back: '   ' }, cardId: 'c4' }, 'save'))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-flashcard' })

    for (const dispose of disposables) dispose()
  })

  it('lists ONLY real Host PDF files (Local vs Uploaded badges) plus schema-valid sandbox .json packs, merging progress', async () => {
    const empty = await harness.engine.listExamLibrary({ sessionId: SESSION_ID })
    expect(empty.sandboxAvailable).toBe(true)
    expect(empty.exams).toEqual([]) // zero fabricated PDF rows!

    // Drop a real local PDF directly into sandbox exams/ (badge `local`, default title = filename, category Other, default 40 Q).
    await writeFile(path.join(harness.store.rootDir, 'local-deneme.pdf'), PDF_BYTES)
    // Drop a second PDF later uploaded via RPC (badge `uploaded`).
    const uploaded = await harness.engine.uploadExamPdf({
      sessionId: SESSION_ID, fileName: 'uploaded-math.pdf', dataBase64: PDF_BASE64, title: '  Math Upload  ', category: 'YKS/AYT',
    })
    expect(uploaded.exam.badge).toBe('uploaded')
    expect(uploaded.exam.kind).toBe('pdf')
    expect(uploaded.exam.storage).toBe('host')
    expect(uploaded.exam.key).toBe('host:uploaded-math.pdf')
    expect(uploaded.exam.title).toBe('Math Upload') // trimmed title
    expect(uploaded.exam.category).toBe('YKS/AYT')
    expect(uploaded.exam.questionCount).toBe(40) // default questionCount from DEFAULT_PDF_QUESTION_COUNT when no config
    expect(practiceStateSchema.safeParse(uploaded.state).success).toBe(true)

    // Save progress on local dropped PDF so listExamLibrary merges status, config, title, answeredCount.
    await harness.engine.savePdfExamProgress({
      sessionId: SESSION_ID,
      record: {
        key: 'host:local-deneme.pdf', fileName: 'local-deneme.pdf', title: 'TYT Deneme', category: 'YKS/TYT',
        origin: 'local', size: PDF_BYTES.byteLength, status: 'in-progress', updatedAt: 555,
        config: config({ questionCount: 20, choiceCount: 5 }), progress: progress({ answers: { '1': 'A', '2': 'B', '19': 'C', '20': 'Z' } }),
      },
    })

    // Valid sandbox `.json` pack (listed with kind json, badge json, pack attached, questionCount = pack.questions.length).
    const pack: ExamPack = {
      id: 'sandbox-pack', title: 'Sandbox JSON', language: 'tr', mode: 'exam',
      durationSeconds: 120, questionTimeSeconds: 30,
      questions: [
        { id: 'q1', section: 'R', prompt: 'Pick B', options: ['A', 'B'], answerIndex: 1 },
        { id: 'q2', section: 'R', prompt: 'Pick A', options: ['A', 'B'], answerIndex: 0 },
      ],
    }
    await writeFile(path.join(harness.store.rootDir, 'pack.json'), JSON.stringify(pack))
    await writeFile(path.join(harness.store.rootDir, 'invalid.json'), '{"bad":true}')

    const listed = await harness.engine.listExamLibrary({ sessionId: SESSION_ID })
    expect(listed.sandboxAvailable).toBe(true)
    expect(listed.folderLabel).toBe('Documents/hdemirbassstudyclub-workspace/exams')
    expect(listed.exams).toHaveLength(3) // 2 real PDFs + 1 valid sandbox JSON; invalid.json ignored; never fabricates PDFs
    const byKey = new Map(listed.exams.map(item => [item.key, item]))

    const localRow = byKey.get('host:local-deneme.pdf') as LibraryExamSummary
    expect(localRow.badge).toBe('local')
    expect(localRow.title).toBe('TYT Deneme') // record title overrides filename
    expect(localRow.category).toBe('YKS/TYT')
    expect(localRow.status).toBe('in-progress')
    expect(localRow.questionCount).toBe(20)
    expect(localRow.answeredCount).toBe(3)
    expect(localRow.updatedAt).toBe(555)
    expect(localRow.kind).toBe('pdf')
    expect(localRow.progress?.page).toBe(2)

    const uploadedRow = byKey.get('host:uploaded-math.pdf') as LibraryExamSummary
    expect(uploadedRow.badge).toBe('uploaded')
    expect(uploadedRow.title).toBe('Math Upload')
    expect(uploadedRow.category).toBe('YKS/AYT')
    expect(uploadedRow.status).toBe('not-started')
    expect(uploadedRow.answeredCount).toBe(0)
    expect(uploadedRow.config).toBeUndefined()

    const jsonRow = byKey.get('host:pack.json') as LibraryExamSummary
    expect(jsonRow.kind).toBe('json')
    expect(jsonRow.badge).toBe('json')
    expect(jsonRow.pack?.id).toBe('sandbox-pack')
    expect(jsonRow.title).toBe('Sandbox JSON')
    expect(jsonRow.questionCount).toBe(2)
    expect(jsonRow.category).toBe('Other')
  })

  it('listExamLibrary summary defaults handle PDF without config/progress, JSON without prior record title fallback, and merges records safely', async () => {
    await mkdir(harness.store.rootDir, { recursive: true })
    await writeFile(path.join(harness.store.rootDir, 'plain.pdf'), PDF_BYTES)
    // Record with status completed & lastResult, progress absent -> answeredCount 0, title from record, config from record.
    const key = 'host:plain.pdf'
    const result: PdfExamResult = {
      correct: 5, wrong: 1, blank: 0, net: 4.75, wrongItems: [2], blankItems: [],
      answers: { '2': 'B' }, answerKey: { '1': 'A', '2': 'A' }, category: 'IELTS', completedAt: 1000,
    }
    await harness.engine.savePdfExamProgress({
      sessionId: SESSION_ID,
      record: {
        key, fileName: 'plain.pdf', title: 'Completed PDF', category: 'IELTS', origin: 'local', size: 9,
        status: 'completed', updatedAt: 200, config: config({ questionCount: 6, choiceCount: 4 }), lastResult: result,
      },
    })
    const listed = await harness.engine.listExamLibrary({ sessionId: SESSION_ID })
    expect(listed.exams).toHaveLength(1)
    const summary = must(listed.exams[0])
    expect(summary.status).toBe('completed')
    expect(summary.lastResult?.net).toBe(4.75)
    expect(summary.answeredCount).toBe(0)
    expect(summary.questionCount).toBe(6)

    // Test summaryForLocalFile paths when state has no pdfExams at all (legacy stored state lacking `pdfExams`).
    const legacy = { ...emptyPracticeState() } as Record<string, unknown>
    delete legacy['pdfExams']
    harness.rows.set(WORKSPACE_ID, legacy as never as PracticeState)
    await writeFile(path.join(harness.store.rootDir, 'local-fresh.pdf'), PDF_BYTES)
    const legacyList = await harness.engine.listExamLibrary({ sessionId: SESSION_ID })
    const freshRow = must(legacyList.exams.find(item => item.fileName === 'local-fresh.pdf'))
    expect(freshRow.title).toBe('local-fresh.pdf') // filename title when no record on local PDF (summaryForLocalFile entry.kind === 'pdf' branch)
    expect(freshRow.status).toBe('not-started')
    expect(freshRow.category).toBe('Other')
    expect(freshRow.badge).toBe('local')
  })

  it('handles lazy default library store via DSH_DESKTOP_WORKSPACE_ROOT when libraryStore is not pre-injected', async () => {
    const wsRoot = path.join(tempRoot, 'env-workspace')
    const examsFolder = path.join(wsRoot, 'exams')
    vi.stubEnv('DSH_DESKTOP_WORKSPACE_ROOT', wsRoot)
    const lazyEngine = buildEngine({
      domain: makeFakeDomain(new Map()),
      memberships: [{ id: WORKSPACE_ID, sessionIds: [SESSION_ID] }],
      remoteAllows: () => true,
    })
    const internals = lazyEngine as never as { libraryStore?: ExamLibraryStore }
    delete internals.libraryStore // private examLibrary() lazily constructs ExamLibraryStore(resolveStudyExamsRoot())
    await mkdir(examsFolder, { recursive: true })
    await writeFile(path.join(examsFolder, 'from-env.pdf'), PDF_BYTES)
    const listed = await lazyEngine.listExamLibrary({ sessionId: SESSION_ID })
    expect(listed.sandboxAvailable).toBe(true)
    expect(listed.exams.map(item => item.fileName)).toEqual(['from-env.pdf'])
    // Subsequent calls reuse the same lazy store instance (`this.libraryStore ??=` non-null branch).
    const again = await lazyEngine.listExamLibrary({ sessionId: SESSION_ID })
    expect(again.exams).toHaveLength(1)
  })

  it('uploadExamPdf saves non-overwriting Host files in sandbox, sanitizes paths, validates size and %PDF header, and handles invalid category', async () => {
    const first = await harness.engine.uploadExamPdf({
      sessionId: SESSION_ID, fileName: 'TYT.pdf', dataBase64: PDF_BASE64,
    })
    const second = await harness.engine.uploadExamPdf({
      sessionId: SESSION_ID, fileName: 'TYT.pdf', dataBase64: PDF_BASE64, title: '   ', category: 'not-a-category' as ExamCategory,
    })
    expect(first.exam.fileName).toBe('TYT.pdf')
    expect(second.exam.fileName).toBe('TYT-2.pdf')
    expect(second.exam.title).toBe('TYT-2.pdf') // whitespace-only title falls back to saved.name
    expect(second.exam.category).toBe('Other') // unknown category normalized to Other
    expect(second.exam.badge).toBe('uploaded')

    // Traversal path in upload fileName reduced to flat safe basename inside sandbox.
    const tricky = await harness.engine.uploadExamPdf({
      sessionId: SESSION_ID, fileName: '../../outside.pdf', dataBase64: PDF_BASE64,
    })
    expect(tricky.exam.fileName).toBe('outside.pdf')
    await expect(import('node:fs/promises').then(fs => fs.access(path.join(harness.store.rootDir, 'outside.pdf')))).resolves.toBeUndefined()

    // Size cap: empty string, non-string (runtime check), and >64 MiB base64 length -> file-limit RemoteError.
    await expect(harness.engine.uploadExamPdf({ sessionId: SESSION_ID, fileName: 'e.pdf', dataBase64: '' }))
      .rejects.toMatchObject({ code: 'exam-engine/file-limit' })
    await expect(harness.engine.uploadExamPdf({
      sessionId: SESSION_ID, fileName: 'e.pdf', dataBase64: 'A'.repeat(90 * 1024 * 1024),
    })).rejects.toMatchObject({ code: 'exam-engine/file-limit' })
    // Non-PDF bytes inside base64 -> store invalid-pdf -> invalid-file RemoteError.
    await expect(harness.engine.uploadExamPdf({
      sessionId: SESSION_ID, fileName: 'fake.pdf', dataBase64: Buffer.from('not a pdf signature here').toString('base64'),
    })).rejects.toMatchObject({ code: 'exam-engine/invalid-file' })
    // Symlink blocked inside sandbox folder -> invalid-file RemoteError via outside-sandbox mapping.
    await harness.store.saveNewPdf('normal.pdf', PDF_BYTES)
    await symlink(path.join(harness.store.rootDir, 'normal.pdf'), path.join(harness.store.rootDir, 'link-keep.pdf'))
    // Upload with device filename sanitized.
    const dev = await harness.engine.uploadExamPdf({ sessionId: SESSION_ID, fileName: 'con.pdf', dataBase64: PDF_BASE64 })
    expect(dev.exam.fileName).toBe('exam-con.pdf')
    expect(practiceStateSchema.safeParse(dev.state).success).toBe(true)
  })

  it('readExamPdf returns binary Uint8Array from sandbox and maps invalid names and missing files to RemoteError codes', async () => {
    await harness.engine.uploadExamPdf({ sessionId: SESSION_ID, fileName: 'read-me.pdf', dataBase64: PDF_BASE64 })
    const read = await harness.engine.readExamPdf({ sessionId: SESSION_ID, fileName: 'read-me.pdf' })
    expect(read.fileName).toBe('read-me.pdf')
    expect(read.data).toBeInstanceOf(Uint8Array)
    expect(Buffer.from(read.data).toString('latin1')).toBe(Buffer.from(PDF_BYTES).toString('latin1'))

    await expect(harness.engine.readExamPdf({ sessionId: SESSION_ID, fileName: '../escape.pdf' }))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-file' })
    await expect(harness.engine.readExamPdf({ sessionId: SESSION_ID, fileName: 'missing.pdf' }))
      .rejects.toMatchObject({ code: 'exam-engine/file-not-found' })
  })

  it('study sheets: uploads into study-sheets/, lists with resume positions, reads bytes, and deletes with strict traversal rejection', async () => {
    const wsRoot = path.join(tempRoot, 'sheets-workspace')
    vi.stubEnv('DSH_DESKTOP_WORKSPACE_ROOT', wsRoot)
    const engine = buildEngine({
      domain: makeFakeDomain(new Map()),
      memberships: [{ id: WORKSPACE_ID, sessionIds: [SESSION_ID] }],
      remoteAllows: () => true,
    })
    await mkdir(path.join(wsRoot, 'study-sheets'), { recursive: true })

    // Uploads auto-rename on collision, default the title from the file name, and mirror into state.
    const first = await engine.uploadStudySheetPdf({ sessionId: SESSION_ID, fileName: 'notes.pdf', dataBase64: PDF_BASE64 })
    const second = await engine.uploadStudySheetPdf({ sessionId: SESSION_ID, fileName: 'notes.pdf', dataBase64: PDF_BASE64 })
    expect(first.sheet.key).toBe('host:notes.pdf')
    expect(first.sheet.title).toBe('notes')
    expect(first.sheet.origin).toBe('uploaded')
    expect(second.sheet.fileName).toBe('notes-2.pdf')
    expect((first.state.studySheets ?? []).map(sheet => sheet.key)).toEqual(['host:notes.pdf'])
    expect(practiceStateSchema.safeParse(first.state).success).toBe(true)
    await expect(access(path.join(wsRoot, 'study-sheets', 'notes.pdf'))).resolves.toBeUndefined()

    // Traversal upload names are sanitized to flat safe basenames inside study-sheets/.
    const tricky = await engine.uploadStudySheetPdf({ sessionId: SESSION_ID, fileName: '../../escape.pdf', dataBase64: PDF_BASE64 })
    expect(tricky.sheet.fileName).toBe('escape.pdf')
    await expect(access(path.join(wsRoot, 'study-sheets', 'escape.pdf'))).resolves.toBeUndefined()
    await expect(access(path.join(wsRoot, 'escape.pdf'))).rejects.toThrow()

    // Empty or oversized uploads hit the shared file limit; non-PDF bytes map to invalid-sheet.
    await expect(engine.uploadStudySheetPdf({ sessionId: SESSION_ID, fileName: 'e.pdf', dataBase64: '' }))
      .rejects.toMatchObject({ code: 'exam-engine/file-limit' })
    await expect(engine.uploadStudySheetPdf({
      sessionId: SESSION_ID, fileName: 'fake.pdf', dataBase64: Buffer.from('not a pdf at all').toString('base64'),
    })).rejects.toMatchObject({ code: 'exam-engine/invalid-sheet' })

    // Reading positions persist under both key prefixes and surface through listStudySheets.
    await engine.saveStudySheetProgress({
      sessionId: SESSION_ID,
      record: { key: 'host:notes.pdf', fileName: 'notes.pdf', title: 'notes', origin: 'uploaded', size: first.sheet.size, updatedAt: 1, lastPage: 5 },
    })
    await engine.saveStudySheetProgress({
      sessionId: SESSION_ID,
      record: { key: 'sheet:idb-only.pdf', fileName: 'idb-only.pdf', title: 'idb-only', origin: 'indexeddb', size: 10, updatedAt: 2 },
    })
    const listed = await engine.listStudySheets({ sessionId: SESSION_ID })
    expect(listed.sandboxAvailable).toBe(true)
    expect(listed.sheets.map(sheet => sheet.fileName)).toEqual(['escape.pdf', 'idb-only.pdf', 'notes-2.pdf', 'notes.pdf'])
    expect(listed.sheets.find(sheet => sheet.key === 'host:notes.pdf')?.lastPage).toBe(5)

    // Reads return the binary payload; traversal and missing names map to typed RemoteErrors.
    const read = await engine.readStudySheetPdf({ sessionId: SESSION_ID, fileName: 'notes.pdf' })
    expect(read.fileName).toBe('notes.pdf')
    expect(read.data).toBeInstanceOf(Uint8Array)
    await expect(engine.readStudySheetPdf({ sessionId: SESSION_ID, fileName: '../outside.pdf' }))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-sheet' })
    await expect(engine.readStudySheetPdf({ sessionId: SESSION_ID, fileName: 'missing.pdf' }))
      .rejects.toMatchObject({ code: 'exam-engine/sheet-not-found' })

    // Progress validation: bad key prefix and out-of-range lastPage are rejected.
    await expect(engine.saveStudySheetProgress({
      sessionId: SESSION_ID,
      record: { key: 'other:notes.pdf', fileName: 'notes.pdf', title: 'notes', origin: 'uploaded', size: 1, updatedAt: 1 },
    })).rejects.toMatchObject({ code: 'exam-engine/invalid-sheet' })
    await expect(engine.saveStudySheetProgress({
      sessionId: SESSION_ID,
      record: { key: 'host:notes.pdf', fileName: 'notes.pdf', title: 'notes', origin: 'uploaded', size: 1, updatedAt: 1, lastPage: 0 },
    })).rejects.toMatchObject({ code: 'exam-engine/invalid-sheet' })

    // Deletion: key/file mismatch and traversal file names are rejected before any filesystem write.
    await expect(engine.deleteStudySheet({ sessionId: SESSION_ID, key: 'host:notes-2.pdf', fileName: 'other.pdf' }))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-sheet' })
    await expect(engine.deleteStudySheet({ sessionId: SESSION_ID, key: 'host:../escape.pdf', fileName: '../escape.pdf' }))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-sheet' })
    await expect(access(path.join(wsRoot, 'study-sheets', 'escape.pdf'))).resolves.toBeUndefined()

    const deleted = await engine.deleteStudySheet({ sessionId: SESSION_ID, key: 'host:notes-2.pdf', fileName: 'notes-2.pdf' })
    await expect(access(path.join(wsRoot, 'study-sheets', 'notes-2.pdf'))).rejects.toThrow()
    expect((deleted.studySheets ?? []).some(sheet => sheet.key === 'host:notes-2.pdf')).toBe(false)
    // IndexedDB-only keys never touch the filesystem.
    const deletedIdb = await engine.deleteStudySheet({ sessionId: SESSION_ID, key: 'sheet:idb-only.pdf', fileName: 'idb-only.pdf' })
    expect((deletedIdb.studySheets ?? []).some(sheet => sheet.key === 'sheet:idb-only.pdf')).toBe(false)
    await expect(access(path.join(wsRoot, 'study-sheets', 'notes.pdf'))).resolves.toBeUndefined()
  })

  it('savePdfExamProgress stores host: and idb: records validated by pdfExamRecordSchema and serializes workspace writes', async () => {
    for (const key of ['host:one.pdf', 'idb:one.pdf']) {
      const next = await harness.engine.savePdfExamProgress({
        sessionId: SESSION_ID,
        record: {
          key, fileName: 'one.pdf', title: 'Saved', category: 'Other', origin: key.startsWith('idb:') ? 'indexeddb' : 'local',
          size: 100, status: 'in-progress', updatedAt: Date.now(), config: config(), progress: progress(),
        },
      })
      expect(next.pdfExams?.some(record => record.key === key)).toBe(true)
      expect(practiceStateSchema.safeParse(next).success).toBe(true)
    }
    // Parallel writes on the same workspace are serialized through `tails` promise chain (no lost updates).
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) =>
      harness.engine.savePdfExamProgress({
        sessionId: SESSION_ID,
        record: {
          key: `idb:p-${String(i)}.pdf`, fileName: `p-${String(i)}.pdf`, title: `P${i}`, category: 'Other',
          origin: 'indexeddb', size: 10, status: 'not-started', updatedAt: 1000 + i,
        },
      })))
    expect(results.at(-1)?.pdfExams?.length).toBeGreaterThanOrEqual(5)

    await expect(harness.engine.savePdfExamProgress({
      sessionId: SESSION_ID,
      record: {
        key: 'evil:one.pdf', fileName: 'one.pdf', title: 'Saved', category: 'Other', origin: 'local', size: 10,
        status: 'not-started', updatedAt: 1,
      },
    })).rejects.toMatchObject({ code: 'exam-engine/invalid-progress' })

    await expect(harness.engine.savePdfExamProgress({
      sessionId: SESSION_ID,
      record: {
        key: 'idb:two.pdf', fileName: 'two.pdf', title: 'Saved', category: 'Other', origin: 'indexeddb', size: 10,
        status: 'in-progress', updatedAt: 1, config: { ...config(), choiceCount: 6 },
      },
    })).rejects.toMatchObject({ code: 'exam-engine/invalid-progress' })

    // Storage failure inside updateWorkspace rejects cleanly and cleans `tails` entry so subsequent writes still work.
    harness.tablePutFailures = 1
    await expect(harness.engine.get({ sessionId: SESSION_ID })).rejects.toThrow('simulated storage failure')
    const recovered = await harness.engine.get({ sessionId: SESSION_ID })
    expect(recovered.hearts).toBe(5)
  })

  it('get, saveFlashcard, reviewFlashcard, saveExam, and recordAnswer work on the Host service with validation errors', async () => {
    const initial = await harness.engine.get({ sessionId: SESSION_ID })
    expect(initial.hearts).toBe(5)
    expect(practiceStateSchema.safeParse(initial).success).toBe(true)

    await expect(harness.engine.saveFlashcard({ sessionId: SESSION_ID, front: '', back: 'x' }))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-flashcard' })
    const withCard = await harness.engine.saveFlashcard({
      sessionId: SESSION_ID, front: '  Mitosis ', back: ' Division ', tags: ['bio', 'bio', ' cell '],
    })
    expect(withCard.flashcards).toHaveLength(1)
    expect(withCard.flashcards[0]).toMatchObject({ front: 'Mitosis', back: 'Division', tags: ['bio', 'cell'] })
    const cardId = must(withCard.flashcards[0]).id

    await expect(harness.engine.reviewFlashcard({ sessionId: SESSION_ID, cardId: 'missing', grade: 'good' }))
      .rejects.toMatchObject({ code: 'exam-engine/card-not-found' })
    await expect(harness.engine.reviewFlashcard({ sessionId: SESSION_ID, cardId, grade: 'invalid' as never }))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-review' })
    for (const grade of ['again', 'hard', 'good'] as const) {
      const reviewed = await harness.engine.reviewFlashcard({ sessionId: SESSION_ID, cardId, grade })
      expect(reviewed.xp).toBeGreaterThanOrEqual(withCard.xp)
    }

    const pack: ExamPack = {
      id: 'custom-1', title: 'Custom', language: 'tr', mode: 'exam', durationSeconds: 120, questionTimeSeconds: 30,
      questions: [{ id: 'c1', section: 'T', prompt: '1+1?', options: ['1', '2'], answerIndex: 1 }],
    }
    await expect(harness.engine.saveExam({ sessionId: SESSION_ID, exam: { ...pack, extra: 1 } as never as ExamPack }))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-exam' })
    // Fill exams to >100 so saveExam hits its max-exams limit guard (100 existing + 1 new).
    const manyPacks = Array.from({ length: 100 }, (_, i) => ({ ...pack, id: `pack-${String(i)}` }))
    harness.rows.set(WORKSPACE_ID, { ...initial, exams: manyPacks })
    await expect(harness.engine.saveExam({ sessionId: SESSION_ID, exam: pack }))
      .rejects.toMatchObject({ code: 'exam-engine/exam-limit' })
    // Overwriting an existing id keeps count at 100 and succeeds.
    const replaced = await harness.engine.saveExam({ sessionId: SESSION_ID, exam: { ...pack, id: 'pack-0', title: 'Updated Pack 0' } })
    expect(replaced.exams).toHaveLength(100)
    expect(replaced.exams.some(exam => exam.id === 'pack-0' && exam.title === 'Updated Pack 0')).toBe(true)

    await expect(harness.engine.recordAnswer({ sessionId: SESSION_ID, correct: 'yes' as never as boolean }))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-answer' })
    const afterWrong = await harness.engine.recordAnswer({ sessionId: SESSION_ID, correct: false })
    expect(afterWrong.hearts).toBe(4)
  })

  it('updateExamMetadata updates title/category for host: and idb: keys without touching progress and validates input', async () => {
    await harness.engine.uploadExamPdf({ sessionId: SESSION_ID, fileName: 'meta.pdf', dataBase64: PDF_BASE64 })
    await harness.engine.savePdfExamProgress({
      sessionId: SESSION_ID,
      record: {
        key: 'host:meta.pdf', fileName: 'meta.pdf', title: 'old', category: 'Other', origin: 'uploaded',
        size: PDF_BYTES.byteLength, status: 'in-progress', updatedAt: 5, config: config(), progress: progress(),
      },
    })
    for (const category of ['YKS/TYT', 'YKS/AYT', 'IELTS', 'Other'] as const) {
      const next = await harness.engine.updateExamMetadata({
        sessionId: SESSION_ID, key: 'host:meta.pdf', title: `Title ${category}`, category,
      })
      const rec = next.pdfExams?.find(record => record.key === 'host:meta.pdf')
      expect(rec?.title).toBe(`Title ${category}`)
      expect(rec?.category).toBe(category)
      expect(rec?.progress?.answers).toEqual({ '1': 'B', '3': 'A' })
      expect(practiceStateSchema.safeParse(next).success).toBe(true)
    }

    // Fresh idb: key that has no prior record -> created with fallback origin indexeddb, fileName from title, status not-started.
    const freshIdb = await harness.engine.updateExamMetadata({
      sessionId: SESSION_ID, key: 'idb:fresh.pdf', title: 'Fresh Browser Exam', category: 'IELTS',
    })
    const freshRec = freshIdb.pdfExams?.find(record => record.key === 'idb:fresh.pdf')
    expect(freshRec).toMatchObject({ origin: 'indexeddb', status: 'not-started', size: 0 })
    expect(freshRec?.fileName).toBeTruthy()

    await expect(harness.engine.updateExamMetadata({ sessionId: SESSION_ID, key: 'host:meta.pdf', title: '   ', category: 'Other' }))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-progress' })
    await expect(harness.engine.updateExamMetadata({
      sessionId: SESSION_ID, key: 'host:meta.pdf', title: 'Fine', category: 'TOEFL' as ExamCategory,
    })).rejects.toMatchObject({ code: 'exam-engine/invalid-progress' })
    await expect(harness.engine.updateExamMetadata({ sessionId: SESSION_ID, key: 'ftp:meta.pdf', title: 'Ok', category: 'Other' }))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-progress' })
    await expect(harness.engine.updateExamMetadata({ sessionId: SESSION_ID, key: 'host:bad/name.pdf', title: 'Ok', category: 'Other' }))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-file' })
  })

  it('gradePdfExam computes Correct/Wrong/Blank/Net with choice 4-5 rules, records wrong/blank lists, history, XP, and cleaned fileName', async () => {
    // Lead Unicode space? Keep leading char normal to assert full fileName is preserved (no dropped leading char).
    const params = {
      sessionId: SESSION_ID,
      key: 'host:grade.pdf',
      fileName: '  full-name.pdf  ', // trimmed + sliced by Host grade handler
      title: '  Graded Practice  ',
      category: 'YKS/TYT' as const,
      origin: 'local' as const,
      size: PDF_BYTES.byteLength,
      config: config({ questionCount: 5, choiceCount: 5, yksPenalty: true }),
      answers: { '1': 'A', '2': 'A', '4': 'B', '6': 'C', '99': 'E' }, // key A,B,C,D,E: q1 right, q2 wrong, q3 blank, q4 wrong, q5 blank -> c1 w2 b2 net 0.5
      answerKey: { '1': 'A', '2': 'B', '3': 'C', '4': 'D', '5': 'E', '8': 'A' }, // '8' stripped beyond questionCount
    }
    const first = await harness.engine.gradePdfExam(params)
    expect(first.result.correct).toBe(1)
    expect(first.result.wrong).toBe(2)
    expect(first.result.blank).toBe(2)
    expect(first.result.net).toBe(0.5)
    expect(first.result.wrongItems).toEqual([2, 4])
    expect(first.result.blankItems).toEqual([3, 5])
    expect(first.result.answerKey['8']).toBeUndefined()
    expect(first.result.answers['99']).toBeUndefined()
    expect(first.result.resolvedItems).toEqual([])
    const record = first.state.pdfExams?.find(item => item.key === 'host:grade.pdf')
    expect(record?.fileName).toBe('full-name.pdf') // full filename kept intact (no dropped leading character)
    expect(record?.title).toBe('Graded Practice')
    expect(record?.status).toBe('completed')
    expect(record?.progress).toBeUndefined()
    expect(record?.history).toHaveLength(1)
    expect(first.state.xp).toBe(10) // correct(1) * ANSWER_XP(10)
    expect(first.state.dailyXp).toBe(10)
    expect(practiceStateSchema.safeParse(first.state).success).toBe(true)

    // Second attempt appends a history point, and prior history cap at -30 (schema max 50) keeps last 30.
    const second = await harness.engine.gradePdfExam({
      ...params,
      config: config({ questionCount: 5, choiceCount: 4, yksPenalty: false }), // choiceCount 4
      answers: { '1': 'A', '2': 'B', '3': 'C', '4': 'D' }, // 4 right, q5 blank (E invalid for choiceCount 4 anyway)
      answerKey: { '1': 'A', '2': 'B', '3': 'C', '4': 'D', '5': 'E' }, // '5': 'E' invalid for choiceCount 4 -> cleanAnswerMap drops -> hasCompleteAnswerKey fails!
    }).catch((error: unknown) => error as RemoteError)
    expect(second).toBeInstanceOf(RemoteError)
    expect((second as RemoteError).code).toBe('exam-engine/invalid-key')

    const validSecond = await harness.engine.gradePdfExam({
      ...params,
      config: config({ questionCount: 4, choiceCount: 4, yksPenalty: false }),
      answers: { '1': 'A', '2': 'B', '3': 'C', '4': 'D' },
      answerKey: { '1': 'A', '2': 'B', '3': 'C', '4': 'D' },
    })
    expect(validSecond.result.net).toBe(4)
    expect(validSecond.state.pdfExams?.find(item => item.key === 'host:grade.pdf')?.history).toHaveLength(2)

    // History slicing `.slice(-30)`: seed prior history with 30 points and grade once -> still 30.
    const seeded = must(must(validSecond.state.pdfExams).find(item => item.key === 'host:grade.pdf'))
    harness.rows.set(WORKSPACE_ID, {
      ...validSecond.state,
      pdfExams: [{
        ...seeded,
        history: Array.from({ length: 30 }, (_, i) => ({ completedAt: i, correct: 1, wrong: 1, blank: 0, net: 0.5 })),
      }],
    })
    const third = await harness.engine.gradePdfExam({
      ...params,
      config: config({ questionCount: 4, choiceCount: 4 }),
      answers: { '1': 'A', '2': 'B', '3': 'C', '4': 'D' },
      answerKey: { '1': 'A', '2': 'B', '3': 'C', '4': 'D' },
    })
    expect(third.state.pdfExams?.find(item => item.key === 'host:grade.pdf')?.history).toHaveLength(30)

    // idb: key kept as idb:, fallback cleanFileName from `key` slice(5) when fileName is whitespace, and 'exam.pdf' fallback for non-host key.
    const idbGrade = await harness.engine.gradePdfExam({
      sessionId: SESSION_ID, key: 'idb:browser.pdf', fileName: '   ', title: 'IDB Exam', category: 'Other', origin: 'indexeddb',
      size: Number.NaN, config: config({ questionCount: 2, choiceCount: 5 }), answers: {}, answerKey: { '1': 'A', '2': 'B' },
    })
    expect(idbGrade.state.pdfExams?.find(item => item.key === 'idb:browser.pdf')).toMatchObject({
      fileName: 'exam.pdf', size: 0, status: 'completed',
    })
    const hostBlankName = await harness.engine.gradePdfExam({
      sessionId: SESSION_ID, key: 'host:from-key.pdf', fileName: '   ', title: 'Host Key Name', category: 'Other', origin: 'local',
      size: 10, config: config({ questionCount: 2, choiceCount: 5 }), answers: {}, answerKey: { '1': 'A', '2': 'B' },
    })
    expect(hostBlankName.state.pdfExams?.find(item => item.key === 'host:from-key.pdf')?.fileName).toBe('from-key.pdf')
    const bareKey = await harness.engine.gradePdfExam({
      sessionId: SESSION_ID, key: 'local-key', fileName: '   ', title: 'Bare Key', category: 'Other', origin: 'local',
      size: -5, config: config({ questionCount: 2, choiceCount: 5 }), answers: {}, answerKey: { '1': 'A', '2': 'B' },
    })
    expect(bareKey.state.pdfExams?.find(item => item.key === 'host:exam.pdf')).toMatchObject({
      key: 'host:exam.pdf', fileName: 'exam.pdf', size: 0,
    })

    await expect(harness.engine.gradePdfExam({ ...params, answerKey: { '1': 'A' } }))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-key' })
    await expect(harness.engine.gradePdfExam({ ...params, title: '   ' }))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-key' })
    await expect(harness.engine.gradePdfExam({ ...params, config: config({ choiceCount: 6 }) }))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-key' })
  })

  it('deleteExamFile deletes Host files only for matching host: keys, removes records for idb:/other keys, and maps errors', async () => {
    await harness.engine.uploadExamPdf({ sessionId: SESSION_ID, fileName: 'keep.pdf', dataBase64: PDF_BASE64 })
    await harness.engine.uploadExamPdf({ sessionId: SESSION_ID, fileName: 'remove.pdf', dataBase64: PDF_BASE64 })
    await harness.engine.savePdfExamProgress({
      sessionId: SESSION_ID,
      record: {
        key: 'idb:local-only.pdf', fileName: 'local-only.pdf', title: 'Browser PDF', category: 'Other',
        origin: 'indexeddb', size: 12, status: 'not-started', updatedAt: 1,
      },
    })

    await expect(harness.engine.deleteExamFile({ sessionId: SESSION_ID, key: 'host:keep.pdf', fileName: 'remove.pdf' }))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-file' })
    expect((await harness.store.list()).map(item => item.name).sort()).toEqual(['keep.pdf', 'remove.pdf'])

    const afterHostDelete = await harness.engine.deleteExamFile({ sessionId: SESSION_ID, key: 'host:remove.pdf', fileName: 'remove.pdf' })
    expect((await harness.store.list()).map(item => item.name)).toEqual(['keep.pdf']) // Host file gone from disk!
    expect(practiceStateSchema.safeParse(afterHostDelete).success).toBe(true)

    // Deleting a `host:` file that was already removed from disk is idempotent (no error).
    await expect(harness.engine.deleteExamFile({ sessionId: SESSION_ID, key: 'host:remove.pdf', fileName: 'remove.pdf' }))
      .resolves.toBeDefined()

    // Invalid `.txt` extension on host: key -> mapped invalid-file.
    await expect(harness.engine.deleteExamFile({ sessionId: SESSION_ID, key: 'host:notes.txt', fileName: 'notes.txt' }))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-file' })

    // idb: delete does NOT touch Host files and removes local record even if present.
    const afterIdb = await harness.engine.deleteExamFile({ sessionId: SESSION_ID, key: 'idb:local-only.pdf', fileName: 'local-only.pdf' })
    expect(afterIdb.pdfExams?.some(record => record.key === 'idb:local-only.pdf')).toBe(false)
    expect((await harness.store.list()).map(item => item.name)).toEqual(['keep.pdf'])

    // mapLibraryRemoteError branches: exercise store throwing different ExamLibraryError codes via injected stub.
    const storeStub = {
      list: async () => { throw new ExamLibraryError('unavailable', 'io down') },
      deleteFile: async (name: string): Promise<void> => {
        const codeMap: Record<string, ConstructorParameters<typeof ExamLibraryError>[0]> = {
          'k-inval.pdf': 'invalid-extension',
          'k-name.pdf': 'invalid-name',
          'k-sandbox.pdf': 'outside-sandbox',
          'k-missing.pdf': 'not-found',
          'k-big.pdf': 'too-large',
          'k-pdf.pdf': 'invalid-pdf',
          'k-json.pdf': 'invalid-json',
          'k-other.pdf': 'unavailable',
        }
        const mapped = codeMap[name]
        if (name === 'k-plain.pdf') throw new Error('non ExamLibraryError failure')
        if (mapped !== undefined) throw new ExamLibraryError(mapped, `mapped ${mapped}`)
      },
    } as never as ExamLibraryStore
    const mappedEngine = buildEngine({
      domain: makeFakeDomain(harness.rows),
      memberships: [{ id: WORKSPACE_ID, sessionIds: [SESSION_ID] }],
      remoteAllows: () => true,
      store: storeStub,
    })
    const expectedCodes: Record<string, string> = {
      'k-inval.pdf': 'exam-engine/invalid-file',
      'k-name.pdf': 'exam-engine/invalid-file',
      'k-sandbox.pdf': 'exam-engine/invalid-file',
      'k-missing.pdf': 'exam-engine/file-not-found',
      'k-big.pdf': 'exam-engine/file-limit',
      'k-pdf.pdf': 'exam-engine/invalid-file',
      'k-json.pdf': 'exam-engine/invalid-exam',
      'k-other.pdf': 'exam-engine/storage-failed',
      'k-plain.pdf': 'exam-engine/storage-failed',
    }
    for (const [name, expected] of Object.entries(expectedCodes)) {
      await expect(mappedEngine.deleteExamFile({ sessionId: SESSION_ID, key: `host:${name}`, fileName: name }))
        .rejects.toMatchObject({ code: expected })
    }
    const failedList = await mappedEngine.listExamLibrary({ sessionId: SESSION_ID })
    expect(failedList).toEqual({
      exams: [], sandboxAvailable: false, folderLabel: 'Documents/hdemirbassstudyclub-workspace/exams',
    })

    // listExamLibrary returns sandboxAvailable: false when store.list throws anything.
    const failingListEngine = buildEngine({
      domain: makeFakeDomain(harness.rows),
      memberships: [{ id: WORKSPACE_ID, sessionIds: [SESSION_ID] }],
      remoteAllows: () => true,
      store: { list: async () => { throw new Error('permission denied') } } as never as ExamLibraryStore,
    })
    expect(await failingListEngine.listExamLibrary({ sessionId: SESSION_ID })).toMatchObject({ sandboxAvailable: false, exams: [] })

    // Non-ExamLibraryError from readExamPdf -> storage-failed RemoteError (final return in mapLibraryRemoteError).
    const plainErrEngine = buildEngine({
      domain: makeFakeDomain(harness.rows),
      memberships: [{ id: WORKSPACE_ID, sessionIds: [SESSION_ID] }],
      remoteAllows: () => true,
      store: { readPdf: async () => { throw new Error('unexpected io') } } as never as ExamLibraryStore,
    })
    await expect(plainErrEngine.readExamPdf({ sessionId: SESSION_ID, fileName: 'a.pdf' }))
      .rejects.toMatchObject({ code: 'exam-engine/storage-failed' })
  })

  it('setPdfMistakeResolved marks and unmarks wrong/blank items on host: and idb: records with bounds checks', async () => {
    await harness.engine.gradePdfExam({
      sessionId: SESSION_ID,
      key: 'idb:mistakes.pdf',
      fileName: 'mistakes.pdf',
      title: 'Mistakes Exam',
      category: 'IELTS',
      origin: 'indexeddb',
      size: 50,
      config: config({ questionCount: 4, choiceCount: 5 }),
      answers: { '1': 'A', '2': 'A' }, // q1 correct A, q2 wrong (A vs B), q3 blank, q4 blank
      answerKey: { '1': 'A', '2': 'B', '3': 'C', '4': 'D' },
    })
    const mark = (question: number, resolved: boolean, key = 'idb:mistakes.pdf'): Promise<PracticeState> =>
      harness.engine.setPdfMistakeResolved({ sessionId: SESSION_ID, key, question, resolved })

    expect((await mark(5, true)).pdfExams?.find(r => r.key === 'idb:mistakes.pdf')?.lastResult?.resolvedItems).toEqual([5])
    // Adding q2 then toggling off -> sorts resolvedItems and removes item.
    const withTwo = await mark(2, true)
    expect(withTwo.pdfExams?.find(r => r.key === 'idb:mistakes.pdf')?.lastResult?.resolvedItems).toEqual([2, 5])
    const removedTwo = await mark(2, false)
    expect(removedTwo.pdfExams?.find(r => r.key === 'idb:mistakes.pdf')?.lastResult?.resolvedItems).toEqual([5])
    // record with undefined `pdfExams` on state (via another record having no lastResult) -> tested below.

    await expect(mark(0, true)).rejects.toMatchObject({ code: 'exam-engine/invalid-progress' })
    await expect(mark(201, true)).rejects.toMatchObject({ code: 'exam-engine/invalid-progress' })
    await expect(mark(1.5, true)).rejects.toMatchObject({ code: 'exam-engine/invalid-progress' })
    await expect(mark(1, true, '')).rejects.toMatchObject({ code: 'exam-engine/invalid-progress' })
    await expect(mark(1, true, 'idb:never-graded.pdf')).rejects.toMatchObject({ code: 'exam-engine/invalid-progress' })

    // Fresh ExamEngine with state lacking `pdfExams` -> `(current.pdfExams ?? [])` empty branch in setPdfMistakeResolved.
    const bareRows = new Map<WorkspaceId, PracticeState>()
    bareRows.set(WORKSPACE_ID, { ...emptyPracticeState(), pdfExams: undefined })
    const bareEngine = buildEngine({
      domain: makeFakeDomain(bareRows),
      memberships: [{ id: WORKSPACE_ID, sessionIds: [SESSION_ID] }],
      remoteAllows: () => true,
    })
    await expect(bareEngine.setPdfMistakeResolved({ sessionId: SESSION_ID, key: 'idb:x.pdf', question: 1, resolved: true }))
      .rejects.toMatchObject({ code: 'exam-engine/invalid-progress' })
  })

  it('enforces Workspace membership and remoteAccess on BOTH workspace and session subjects for all endpoints', async () => {
    const outsider = 'session-in-no-workspace' as SessionId
    const denied = await Promise.allSettled([
      harness.engine.get({ sessionId: outsider }),
      harness.engine.listExamLibrary({ sessionId: outsider }),
      harness.engine.uploadExamPdf({ sessionId: outsider, fileName: 'x.pdf', dataBase64: PDF_BASE64 }),
      harness.engine.readExamPdf({ sessionId: outsider, fileName: 'x.pdf' }),
      harness.engine.deleteExamFile({ sessionId: outsider, key: 'idb:x.pdf', fileName: 'x.pdf' }),
      harness.engine.updateExamMetadata({ sessionId: outsider, key: 'idb:x.pdf', title: 'X', category: 'Other' }),
      harness.engine.setPdfMistakeResolved({ sessionId: outsider, key: 'idb:x.pdf', question: 1, resolved: true }),
      harness.engine.savePdfExamProgress({
        sessionId: outsider,
        record: {
          key: 'idb:x.pdf', fileName: 'x.pdf', title: 'X', category: 'Other', origin: 'indexeddb', size: 1,
          status: 'not-started', updatedAt: 1,
        },
      }),
      harness.engine.gradePdfExam({
        sessionId: outsider, key: 'host:x.pdf', fileName: 'x.pdf', title: 'X', category: 'Other',
        origin: 'local', size: 10, config: config(), answers: {}, answerKey: { '1': 'A', '2': 'B', '3': 'C', '4': 'D' },
      }),
    ])
    expect(denied).toHaveLength(9)
    for (const item of denied) {
      expect(item.status).toBe('rejected')
      if (item.status === 'rejected') {
        expect((item.reason as RemoteError).code).toBe('remote-access/denied')
      }
    }

    // Workspace membership includes session, but workspace remoteAccess allows returns false.
    harness.remoteAllows = subject => subject.kind !== 'workspace'
    await expect(harness.engine.listExamLibrary({ sessionId: SESSION_ID })).rejects.toMatchObject({ code: 'remote-access/denied' })
    // Workspace allowed, session remoteAccess denied.
    harness.remoteAllows = subject => subject.kind !== 'session'
    await expect(harness.engine.listExamLibrary({ sessionId: SESSION_ID })).rejects.toMatchObject({ code: 'remote-access/denied' })
    harness.remoteAllows = () => true
    // FOREIGN_SESSION_ID belongs to workspace-other: allowed when allowed, denied when remoteAccess rejects.
    expect((await harness.engine.listExamLibrary({ sessionId: FOREIGN_SESSION_ID })).sandboxAvailable).toBe(true)
    harness.remoteAllows = subject => subject.id !== 'workspace-other'
    await expect(harness.engine.listExamLibrary({ sessionId: FOREIGN_SESSION_ID })).rejects.toMatchObject({ code: 'remote-access/denied' })
  })
})

describe('ExamEngine residual state and membership branches', () => {
  it('computes summary answered counts when progress exists without config and flashcards without tags', async () => {
    await mkdir(harness.store.rootDir, { recursive: true })
    await writeFile(path.join(harness.store.rootDir, 'bare-progress.pdf'), PDF_BYTES)
    harness.rows.set(WORKSPACE_ID, {
      ...emptyPracticeState(),
      pdfExams: [{
        key: 'host:bare-progress.pdf', fileName: 'bare-progress.pdf', title: 'Progress Only', category: 'Other',
        origin: 'local', size: PDF_BYTES.byteLength, status: 'in-progress', updatedAt: 100, progress: progress(),
      }],
    })
    const listed = await harness.engine.listExamLibrary({ sessionId: SESSION_ID })
    const row = listed.exams.find(item => item.fileName === 'bare-progress.pdf')
    expect(row).toBeDefined()
    expect(must(row).answeredCount).toBe(2)
    expect(must(row).questionCount).toBe(DEFAULT_PDF_QUESTION_COUNT)

    const afterCard = await harness.engine.saveFlashcard({ sessionId: SESSION_ID, front: 'No tags front', back: 'No tags back' })
    expect(must(afterCard.flashcards[0]).tags).toEqual([])
  })

  it('rejects non-string metadata titles and handles state without pdfExams in updateExamMetadata and gradePdfExam', async () => {
    await expect(harness.engine.updateExamMetadata({
      sessionId: SESSION_ID, key: 'host:meta.pdf', title: 123 as never, category: 'Other',
    })).rejects.toMatchObject({ code: 'exam-engine/invalid-progress' })

    const legacy = { ...emptyPracticeState() } as Record<string, unknown>
    delete legacy['pdfExams']
    harness.rows.set(WORKSPACE_ID, legacy as never as PracticeState)
    const updated = await harness.engine.updateExamMetadata({
      sessionId: SESSION_ID, key: 'idb:meta.pdf', title: 'Metadata', category: 'Other',
    })
    expect(updated.pdfExams?.[0]?.key).toBe('idb:meta.pdf')

    const legacyAgain = { ...emptyPracticeState() } as Record<string, unknown>
    delete legacyAgain['pdfExams']
    harness.rows.set(WORKSPACE_ID, legacyAgain as never as PracticeState)
    const graded = await harness.engine.gradePdfExam({
      sessionId: SESSION_ID, key: 'host:fresh.pdf', fileName: 'fresh.pdf', title: 'Fresh PDF', category: 'Other', origin: 'local',
      size: 10, config: config({ questionCount: 2, choiceCount: 5, yksPenalty: false }),
      answers: { '1': 'A', '2': 'B' }, answerKey: { '1': 'A', '2': 'C' },
    })
    expect(graded.state.pdfExams?.some(item => item.key === 'host:fresh.pdf')).toBe(true)
    expect(graded.result.correct).toBe(1)
  })

  it('preserves existing config, progress, lastResult, and history on updateExamMetadata', async () => {
    await harness.engine.savePdfExamProgress({
      sessionId: SESSION_ID,
      record: {
        key: 'host:keep.pdf', fileName: 'keep.pdf', title: 'Keep PDF', category: 'Other', origin: 'local', size: 12,
        status: 'in-progress', updatedAt: 100, config: config(), progress: progress(),
      },
    })
    const graded = await harness.engine.gradePdfExam({
      sessionId: SESSION_ID, key: 'host:keep.pdf', fileName: 'keep.pdf', title: 'Keep PDF', category: 'Other', origin: 'local',
      size: 12, config: config({ questionCount: 2, choiceCount: 4 }), answers: { '1': 'A' }, answerKey: { '1': 'A', '2': 'B' },
    })
    expect(graded.state.pdfExams?.find(item => item.key === 'host:keep.pdf')?.history).toHaveLength(1)

    const renamed = await harness.engine.updateExamMetadata({
      sessionId: SESSION_ID, key: 'host:keep.pdf', title: 'Kept Result Title', category: 'IELTS',
    })
    const rec = renamed.pdfExams?.find(item => item.key === 'host:keep.pdf')
    expect(rec?.title).toBe('Kept Result Title')
    expect(rec?.lastResult?.correct).toBe(1)
    expect(rec?.history).toHaveLength(1)
    expect(rec?.config).toBeDefined()
  })

  it('setPdfMistakeResolved defaults missing resolvedItems on a graded result', async () => {
    const graded = await harness.engine.gradePdfExam({
      sessionId: SESSION_ID, key: 'host:mistakes.pdf', fileName: 'mistakes.pdf', title: 'Mistakes', category: 'Other', origin: 'local',
      size: 5, config: config({ questionCount: 3 }), answers: { '1': 'B' }, answerKey: { '1': 'A', '2': 'A', '3': 'A' },
    })
    const rec = must(must(graded.state.pdfExams).find(item => item.key === 'host:mistakes.pdf'))
    const lastResult = { ...must(rec.lastResult) } as Record<string, unknown>
    delete lastResult['resolvedItems']
    harness.rows.set(WORKSPACE_ID, {
      ...emptyPracticeState(),
      pdfExams: [{ ...rec, lastResult: lastResult as never }],
    })
    const next = await harness.engine.setPdfMistakeResolved({
      sessionId: SESSION_ID, key: 'host:mistakes.pdf', question: 2, resolved: true,
    })
    expect(must(must(must(next.pdfExams)[0]).lastResult).resolvedItems).toEqual([2])
  })

  it('rejects the update when the resolved workspace changes while queued for write', async () => {
    const raceWorkspace = 'workspace-race-target' as WorkspaceId
    harness.memberships = [
      { id: WORKSPACE_ID, sessionIds: [SESSION_ID] },
      { id: raceWorkspace, sessionIds: [SESSION_ID] },
    ]
    const pending = harness.engine.saveFlashcard({ sessionId: SESSION_ID, front: 'Race Q', back: 'Race A' })
    harness.memberships = [
      { id: raceWorkspace, sessionIds: [SESSION_ID] },
      { id: WORKSPACE_ID, sessionIds: [SESSION_ID] },
    ]
    await expect(pending).rejects.toMatchObject({ code: 'remote-access/denied' })
    expect(harness.rows.get(WORKSPACE_ID)).toBeUndefined()
  })
})
