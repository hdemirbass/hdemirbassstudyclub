/** Durable study-practice records and the JSON-schema exam interchange types. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-typert-protocol'

/** Spaced-repetition result selected by a learner. */
export type ReviewGrade = 'again' | 'hard' | 'good'

/** A learner-owned flashcard, stored under its Workspace rather than a Session. */
export interface Flashcard {
  readonly id: string
  readonly front: string
  readonly back: string
  readonly tags: readonly string[]
  readonly createdAt: number
  readonly dueAt: number
  readonly intervalDays: number
  readonly repetitions: number
  readonly lapses: number
}

/** Flashcard content before the Host adds its identity and review schedule. */
export interface FlashcardDraft {
  readonly front: string
  readonly back: string
  readonly tags?: readonly string[] | undefined
}

/** One multiple-choice item in an imported or bundled assessment pack. */
export interface ExamQuestion {
  readonly id: string
  readonly section: string
  readonly prompt: string
  readonly options: readonly string[]
  readonly answerIndex: number
  readonly explanation?: string | undefined
  readonly timeLimitSeconds?: number | undefined
}

/** Documented JSON interchange shape accepted by import and the Host. */
export interface ExamPack {
  readonly id: string
  readonly title: string
  readonly language: 'tr' | 'en'
  readonly mode: 'exam' | 'class'
  readonly durationSeconds: number
  readonly questionTimeSeconds: number
  readonly questions: readonly ExamQuestion[]
}

/** Per-Workspace learning state; no Session ids or workspace paths are persisted in the value. */
export interface PracticeState {
  readonly xp: number
  readonly dailyXp: number
  readonly dailyStreak: number
  readonly hearts: number
  readonly lastActiveDate: string
  readonly flashcards: readonly Flashcard[]
  readonly exams: readonly ExamPack[]
}

/** Request envelope deliberately carries a Session id, never a client-chosen Workspace id. */
export interface SessionRequest { readonly sessionId: SessionId }

/** Submission from one exam or Language Class question. */
export interface AnswerRequest extends SessionRequest { readonly correct: boolean }

/** One spaced-repetition review command. */
export interface ReviewRequest extends SessionRequest { readonly cardId: string; readonly grade: ReviewGrade }

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Flashcard fields did not pass the Host's content limits. */
    'exam-engine/invalid-flashcard': {}
    /** A card id or review grade is invalid. */
    'exam-engine/invalid-review': {}
    /** The requested flashcard is absent from the active Workspace. */
    'exam-engine/card-not-found': {}
    /** The imported or submitted exam pack is invalid. */
    'exam-engine/invalid-exam': {}
    /** The active Workspace already has the maximum number of custom packs. */
    'exam-engine/exam-limit': {}
    /** The submitted answer value is invalid. */
    'exam-engine/invalid-answer': {}
  }
}
