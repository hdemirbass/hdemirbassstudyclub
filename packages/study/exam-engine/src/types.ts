/** Durable study-practice records and the JSON-schema exam interchange types. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-typert-protocol'

/** Spaced-repetition result selected by a learner. */
export type ReviewGrade = 'again' | 'hard' | 'good' | 'easy'

/** A learner-owned flashcard, stored under its Workspace rather than a Session. */
export interface Flashcard {
  readonly id: string
  readonly front: string
  readonly back: string
  readonly tags: readonly string[]
  /** Optional AnkiDroid-style deck name; exported as the TSV deck column. */
  readonly deck?: string | undefined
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
  readonly deck?: string | undefined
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

/** Exam family used to group metadata and weak topics in the Mistake Notebook. */
export type ExamCategory = 'YKS/TYT' | 'YKS/AYT' | 'IELTS' | 'Other'

/** Timer behavior of one PDF optical-sheet session. */
export type ExamTimerMode = 'countdown' | 'stopwatch'

/** Library progress state of an exam entry. */
export type PdfExamStatus = 'not-started' | 'in-progress' | 'completed'

/** Where PDF bytes live, independent of the progress record in PracticeState. */
export type ExamOrigin = 'local' | 'uploaded' | 'indexeddb'

/** Surface that serves the exam bytes to the viewer. */
export type ExamStorageKind = 'host' | 'indexeddb'

/** Library entry kind: a PDF with an optical sheet, or a validated JSON exam pack. */
export type LibraryExamKind = 'pdf' | 'json'

/** Muted source badge shown on Overview and Library rows. */
export type ExamSourceBadge = 'local' | 'uploaded' | 'json'

/** Learner configuration chosen before starting one PDF exam session. */
export interface PdfExamConfig {
  readonly questionCount: number
  readonly choiceCount: number
  readonly timerMode: ExamTimerMode
  readonly durationSeconds: number
  readonly yksPenalty: boolean
}

/** Auto-saved optical sheet state so closing the app preserves an unfinished session. */
export interface PdfExamProgress {
  readonly answers: Record<string, string>
  readonly flags: readonly number[]
  readonly page: number
  readonly elapsedSeconds: number
  readonly paused: boolean
  readonly startedAt: number
  readonly updatedAt: number
}

/**
 * Persisted grading outcome of a PDF exam.
 * `wrongItems` and `blankItems` hold 1-based question numbers for the Mistake Notebook;
 * `answers` and `answerKey` map 1-based question numbers (string keys) to choice letters.
 */
export interface PdfExamResult {
  readonly correct: number
  readonly wrong: number
  readonly blank: number
  readonly net: number
  readonly wrongItems: readonly number[]
  readonly blankItems: readonly number[]
  readonly answers: Record<string, string>
  readonly answerKey: Record<string, string>
  /** 1-based question numbers the learner marked as resolved in the Mistake Notebook. */
  readonly resolvedItems?: readonly number[] | undefined
  readonly category: ExamCategory
  readonly completedAt: number
}

/** Compact summary of one completed attempt used by the Net score trend. */
export interface PdfExamHistoryPoint {
  readonly completedAt: number
  readonly correct: number
  readonly wrong: number
  readonly blank: number
  readonly net: number
}

/** Per-exam metadata, setup, auto-saved progress, and latest result; `key` is `host:<fileName>` or `idb:<id>`. */
export interface PdfExamRecord {
  readonly key: string
  readonly fileName: string
  readonly title: string
  readonly category: ExamCategory
  readonly origin: ExamOrigin
  readonly size: number
  readonly status: PdfExamStatus
  readonly updatedAt: number
  readonly config?: PdfExamConfig | undefined
  readonly progress?: PdfExamProgress | undefined
  readonly lastResult?: PdfExamResult | undefined
  readonly history?: readonly PdfExamHistoryPoint[] | undefined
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
  readonly pdfExams?: readonly PdfExamRecord[] | undefined
  /** Question-free study PDFs (notes, worksheets, reference sheets) with their resume page. */
  readonly studySheets?: readonly StudySheetRecord[] | undefined
}

/**
 * One question-free study PDF (worksheet, notes, reference sheet) with its reading position.
 * `key` is `host:<fileName>` for sandbox files or `sheet:<fileName>` for IndexedDB-only uploads.
 */
export interface StudySheetRecord {
  readonly key: string
  readonly fileName: string
  readonly title: string
  readonly origin: ExamOrigin
  readonly size: number
  readonly updatedAt: number
  /** 1-based last page the learner was reading, persisted for calm resume. */
  readonly lastPage?: number | undefined
}

/** One Host-backed exam row after merging sandbox files with Workspace metadata and progress. */
export interface LibraryExamSummary {
  readonly key: string
  readonly fileName: string
  readonly title: string
  readonly category: ExamCategory
  readonly badge: ExamSourceBadge
  readonly storage: ExamStorageKind
  readonly kind: LibraryExamKind
  readonly size: number
  readonly status: PdfExamStatus
  readonly questionCount: number
  readonly answeredCount: number
  readonly updatedAt: number
  readonly config?: PdfExamConfig | undefined
  readonly progress?: PdfExamProgress | undefined
  readonly lastResult?: PdfExamResult | undefined
  readonly pack?: ExamPack | undefined
}

/** Result of `listExamLibrary`; `sandboxAvailable` is false when Host folder I/O is unavailable. */
export interface ListExamLibraryResponse {
  readonly exams: readonly LibraryExamSummary[]
  readonly sandboxAvailable: boolean
  readonly folderLabel: string
}

/** Result of storing an uploaded PDF on the Host and recording its Workspace metadata. */
export interface UploadExamPdfResponse {
  readonly state: PracticeState
  readonly exam: LibraryExamSummary
}

/** Binary-safe read of one sandbox PDF (`Uint8Array` is transferred as an RPC attachment). */
export interface ReadExamPdfResponse {
  readonly fileName: string
  readonly data: Uint8Array
}

/** Result of grading an optical sheet and persisting its record. */
export interface GradePdfExamResponse {
  readonly state: PracticeState
  readonly result: PdfExamResult
}

/** Result of listing the Workspace's study sheets merged with the sandbox `study-sheets/` scan. */
export interface ListStudySheetsResponse {
  readonly sheets: readonly StudySheetRecord[]
  readonly sandboxAvailable: boolean
  readonly folderLabel: string
}

/** Result of storing an uploaded study-sheet PDF on the Host and recording its Workspace metadata. */
export interface UploadStudySheetResponse {
  readonly state: PracticeState
  readonly sheet: StudySheetRecord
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
    /** A PDF exam filename or byte payload is invalid or attempts to leave the sandbox folder. */
    'exam-engine/invalid-file': {}
    /** The requested local exam file no longer exists in the sandbox exams folder. */
    'exam-engine/file-not-found': {}
    /** A PDF upload or local file exceeds the size limit. */
    'exam-engine/file-limit': {}
    /** A PDF session or metadata record failed validation. */
    'exam-engine/invalid-progress': {}
    /** An answer key is incomplete or contains choices outside the configured range. */
    'exam-engine/invalid-key': {}
    /** The Host could not reach or write to the sandbox exam library folder. */
    'exam-engine/storage-failed': {}
    /** The uploaded study-sheet payload or name is invalid or attempts to leave the sandbox folder. */
    'exam-engine/invalid-sheet': {}
    /** The requested study-sheet file no longer exists in the sandbox sheets folder. */
    'exam-engine/sheet-not-found': {}
  }
}
