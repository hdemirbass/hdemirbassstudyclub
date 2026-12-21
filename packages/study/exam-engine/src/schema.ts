/** Runtime schemas shared by the Host persistence and the exam import boundary. */
import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { ExamPack, Flashcard, PdfExamRecord, PracticeState, ReviewGrade, StudySheetRecord } from './types.ts'
import { examPackSchema } from './exam-validation.ts'

export { examPackSchema }

/** Zod schema for a persisted flashcard and its review schedule. */
export const flashcardSchema = z.object({
  id: z.string().min(1).max(96),
  front: z.string().min(1).max(2000),
  back: z.string().min(1).max(4000),
  tags: z.array(z.string().min(1).max(48)).max(12),
  deck: z.string().min(1).max(64).optional(),
  createdAt: z.number().int().nonnegative(),
  dueAt: z.number().int().nonnegative(),
  intervalDays: z.number().int().min(0).max(365),
  repetitions: z.number().int().min(0).max(10000),
  lapses: z.number().int().min(0).max(10000),
}).strict()

/** Zod schema for allowed flashcard review grades. */
export const reviewGradeSchema = z.enum(['again', 'hard', 'good', 'easy']) satisfies z.ZodType<ReviewGrade>

const answerLetterMapSchema = z.record(z.string().max(8), z.string().max(8))
const examCategorySchema = z.enum(['YKS/TYT', 'YKS/AYT', 'IELTS', 'Other'])

/** Zod schema for local PDF exam configuration settings. */
export const pdfExamConfigSchema = z.object({
  questionCount: z.number().int().min(1).max(200),
  choiceCount: z.number().int().min(4).max(5),
  timerMode: z.enum(['countdown', 'stopwatch']),
  durationSeconds: z.number().int().min(10).max(24 * 60 * 60),
  yksPenalty: z.boolean(),
}).strict()

/** Zod schema for in-progress PDF exam answers and timing. */
export const pdfExamProgressSchema = z.object({
  answers: answerLetterMapSchema,
  flags: z.array(z.number().int().min(1).max(200)).max(200),
  page: z.number().int().min(1).max(100000),
  elapsedSeconds: z.number().int().min(0).max(24 * 60 * 60 * 30),
  paused: z.boolean(),
  startedAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
}).strict()

/** Zod schema for persisted PDF exam grading results. */
export const pdfExamResultSchema = z.object({
  correct: z.number().int().min(0).max(200),
  wrong: z.number().int().min(0).max(200),
  blank: z.number().int().min(0).max(200),
  net: z.number().min(-200).max(200),
  wrongItems: z.array(z.number().int().min(1).max(200)).max(200),
  blankItems: z.array(z.number().int().min(1).max(200)).max(200),
  answers: answerLetterMapSchema,
  answerKey: answerLetterMapSchema,
  resolvedItems: z.array(z.number().int().min(1).max(200)).max(200).optional(),
  category: examCategorySchema,
  completedAt: z.number().int().nonnegative(),
}).strict()

/** Zod schema for a single score-history point of a PDF exam. */
export const pdfExamHistoryPointSchema = z.object({
  completedAt: z.number().int().nonnegative(),
  correct: z.number().int().min(0).max(200),
  wrong: z.number().int().min(0).max(200),
  blank: z.number().int().min(0).max(200),
  net: z.number().min(-200).max(200),
}).strict()

/** Zod schema for a persisted PDF exam record. */
export const pdfExamRecordSchema = z.object({
  key: z.string().min(1).max(260),
  fileName: z.string().min(1).max(180),
  title: z.string().min(1).max(160),
  category: examCategorySchema,
  origin: z.enum(['local', 'uploaded', 'indexeddb']),
  size: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  status: z.enum(['not-started', 'in-progress', 'completed']),
  updatedAt: z.number().int().nonnegative(),
  config: pdfExamConfigSchema.optional(),
  progress: pdfExamProgressSchema.optional(),
  lastResult: pdfExamResultSchema.optional(),
  history: z.array(pdfExamHistoryPointSchema).max(50).optional(),
}).strict() satisfies z.ZodType<PdfExamRecord>

/** Zod schema for one persisted question-free study sheet and its reading position. */
export const studySheetRecordSchema = z.object({
  key: z.string().min(1).max(260),
  fileName: z.string().min(1).max(180),
  title: z.string().min(1).max(160),
  origin: z.enum(['local', 'uploaded', 'indexeddb']),
  size: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  updatedAt: z.number().int().nonnegative(),
  lastPage: z.number().int().min(1).max(100000).optional(),
}).strict() satisfies z.ZodType<StudySheetRecord>

/** Zod schema for the persisted exam engine practice state. */
export const practiceStateSchema = z.object({
  xp: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  dailyXp: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  dailyStreak: z.number().int().min(0).max(1000000),
  hearts: z.number().int().min(0).max(5),
  lastActiveDate: z.string().max(10),
  flashcards: z.array(flashcardSchema).max(10000),
  exams: z.array(examPackSchema).max(100),
  pdfExams: z.array(pdfExamRecordSchema).max(500).optional(),
  studySheets: z.array(studySheetRecordSchema).max(200).optional(),
}).strict() satisfies z.ZodType<PracticeState>

/** Storage domain descriptor and domain table for exam engine practice data. */
export const examEngineDomain = defineDomain({
  name: 'exam_engine',
  version: 1,
  layout: 'per-record',
  tables: { workspaces: domainTable<WorkspaceId, PracticeState>(practiceStateSchema) },
})

/** Parsed exam pack type inferred from its Zod schema. */
export type ParsedExamPack = z.infer<typeof examPackSchema> & ExamPack
/** Parsed flashcard type inferred from its Zod schema. */
export type ParsedFlashcard = z.infer<typeof flashcardSchema> & Flashcard
