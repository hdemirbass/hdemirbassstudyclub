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
import { emptyPracticeState, recordPracticeAnswer, resetForToday, reviewFlashcard, REVIEW_XP, touchDay } from './logic.ts'
import { examEngineDomain, examPackSchema, practiceStateSchema } from './schema.ts'
import type { ExamPack, Flashcard, FlashcardDraft, PracticeState, ReviewGrade } from './types.ts'

const FLASHCARD_ACTION = 'study_flashcard_save'
const flashcardDraftSchema = z.object({
  front: z.string().trim().min(1).max(2000),
  back: z.string().trim().min(1).max(4000),
  tags: z.array(z.string().trim().min(1).max(48)).max(12).optional(),
}).strict()
const tutorFlashcardDetails = flashcardDraftSchema.extend({ tags: z.array(z.string().trim().min(1).max(48)).max(12).default([]) })
const reviewRequestSchema = z.object({ cardId: z.string().min(1).max(96), grade: z.enum(['again', 'hard', 'good']) }).strict()
const answerRequestSchema = z.object({ correct: z.boolean() }).strict()

/** Cordis service exposed as the workspace-scoped `remote.examEngine` API. */
export default class ExamEngine extends TypertRemoteService {
  static inject = ['actionCards', 'remoteAccess', 'storageDomain', 'systemPrompt', 'typert', 'workspaceRegistry']

  private domain!: Domain<typeof examEngineDomain>
  private readonly tails = new Map<string, Promise<void>>()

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

  /** Load the current Workspace record; the Client supplies only a Session id, never a storage key. */
  @Remote('get')
  async get(request: { readonly sessionId: SessionId }): Promise<PracticeState> {
    return await this.updateWorkspace(request.sessionId, 'examEngine/get', state => {
      const next = resetForToday(state, Date.now())
      return { next, value: next }
    })
  }

  /** Add a learner-created flashcard to this Session's owning Workspace. */
  @Remote('saveFlashcard')
  async saveFlashcard(request: { readonly sessionId: SessionId } & FlashcardDraft): Promise<PracticeState> {
    const parsed = flashcardDraftSchema.safeParse({ front: request.front, back: request.back, tags: request.tags })
    if (!parsed.success) throw new RemoteError('exam-engine/invalid-flashcard', 'Flashcard content does not match the supported limits.', {})
    const front = parsed.data.front
    const back = parsed.data.back
    const now = Date.now()
    const card: Flashcard = {
      id: crypto.randomUUID(), front, back,
      tags: [...new Set((parsed.data.tags ?? []).map(tag => tag.trim()).filter(Boolean))].slice(0, 12),
      createdAt: now, dueAt: now, intervalDays: 0, repetitions: 0, lapses: 0,
    }
    return await this.updateWorkspace(request.sessionId, 'examEngine/saveFlashcard', state => {
      const active = touchDay(state, now)
      const next = { ...active, flashcards: [card, ...active.flashcards].slice(0, 10000) }
      return { next, value: next }
    })
  }

  /** Review a card with a spaced-repetition grade and award a small practice reward. */
  @Remote('reviewFlashcard')
  async reviewFlashcard(request: { readonly sessionId: SessionId; readonly cardId: string; readonly grade: ReviewGrade }): Promise<PracticeState> {
    const parsed = reviewRequestSchema.safeParse({ cardId: request.cardId, grade: request.grade })
    if (!parsed.success) throw new RemoteError('exam-engine/invalid-review', 'Choose a valid flashcard and review grade.', {})
    const now = Date.now()
    return await this.updateWorkspace(request.sessionId, 'examEngine/reviewFlashcard', state => {
      const index = state.flashcards.findIndex(card => card.id === parsed.data.cardId)
      if (index < 0) throw new RemoteError('exam-engine/card-not-found', 'That flashcard is no longer in this Workspace deck.', {})
      const cards = [...state.flashcards]
      cards[index] = reviewFlashcard(cards[index]!, parsed.data.grade, now)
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

  /** Persist a validated custom JSON exam pack for this Workspace. */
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

  /** Record one timed-exam or Language Class response in its owning Workspace. */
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

  /** Persist one tutor-proposed action-card flashcard after the learner approves it. */
  private async saveFlashcardForSession(sessionId: SessionId, draft: FlashcardDraft): Promise<Flashcard> {
    const front = draft.front.trim()
    const back = draft.back.trim()
    if (!front || !back) throw new RemoteError('exam-engine/invalid-flashcard', 'A flashcard needs a front and back.', {})
    const now = Date.now()
    const card: Flashcard = {
      id: crypto.randomUUID(), front, back, tags: [...new Set((draft.tags ?? []).map(tag => tag.trim()).filter(Boolean))].slice(0, 12),
      createdAt: now, dueAt: now, intervalDays: 0, repetitions: 0, lapses: 0,
    }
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
