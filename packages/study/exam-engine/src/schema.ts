/** Runtime schemas shared by the Host persistence and the exam import boundary. */
import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { ExamPack, Flashcard, PracticeState, ReviewGrade } from './types.ts'
import { examPackSchema } from './exam-validation.ts'

export { examPackSchema }

export const flashcardSchema = z.object({
  id: z.string().min(1).max(96),
  front: z.string().min(1).max(2000),
  back: z.string().min(1).max(4000),
  tags: z.array(z.string().min(1).max(48)).max(12),
  createdAt: z.number().int().nonnegative(),
  dueAt: z.number().int().nonnegative(),
  intervalDays: z.number().int().min(0).max(365),
  repetitions: z.number().int().min(0).max(10000),
  lapses: z.number().int().min(0).max(10000),
}).strict()

export const reviewGradeSchema = z.enum(['again', 'hard', 'good']) satisfies z.ZodType<ReviewGrade>

export const practiceStateSchema = z.object({
  xp: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  dailyXp: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  dailyStreak: z.number().int().min(0).max(1000000),
  hearts: z.number().int().min(0).max(5),
  lastActiveDate: z.string().max(10),
  flashcards: z.array(flashcardSchema).max(10000),
  exams: z.array(examPackSchema).max(100),
}).strict() satisfies z.ZodType<PracticeState>

export const examEngineDomain = defineDomain({
  name: 'exam_engine',
  version: 1,
  layout: 'per-record',
  tables: { workspaces: domainTable<WorkspaceId, PracticeState>(practiceStateSchema) },
})

export type ParsedExamPack = z.infer<typeof examPackSchema> & ExamPack
export type ParsedFlashcard = z.infer<typeof flashcardSchema> & Flashcard
