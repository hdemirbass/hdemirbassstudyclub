/** Workspace-isolated persistence and Remote API for study practice. */
import { Service, type Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type {} from '@deepseek-ai/dsh-action-cards'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import type {} from '@deepseek-ai/dsh-storage-domain'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-workspace'
import { z } from 'zod'
import {
  emptyPracticeState, recordPracticeAnswer, removePdfExamRecord, removeStudySheetRecord, resetForToday, reviewFlashcard,
  REVIEW_XP, touchDay, upsertPdfExamRecord, upsertStudySheetRecord, ANSWER_XP,
} from './logic.ts'
import { examEngineDomain, examPackSchema, pdfExamConfigSchema, pdfExamRecordSchema, practiceStateSchema, studySheetRecordSchema } from './schema.ts'
import {
  assertSafeExamFileName, DEFAULT_EXAMS_FOLDER_LABEL, DEFAULT_STUDY_SHEETS_FOLDER_LABEL, examTitleFromFileName, ExamLibraryError, ExamLibraryStore,
  MAX_PDF_BYTES, resolveStudyExamsRoot, resolveStudySheetsRoot,
} from './exam-library.ts'
import type { LocalExamFileEntry } from './exam-library.ts'
import {
  countAnswered, DEFAULT_PDF_CONFIG, DEFAULT_PDF_QUESTION_COUNT, EXAM_CATEGORIES, gradeOpticalAnswers,
  hasCompleteAnswerKey, isChoiceLetter, normalizeCategory,
} from './optical.ts'
import type {
  ExamCategory, ExamOrigin, ExamPack, ExamSourceBadge, Flashcard, FlashcardDraft, GradePdfExamResponse,
  LibraryExamSummary, ListExamLibraryResponse, ListStudySheetsResponse, PdfExamConfig, PdfExamRecord, PdfExamResult,
  PdfExamStatus, PracticeState, ReadExamPdfResponse, ReviewGrade, StudySheetRecord, UploadExamPdfResponse,
  UploadStudySheetResponse,
} from './types.ts'

const FLASHCARD_ACTION = 'study_flashcard_save'
const flashcardDraftSchema = z.object({
  front: z.string().trim().min(1).max(2000),
  back: z.string().trim().min(1).max(4000),
  tags: z.array(z.string().trim().min(1).max(48)).max(12).optional(),
  deck: z.string().trim().min(1).max(64).optional(),
}).strict()
const tutorFlashcardDetails = flashcardDraftSchema.extend({ tags: z.array(z.string().trim().min(1).max(48)).max(12).default([]) })
const reviewRequestSchema = z.object({ cardId: z.string().min(1).max(96), grade: z.enum(['again', 'hard', 'good', 'easy']) }).strict()
const answerRequestSchema = z.object({ correct: z.boolean() }).strict()
const cardIdRequestSchema = z.object({ cardId: z.string().min(1).max(96) }).strict()
const importCardsRequestSchema = z.object({ cards: z.array(flashcardDraftSchema).min(1).max(1000) }).strict()

/** Copy only valid `1..questionCount` choice letters into a plain JSON-safe map. */
function cleanAnswerMap(map: Record<string, string>, questionCount: number, choiceCount: number): Record<string, string> {
  const clean: Record<string, string> = {}
  for (let question = 1; question <= questionCount; question += 1) {
    const value = map[String(question)]
    if (isChoiceLetter(value, choiceCount)) clean[String(question)] = value
  }
  return clean
}

/** Build a fresh due-now flashcard from validated draft content, with an optional deck name. */
function newFlashcardFrom(draft: FlashcardDraft, now: number): Flashcard {
  const deck = draft.deck?.trim().slice(0, 64)
  return {
    id: crypto.randomUUID(),
    front: draft.front,
    back: draft.back,
    tags: [...new Set((draft.tags ?? []).map(tag => tag.trim()).filter(Boolean))].slice(0, 12),
    ...(deck !== undefined && deck !== '' ? { deck } : {}),
    createdAt: now, dueAt: now, intervalDays: 0, repetitions: 0, lapses: 0,
  }
}

/** Merge one sandbox `study-sheets/` file with its Workspace resume metadata into a client record. */
function sheetRecordForFile(entry: LocalExamFileEntry, record: StudySheetRecord | undefined): StudySheetRecord {
  return {
    key: `host:${entry.name}`,
    fileName: entry.name,
    title: record?.title ?? examTitleFromFileName(entry.name),
    origin: record?.origin ?? 'local',
    size: entry.size,
    updatedAt: record?.updatedAt ?? entry.modifiedAt,
    ...(record?.lastPage !== undefined ? { lastPage: record.lastPage } : {}),
  }
}

/** Merge one sandbox file with its Workspace metadata/progress into a client summary row. */
function summaryForLocalFile(entry: LocalExamFileEntry, record: PdfExamRecord | undefined): LibraryExamSummary {
  let badge: ExamSourceBadge = 'local'
  if (entry.kind === 'json') badge = 'json'
  else if (record?.origin === 'uploaded') badge = 'uploaded'

  let questionCount = DEFAULT_PDF_QUESTION_COUNT
  if (entry.kind === 'json' && entry.pack !== undefined) questionCount = entry.pack.questions.length
  else if (record?.config !== undefined) questionCount = record.config.questionCount

  let title = entry.kind === 'pdf' ? entry.name : examTitleFromFileName(entry.name)
  if (record !== undefined) title = record.title
  else if (entry.kind === 'json' && entry.pack !== undefined) title = entry.pack.title

  const category: ExamCategory = record?.category ?? 'Other'
  const status: PdfExamStatus = record?.status ?? 'not-started'
  let answeredCount = 0
  if (record?.progress !== undefined) {
    answeredCount = countAnswered(
      record.progress.answers,
      record.config?.questionCount ?? questionCount,
      record.config?.choiceCount ?? DEFAULT_PDF_CONFIG.choiceCount,
    )
  }

  return {
    key: `host:${entry.name}`,
    fileName: entry.name,
    title,
    category,
    badge,
    storage: 'host',
    kind: entry.kind,
    size: entry.size,
    status,
    questionCount,
    answeredCount,
    updatedAt: record?.updatedAt ?? entry.modifiedAt,
    ...(record?.config !== undefined ? { config: record.config } : {}),
    ...(record?.progress !== undefined ? { progress: record.progress } : {}),
    ...(record?.lastResult !== undefined ? { lastResult: record.lastResult } : {}),
    ...(entry.pack !== undefined ? { pack: entry.pack } : {}),
  }
}

/** Cordis service exposed as the workspace-scoped `remote.examEngine` API. */
export default class ExamEngine extends TypertRemoteService {
  static inject = ['actionCards', 'remoteAccess', 'storageDomain', 'systemPrompt', 'typert', 'workspaceRegistry']

  private domain!: Domain<typeof examEngineDomain>
  private readonly tails = new Map<string, Promise<void>>()
  private libraryStore: ExamLibraryStore | undefined
  private sheetsStore: ExamLibraryStore | undefined

  /** @param ctx - Host context that owns durable storage and Workspace membership. */
  constructor(ctx: Context) {
    super(ctx, 'examEngine', { namespace: 'examEngine' })
  }

  protected async [Service.init](): Promise<void> {
    this.domain = await this.ctx.storageDomain.open(examEngineDomain)
    this.ctx.effect(() => () => this.domain.close(), 'exam-engine: close progress domain')
    this.ctx.effect(() => {
      const releaseAction = this.ctx.actionCards.register({
        action: FLASHCARD_ACTION,
        details: tutorFlashcardDetails,
        verbs: { save: {} },
        statusGuidance: 'Saved study flashcards are available in the learner’s Practice deck.',
        act: async (agent, proposal, verb) => {
          if (verb !== 'save') return { status: 'refused', reason: 'Unsupported flashcard action.' }
          const flashcard = await this.saveFlashcardForSession(agent.session.id, proposal.details)
          const decision = {
            cardId: proposal.cardId,
            action: FLASHCARD_ACTION,
            phase: 'saved',
            data: { flashcardId: flashcard.id },
          }
          this.ctx.actionCards.record(agent, decision)
          return { status: 'settled', decision }
        },
      })
      const releasePrompt = this.ctx.systemPrompt.section({
        name: 'exam-engine: study practice guidance',
        order: 175,
        text: `When a learner asks to save a useful term, definition, formula, or concept as a flashcard, offer one action card at the end of the reply. Its fenced block must use this JSON shape: \`\`\`action-card\n{"action":"study_flashcard_save","title":"Save flashcard","brief":"A short summary","details":{"front":"Term or question","back":"Definition or answer","tags":[]}}\n\`\`\`. Keep the front concise, the back accurate, and tags short. The learner must choose Save; never claim a card was saved before that action succeeds. Practice progress and flashcards are private to the active Workspace.`,
        interpolate: false,
      })
      return () => { releasePrompt(); releaseAction() }
    }, 'exam-engine: tutor flashcard action')
  }

  /**
   * Load the current Workspace record; the Client supplies only a Session id, never a storage key.
   * @param request - validated remote request payload
   * @returns - promise resolving to the updated practice state
   */
  @Remote('get')
  async get(request: { readonly sessionId: SessionId }): Promise<PracticeState> {
    return await this.updateWorkspace(request.sessionId, 'examEngine/get', state => {
      const next = resetForToday(state, Date.now())
      return { next, value: next }
    })
  }

  /**
   * Add a learner-created flashcard to this Session's owning Workspace.
   * @param request - validated remote request payload
   * @returns - promise resolving to the updated practice state
   */
  @Remote('saveFlashcard')
  async saveFlashcard(request: { readonly sessionId: SessionId } & FlashcardDraft): Promise<PracticeState> {
    const parsed = flashcardDraftSchema.safeParse({ front: request.front, back: request.back, tags: request.tags })
    if (!parsed.success) throw new RemoteError('exam-engine/invalid-flashcard', 'Flashcard content does not match the supported limits.', {})
    const front = parsed.data.front
    const back = parsed.data.back
    const now = Date.now()
    const card = newFlashcardFrom({ front, back, tags: parsed.data.tags, ...(parsed.data.deck !== undefined ? { deck: parsed.data.deck } : {}) }, now)
    return await this.updateWorkspace(request.sessionId, 'examEngine/saveFlashcard', state => {
      const active = touchDay(state, now)
      const next = { ...active, flashcards: [card, ...active.flashcards].slice(0, 10000) }
      return { next, value: next }
    })
  }

  /**
   * Replace one flashcard's content without touching its review schedule.
   * @param request - validated remote request payload
   * @returns - promise resolving to the updated practice state
   */
  @Remote('updateFlashcard')
  async updateFlashcard(request: { readonly sessionId: SessionId; readonly cardId: string } & FlashcardDraft): Promise<PracticeState> {
    const parsed = flashcardDraftSchema.safeParse({ front: request.front, back: request.back, tags: request.tags, deck: request.deck })
    if (!parsed.success) throw new RemoteError('exam-engine/invalid-flashcard', 'Flashcard content does not match the supported limits.', {})
    const cardId = typeof request.cardId === 'string' ? request.cardId.trim().slice(0, 96) : ''
    if (cardId === '') throw new RemoteError('exam-engine/invalid-review', 'Choose a valid flashcard to update.', {})
    return await this.updateWorkspace(request.sessionId, 'examEngine/updateFlashcard', state => {
      const index = state.flashcards.findIndex(card => card.id === cardId)
      if (index < 0) throw new RemoteError('exam-engine/card-not-found', 'That flashcard is no longer in this Workspace deck.', {})
      const cards = [...state.flashcards]
      const prior = cards[index] as Flashcard
      const deck = parsed.data.deck?.trim().slice(0, 64)
      cards[index] = {
        ...prior,
        front: parsed.data.front,
        back: parsed.data.back,
        tags: [...new Set((parsed.data.tags ?? []).map(tag => tag.trim()).filter(Boolean))].slice(0, 12),
        ...(deck !== undefined && deck !== '' ? { deck } : { deck: undefined }),
      }
      return { next: { ...state, flashcards: cards }, value: { ...state, flashcards: cards } }
    })
  }

  /**
   * Remove one flashcard from the Workspace deck after its confirm step.
   * @param request - validated remote request payload
   * @returns - promise resolving to the updated practice state
   */
  @Remote('deleteFlashcard')
  async deleteFlashcard(request: { readonly sessionId: SessionId; readonly cardId: string }): Promise<PracticeState> {
    const parsed = cardIdRequestSchema.safeParse({ cardId: request.cardId })
    if (!parsed.success) throw new RemoteError('exam-engine/invalid-review', 'Choose a valid flashcard to delete.', {})
    return await this.updateWorkspace(request.sessionId, 'examEngine/deleteFlashcard', state => {
      const cards = state.flashcards.filter(card => card.id !== parsed.data.cardId)
      if (cards.length === state.flashcards.length) {
        throw new RemoteError('exam-engine/card-not-found', 'That flashcard is no longer in this Workspace deck.', {})
      }
      return { next: { ...state, flashcards: cards }, value: { ...state, flashcards: cards } }
    })
  }

  /**
   * Persist a batch of imported flashcards (AnkiDroid TSV import) in one Workspace write.
   * @param request - validated remote request payload
   * @returns - promise resolving to the updated practice state
   */
  @Remote('importFlashcards')
  async importFlashcards(request: { readonly sessionId: SessionId; readonly cards: readonly FlashcardDraft[] }): Promise<PracticeState> {
    const parsed = importCardsRequestSchema.safeParse({ cards: request.cards })
    if (!parsed.success) throw new RemoteError('exam-engine/invalid-flashcard', 'The imported flashcard batch is empty or exceeds the supported limits.', {})
    const now = Date.now()
    const cards = parsed.data.cards.map(draft => newFlashcardFrom(draft, now))
    return await this.updateWorkspace(request.sessionId, 'examEngine/importFlashcards', state => {
      const active = touchDay(state, now)
      const next = { ...active, flashcards: [...cards, ...active.flashcards].slice(0, 10000) }
      return { next, value: next }
    })
  }

  /**
   * Review a card with a spaced-repetition grade and award a small practice reward.
   * @param request - validated remote request payload
   * @returns - promise resolving to the updated practice state
   */
  @Remote('reviewFlashcard')
  async reviewFlashcard(request: { readonly sessionId: SessionId; readonly cardId: string; readonly grade: ReviewGrade }): Promise<PracticeState> {
    const parsed = reviewRequestSchema.safeParse({ cardId: request.cardId, grade: request.grade })
    if (!parsed.success) throw new RemoteError('exam-engine/invalid-review', 'Choose a valid flashcard and review grade.', {})
    const now = Date.now()
    return await this.updateWorkspace(request.sessionId, 'examEngine/reviewFlashcard', state => {
      const index = state.flashcards.findIndex(card => card.id === parsed.data.cardId)
      if (index < 0) throw new RemoteError('exam-engine/card-not-found', 'That flashcard is no longer in this Workspace deck.', {})
      const cards = [...state.flashcards]
      cards[index] = reviewFlashcard(cards[index] as Flashcard, parsed.data.grade, now)
      const active = touchDay(state, now)
      const next = {
        ...active,
        xp: Math.min(Number.MAX_SAFE_INTEGER, active.xp + REVIEW_XP),
        dailyXp: Math.min(Number.MAX_SAFE_INTEGER, active.dailyXp + REVIEW_XP),
        flashcards: cards,
      }
      return { next, value: next }
    })
  }

  /**
   * Persist a validated custom JSON exam pack for this Workspace.
   * @param request - validated remote request payload
   * @returns - promise resolving to the updated practice state
   */
  @Remote('saveExam')
  async saveExam(request: { readonly sessionId: SessionId; readonly exam: ExamPack }): Promise<PracticeState> {
    const parsed = examPackSchema.safeParse(request.exam)
    if (!parsed.success) throw new RemoteError('exam-engine/invalid-exam', 'The exam pack does not match the documented JSON schema.', {})
    return await this.updateWorkspace(request.sessionId, 'examEngine/saveExam', state => {
      const exams = [...state.exams.filter(exam => exam.id !== parsed.data.id), parsed.data]
      if (exams.length > 100) throw new RemoteError('exam-engine/exam-limit', 'This Workspace already has the maximum number of custom exam packs.', {})
      const next = { ...state, exams }
      return { next, value: next }
    })
  }

  /**
   * Record one timed-exam or Language Class response in its owning Workspace.
   * @param request - validated remote request payload
   * @returns - promise resolving to the updated practice state
   */
  @Remote('recordAnswer')
  async recordAnswer(request: { readonly sessionId: SessionId; readonly correct: boolean }): Promise<PracticeState> {
    const parsed = answerRequestSchema.safeParse({ correct: request.correct })
    if (!parsed.success) throw new RemoteError('exam-engine/invalid-answer', 'The answer must be marked correct or incorrect.', {})
    const now = Date.now()
    return await this.updateWorkspace(request.sessionId, 'examEngine/recordAnswer', state => {
      const next = recordPracticeAnswer(state, parsed.data.correct, now)
      return { next, value: next }
    })
  }

  /**
   * Scan `exams/` in the Host study sandbox and merge Workspace PDF metadata/progress.
   * `.json` files already validated by the schema are included with `kind: 'json'` and `pack`.
   * @param request - validated remote request payload
   * @returns - promise resolving to the operation result
   */
  @Remote('listExamLibrary')
  async listExamLibrary(request: { readonly sessionId: SessionId }): Promise<ListExamLibraryResponse> {
    const workspaceId = this.workspaceIdFor(request.sessionId, 'examEngine/listExamLibrary')
    const stored = this.domain.table('workspaces').get(workspaceId)
    const state = practiceStateSchema.parse(stored ?? emptyPracticeState())
    let entries: LocalExamFileEntry[]
    try {
      entries = await this.examLibrary().list()
    } catch {
      return { exams: [], sandboxAvailable: false, folderLabel: DEFAULT_EXAMS_FOLDER_LABEL }
    }
    const summaries = entries.map(entry => summaryForLocalFile(entry, (state.pdfExams ?? []).find(record => record.key === `host:${entry.name}`)))
    return { exams: summaries, sandboxAvailable: true, folderLabel: DEFAULT_EXAMS_FOLDER_LABEL }
  }

  /**
   * Store an uploaded PDF inside the sandbox `exams/` folder (auto-renaming on collision, never overwriting).
   * @param request - validated remote request payload
   * @returns - promise resolving to the operation result
   */
  @Remote('uploadExamPdf')
  async uploadExamPdf(request: {
    readonly sessionId: SessionId
    readonly fileName: string
    readonly dataBase64: string
    readonly title?: string
    readonly category?: ExamCategory
  }): Promise<UploadExamPdfResponse> {
    this.workspaceIdFor(request.sessionId, 'examEngine/uploadExamPdf')
    const maxBase64Length = Math.ceil(MAX_PDF_BYTES / 3) * 4 + 64
    if (typeof request.dataBase64 !== 'string' || request.dataBase64.length === 0 || request.dataBase64.length > maxBase64Length) {
      throw new RemoteError('exam-engine/file-limit', 'The PDF upload is empty or exceeds the 64 MiB limit.', {})
    }
    const bytes = new Uint8Array(Buffer.from(request.dataBase64, 'base64'))
    let saved: { name: string; size: number; modifiedAt: number }
    try {
      saved = await this.examLibrary().saveNewPdf(request.fileName, bytes)
    } catch (error) {
      throw mapLibraryRemoteError(error)
    }
    const titleSource = request.title !== undefined ? request.title.trim().slice(0, 160) : ''
    const record: PdfExamRecord = {
      key: `host:${saved.name}`,
      fileName: saved.name,
      title: titleSource || saved.name,
      category: normalizeCategory(request.category),
      origin: 'uploaded',
      size: saved.size,
      status: 'not-started',
      updatedAt: Date.now(),
    }
    const state = await this.updateWorkspace(request.sessionId, 'examEngine/uploadExamPdf', current => {
      const next = upsertPdfExamRecord(current, record)
      return { next, value: next }
    })
    const entry: LocalExamFileEntry = { name: saved.name, kind: 'pdf', size: saved.size, modifiedAt: saved.modifiedAt }
    return { state, exam: summaryForLocalFile(entry, record) }
  }

  /**
   * Read PDF bytes from the sandbox `exams/` folder; `Uint8Array` is sent as a binary RPC attachment.
   * @param request - validated remote request payload
   * @returns - promise resolving to the operation result
   */
  @Remote('readExamPdf')
  async readExamPdf(request: { readonly sessionId: SessionId; readonly fileName: string }): Promise<ReadExamPdfResponse> {
    this.workspaceIdFor(request.sessionId, 'examEngine/readExamPdf')
    try {
      const data = await this.examLibrary().readPdf(request.fileName)
      return { fileName: request.fileName, data }
    } catch (error) {
      throw mapLibraryRemoteError(error)
    }
  }

  /**
   * Auto-save one PDF exam's metadata, setup, or in-progress optical sheet into Workspace storage.
   * @param request - validated remote request payload
   * @returns - promise resolving to the updated practice state
   */
  @Remote('savePdfExamProgress')
  async savePdfExamProgress(request: { readonly sessionId: SessionId; readonly record: PdfExamRecord }): Promise<PracticeState> {
    const parsed = pdfExamRecordSchema.safeParse(request.record)
    if (!parsed.success || (!parsed.data.key.startsWith('host:') && !parsed.data.key.startsWith('idb:'))) {
      throw new RemoteError('exam-engine/invalid-progress', 'The PDF exam progress record is invalid.', {})
    }
    const record = parsed.data as PdfExamRecord
    return await this.updateWorkspace(request.sessionId, 'examEngine/savePdfExamProgress', current => {
      const next = upsertPdfExamRecord(current, record)
      return { next, value: next }
    })
  }

  /**
   * Edit an exam's display title and study category without touching its progress or local PDF file.
   * @param request - validated remote request payload
   * @returns - promise resolving to the updated practice state
   */
  @Remote('updateExamMetadata')
  async updateExamMetadata(request: {
    readonly sessionId: SessionId
    readonly key: string
    readonly title: string
    readonly category: ExamCategory
  }): Promise<PracticeState> {
    const title = typeof request.title === 'string' ? request.title.trim().slice(0, 160) : ''
    if (!title || !EXAM_CATEGORIES.includes(request.category)) {
      throw new RemoteError('exam-engine/invalid-progress', 'Choose a title and a supported exam category.', {})
    }
    const isHost = request.key.startsWith('host:')
    if (isHost) {
      try { assertSafeExamFileName(request.key.slice(5), 'any') } catch (error) {
        throw mapLibraryRemoteError(error)
      }
    } else if (!request.key.startsWith('idb:')) {
      throw new RemoteError('exam-engine/invalid-progress', 'The exam key is invalid.', {})
    }
    return await this.updateWorkspace(request.sessionId, 'examEngine/updateExamMetadata', current => {
      const existing = (current.pdfExams ?? []).find(item => item.key === request.key)
      const fallbackOrigin: ExamOrigin = isHost ? 'local' : 'indexeddb'
      const fileName = isHost ? request.key.slice(5) : (existing?.fileName ?? title)
      const updated: PdfExamRecord = {
        key: request.key,
        fileName,
        title,
        category: normalizeCategory(request.category),
        origin: existing?.origin ?? fallbackOrigin,
        size: existing?.size ?? 0,
        status: existing?.status ?? 'not-started',
        updatedAt: Date.now(),
        ...(existing?.config !== undefined ? { config: existing.config } : {}),
        ...(existing?.progress !== undefined ? { progress: existing.progress } : {}),
        ...(existing?.lastResult !== undefined ? { lastResult: existing.lastResult } : {}),
        ...(existing?.history !== undefined ? { history: existing.history } : {}),
      }
      const next = upsertPdfExamRecord(current, updated)
      return { next, value: next }
    })
  }

  /**
   * Grade an optical sheet with the YKS rule option, persist Correct / Wrong / Blank / Net and
   * wrong/blank item numbers into `PracticeState.pdfExams`, and award XP for correct answers.
   * @param request - validated remote request payload
   * @returns - promise resolving to the operation result
   */
  @Remote('gradePdfExam')
  async gradePdfExam(request: {
    readonly sessionId: SessionId
    readonly key: string
    readonly fileName: string
    readonly title: string
    readonly category: ExamCategory
    readonly origin: ExamOrigin
    readonly size: number
    readonly config: PdfExamConfig
    readonly answers: Record<string, string>
    readonly answerKey: Record<string, string>
  }): Promise<GradePdfExamResponse> {
    const configParsed = pdfExamConfigSchema.safeParse(request.config)
    if (
      !configParsed.success
      || !hasCompleteAnswerKey(request.answerKey, request.config.questionCount, request.config.choiceCount)
      || request.title.trim() === ''
    ) {
      throw new RemoteError('exam-engine/invalid-key', 'Provide a complete valid answer key and exam setup before scoring.', {})
    }
    const config: PdfExamConfig = configParsed.data
    const category = normalizeCategory(request.category)
    const answers = cleanAnswerMap(request.answers, config.questionCount, config.choiceCount)
    const answerKey = cleanAnswerMap(request.answerKey, config.questionCount, config.choiceCount)
    const graded = gradeOpticalAnswers({
      questionCount: config.questionCount,
      choiceCount: config.choiceCount,
      yksPenalty: config.yksPenalty,
      answers,
      answerKey,
    })
    const now = Date.now()
    const result: PdfExamResult = {
      correct: graded.correct, wrong: graded.wrong, blank: graded.blank, net: graded.net,
      wrongItems: graded.wrongItems, blankItems: graded.blankItems,
      answers, answerKey, resolvedItems: [], category, completedAt: now,
    }
    const cleanFileName = request.fileName.trim().slice(0, 180) || (request.key.startsWith('host:') ? request.key.slice(5) : 'exam.pdf')
    const record: PdfExamRecord = {
      key: request.key.startsWith('host:') || request.key.startsWith('idb:') ? request.key : `host:${cleanFileName}`,
      fileName: cleanFileName,
      title: request.title.trim().slice(0, 160),
      category,
      origin: request.origin,
      size: Math.max(0, Math.floor(Number.isFinite(request.size) ? request.size : 0)),
      status: 'completed',
      updatedAt: now,
      config,
      lastResult: result,
    }
    return await this.updateWorkspace(request.sessionId, 'examEngine/gradePdfExam', current => {
      const prior = (current.pdfExams ?? []).find(item => item.key === record.key)
      const history = [...(prior?.history ?? []), {
        completedAt: now, correct: graded.correct, wrong: graded.wrong, blank: graded.blank, net: graded.net,
      }].slice(-30)
      const enriched: PdfExamRecord = { ...record, history }
      const active = touchDay(current, now)
      const withRecord = upsertPdfExamRecord(active, enriched)
      const next: PracticeState = {
        ...withRecord,
        xp: Math.min(Number.MAX_SAFE_INTEGER, withRecord.xp + graded.correct * ANSWER_XP),
        dailyXp: Math.min(Number.MAX_SAFE_INTEGER, withRecord.dailyXp + graded.correct * ANSWER_XP),
      }
      return { next, value: { state: next, result } }
    })
  }

  /**
   * Remove an exam record after confirmation. For `host:` keys the local sandbox file is deleted too,
   * and only when `key === 'host:' + fileName` and `fileName` passes strict flat-name validation.
   * @param request - validated remote request payload
   * @returns - promise resolving to the updated practice state
   */
  @Remote('deleteExamFile')
  async deleteExamFile(request: { readonly sessionId: SessionId; readonly key: string; readonly fileName: string }): Promise<PracticeState> {
    this.workspaceIdFor(request.sessionId, 'examEngine/deleteExamFile')
    if (request.key.startsWith('host:')) {
      if (request.key !== `host:${request.fileName}`) {
        throw new RemoteError('exam-engine/invalid-file', 'The requested file key does not match its file name.', {})
      }
      try {
        await this.examLibrary().deleteFile(request.fileName)
      } catch (error) {
        throw mapLibraryRemoteError(error)
      }
    }
    return await this.updateWorkspace(request.sessionId, 'examEngine/deleteExamFile', current => {
      const next = removePdfExamRecord(current, request.key)
      return { next, value: next }
    })
  }

  /**
   * Mark or unmark one wrong/blank question of a graded PDF exam as resolved in the Mistake Notebook.
   * @param request - validated remote request payload
   * @returns - promise resolving to the updated practice state
   */
  @Remote('setPdfMistakeResolved')
  async setPdfMistakeResolved(request: {
    readonly sessionId: SessionId
    readonly key: string
    readonly question: number
    readonly resolved: boolean
  }): Promise<PracticeState> {
    if (typeof request.key !== 'string' || !Number.isInteger(request.question) || request.question < 1 || request.question > 200) {
      throw new RemoteError('exam-engine/invalid-progress', 'Choose a valid mistake item to update.', {})
    }
    return await this.updateWorkspace(request.sessionId, 'examEngine/setPdfMistakeResolved', current => {
      const target = (current.pdfExams ?? []).find(item => item.key === request.key)
      if (target?.lastResult === undefined) {
        throw new RemoteError('exam-engine/invalid-progress', 'This exam does not have a graded result yet.', {})
      }
      const previous = new Set(target.lastResult.resolvedItems ?? [])
      if (request.resolved) previous.add(request.question)
      else previous.delete(request.question)
      const lastResult = { ...target.lastResult, resolvedItems: [...previous].sort((left, right) => left - right) }
      const updated: PdfExamRecord = { ...target, lastResult, updatedAt: Date.now() }
      const next = upsertPdfExamRecord(current, updated)
      return { next, value: next }
    })
  }

  /**
   * Scan `study-sheets/` in the Host study sandbox and merge Workspace reading positions.
   * The folder holds question-free PDFs only; `.json` packs are ignored there.
   * @param request - validated remote request payload
   * @returns - promise resolving to the operation result
   */
  @Remote('listStudySheets')
  async listStudySheets(request: { readonly sessionId: SessionId }): Promise<ListStudySheetsResponse> {
    const workspaceId = this.workspaceIdFor(request.sessionId, 'examEngine/listStudySheets')
    const stored = this.domain.table('workspaces').get(workspaceId)
    const state = practiceStateSchema.parse(stored ?? emptyPracticeState())
    const records = state.studySheets ?? []
    let entries: LocalExamFileEntry[]
    try {
      entries = await this.studySheetsLibrary().list()
    } catch {
      return { sheets: records, sandboxAvailable: false, folderLabel: DEFAULT_STUDY_SHEETS_FOLDER_LABEL }
    }
    const sheets = entries.map(entry => sheetRecordForFile(entry, records.find(record => record.key === `host:${entry.name}`)))
    for (const record of records) {
      if (record.key.startsWith('sheet:') && !sheets.some(sheet => sheet.fileName === record.fileName)) sheets.push(record)
    }
    sheets.sort((left, right) => left.fileName.localeCompare(right.fileName))
    return { sheets, sandboxAvailable: true, folderLabel: DEFAULT_STUDY_SHEETS_FOLDER_LABEL }
  }

  /**
   * Store an uploaded study-sheet PDF inside the sandbox `study-sheets/` folder
   * (auto-renaming on collision, never overwriting) and persist its resume record.
   * @param request - validated remote request payload
   * @returns - promise resolving to the operation result
   */
  @Remote('uploadStudySheetPdf')
  async uploadStudySheetPdf(request: {
    readonly sessionId: SessionId
    readonly fileName: string
    readonly dataBase64: string
    readonly title?: string
  }): Promise<UploadStudySheetResponse> {
    this.workspaceIdFor(request.sessionId, 'examEngine/uploadStudySheetPdf')
    const maxBase64Length = Math.ceil(MAX_PDF_BYTES / 3) * 4 + 64
    if (typeof request.dataBase64 !== 'string' || request.dataBase64.length === 0 || request.dataBase64.length > maxBase64Length) {
      throw new RemoteError('exam-engine/file-limit', 'The study sheet upload is empty or exceeds the 64 MiB limit.', {})
    }
    const bytes = new Uint8Array(Buffer.from(request.dataBase64, 'base64'))
    let saved: { name: string; size: number; modifiedAt: number }
    try {
      saved = await this.studySheetsLibrary().saveNewPdf(request.fileName, bytes)
    } catch (error) {
      throw mapSheetRemoteError(error)
    }
    const titleSource = request.title !== undefined ? request.title.trim().slice(0, 160) : ''
    const sheet: StudySheetRecord = {
      key: `host:${saved.name}`,
      fileName: saved.name,
      title: titleSource !== '' ? titleSource : examTitleFromFileName(saved.name),
      origin: 'uploaded',
      size: saved.size,
      updatedAt: Date.now(),
    }
    const state = await this.updateWorkspace(request.sessionId, 'examEngine/uploadStudySheetPdf', current => {
      const next = upsertStudySheetRecord(current, sheet)
      return { next, value: next }
    })
    return { state, sheet }
  }

  /**
   * Read study-sheet PDF bytes from the sandbox `study-sheets/` folder; `Uint8Array` is sent as a binary RPC attachment.
   * @param request - validated remote request payload
   * @returns - promise resolving to the operation result
   */
  @Remote('readStudySheetPdf')
  async readStudySheetPdf(request: { readonly sessionId: SessionId; readonly fileName: string }): Promise<ReadExamPdfResponse> {
    this.workspaceIdFor(request.sessionId, 'examEngine/readStudySheetPdf')
    try {
      const data = await this.studySheetsLibrary().readPdf(request.fileName)
      return { fileName: request.fileName, data }
    } catch (error) {
      throw mapSheetRemoteError(error)
    }
  }

  /**
   * Persist one study sheet's reading position (last page) or metadata into Workspace storage.
   * @param request - validated remote request payload
   * @returns - promise resolving to the updated practice state
   */
  @Remote('saveStudySheetProgress')
  async saveStudySheetProgress(request: { readonly sessionId: SessionId; readonly record: StudySheetRecord }): Promise<PracticeState> {
    const parsed = studySheetRecordSchema.safeParse(request.record)
    if (!parsed.success || (!parsed.data.key.startsWith('host:') && !parsed.data.key.startsWith('sheet:'))) {
      throw new RemoteError('exam-engine/invalid-sheet', 'The study sheet record is invalid.', {})
    }
    const record = parsed.data as StudySheetRecord
    return await this.updateWorkspace(request.sessionId, 'examEngine/saveStudySheetProgress', current => {
      const next = upsertStudySheetRecord(current, record)
      return { next, value: next }
    })
  }

  /**
   * Remove a study sheet after confirmation. For `host:` keys the local sandbox file is deleted too,
   * and only when `key === 'host:' + fileName` and `fileName` passes strict flat-name validation.
   * @param request - validated remote request payload
   * @returns - promise resolving to the updated practice state
   */
  @Remote('deleteStudySheet')
  async deleteStudySheet(request: { readonly sessionId: SessionId; readonly key: string; readonly fileName: string }): Promise<PracticeState> {
    this.workspaceIdFor(request.sessionId, 'examEngine/deleteStudySheet')
    if (request.key.startsWith('host:')) {
      if (request.key !== `host:${request.fileName}`) {
        throw new RemoteError('exam-engine/invalid-sheet', 'The requested sheet key does not match its file name.', {})
      }
      try {
        await this.studySheetsLibrary().deleteFile(request.fileName)
      } catch (error) {
        throw mapSheetRemoteError(error)
      }
    }
    return await this.updateWorkspace(request.sessionId, 'examEngine/deleteStudySheet', current => {
      const next = removeStudySheetRecord(current, request.key)
      return { next, value: next }
    })
  }

  /** Lazy filesystem store bound to the Host study sandbox's `study-sheets/` directory (PDFs only). */
  private studySheetsLibrary(): ExamLibraryStore {
    this.sheetsStore ??= new ExamLibraryStore(resolveStudySheetsRoot(), { jsonPacks: false })
    return this.sheetsStore
  }

  /** Lazy filesystem store bound to the Host study sandbox's `exams/` directory. */
  private examLibrary(): ExamLibraryStore {
    this.libraryStore ??= new ExamLibraryStore(resolveStudyExamsRoot())
    return this.libraryStore
  }

  /** Persist one tutor-proposed action-card flashcard after the learner approves it. */
  private async saveFlashcardForSession(sessionId: SessionId, draft: FlashcardDraft): Promise<Flashcard> {
    const front = draft.front.trim()
    const back = draft.back.trim()
    if (!front || !back) throw new RemoteError('exam-engine/invalid-flashcard', 'A flashcard needs a front and back.', {})
    const now = Date.now()
    const card = newFlashcardFrom({ front, back, tags: draft.tags, ...(draft.deck !== undefined ? { deck: draft.deck } : {}) }, now)
    await this.updateWorkspace(sessionId, 'examEngine/saveFlashcard', state => {
      const active = touchDay(state, now)
      return { next: { ...active, flashcards: [card, ...active.flashcards].slice(0, 10000) }, value: undefined }
    })
    return card
  }

  /** Serialize first-write and read/modify/write operations per Workspace. */
  private async updateWorkspace<T>(
    sessionId: SessionId,
    action: string,
    update: (state: PracticeState) => { readonly next: PracticeState; readonly value: T },
  ): Promise<T> {
    const workspaceId = this.workspaceIdFor(sessionId, action)
    const key = String(workspaceId)
    const previous = this.tails.get(key) ?? Promise.resolve()
    const operation = previous.then(async () => {
      if (this.workspaceIdFor(sessionId, action) !== workspaceId) {
        throw new RemoteError('remote-access/denied', 'Workspace membership or access changed before the practice update.', {
          action, reason: 'no-allow',
        })
      }
      const table = this.domain.table('workspaces')
      const current = table.get(workspaceId) ?? emptyPracticeState()
      const result = update(practiceStateSchema.parse(current))
      await table.put(workspaceId, result.next)
      return result.value
    })
    const tail = operation.then(() => undefined, () => undefined)
    this.tails.set(key, tail)
    try { return await operation }
    finally { if (this.tails.get(key) === tail) this.tails.delete(key) }
  }

  /** Enforce both Workspace membership and the caller’s Remote authority before touching its record. */
  private workspaceIdFor(sessionId: SessionId, action: string): WorkspaceId {
    const workspace = this.ctx.workspaceRegistry.list().find(candidate => candidate.sessionIds.includes(sessionId))
    if (workspace === undefined || !this.ctx.remoteAccess.allows({ kind: 'workspace', id: workspace.id })
      || !this.ctx.remoteAccess.allows({ kind: 'session', id: sessionId })) {
      throw new RemoteError('remote-access/denied', 'Practice data is only available for a Session in an accessible Workspace.', {
        action, reason: 'no-allow',
      })
    }
    return workspace.id
  }
}


/** Map sandbox store failures to typed Host RPC errors without exposing server paths. */
function mapLibraryRemoteError(error: unknown): RemoteError {
  if (error instanceof ExamLibraryError) {
    switch (error.code) {
      case 'invalid-name':
      case 'invalid-extension':
      case 'outside-sandbox':
        return new RemoteError('exam-engine/invalid-file', error.message, {}, { cause: error })
      case 'not-found':
        return new RemoteError('exam-engine/file-not-found', 'That exam file is no longer in the sandbox exams folder.', {}, { cause: error })
      case 'too-large':
        return new RemoteError('exam-engine/file-limit', error.message, {}, { cause: error })
      case 'invalid-pdf':
        return new RemoteError('exam-engine/invalid-file', error.message, {}, { cause: error })
      case 'invalid-json':
        return new RemoteError('exam-engine/invalid-exam', error.message, {}, { cause: error })
      default:
        return new RemoteError('exam-engine/storage-failed', 'The local exam library is not available right now.', {}, { cause: error })
    }
  }
  return new RemoteError('exam-engine/storage-failed', 'The local exam library could not complete that operation.', {}, { cause: error })
}

/** Map study-sheet sandbox store failures to typed Host RPC errors without exposing server paths. */
function mapSheetRemoteError(error: unknown): RemoteError {
  if (error instanceof ExamLibraryError) {
    switch (error.code) {
      case 'invalid-name':
      case 'invalid-extension':
      case 'outside-sandbox':
        return new RemoteError('exam-engine/invalid-sheet', error.message, {}, { cause: error })
      case 'not-found':
        return new RemoteError('exam-engine/sheet-not-found', 'That study sheet is no longer in the sandbox study-sheets folder.', {}, { cause: error })
      case 'too-large':
        return new RemoteError('exam-engine/file-limit', error.message, {}, { cause: error })
      case 'invalid-pdf':
        return new RemoteError('exam-engine/invalid-sheet', error.message, {}, { cause: error })
      default:
        return new RemoteError('exam-engine/storage-failed', 'The local study sheets folder is not available right now.', {}, { cause: error })
    }
  }
  return new RemoteError('exam-engine/storage-failed', 'The local study sheets folder could not complete that operation.', {}, { cause: error })
}
