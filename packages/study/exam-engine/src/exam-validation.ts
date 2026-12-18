/** Runtime validator for imported exam packs; kept free of Host-only dependencies. */
import { z } from 'zod'

export const examQuestionSchema = z.object({
  id: z.string().min(1).max(96),
  section: z.string().min(1).max(120),
  prompt: z.string().min(1).max(6000),
  options: z.array(z.string().min(1).max(2000)).min(2).max(8),
  answerIndex: z.number().int().min(0).max(7),
  explanation: z.string().max(4000).optional(),
  timeLimitSeconds: z.number().int().min(5).max(3600).optional(),
}).strict().refine(question => question.answerIndex < question.options.length, {
  message: 'answerIndex must reference an option', path: ['answerIndex'],
})

export const examPackSchema = z.object({
  id: z.string().min(1).max(96),
  title: z.string().min(1).max(160),
  language: z.enum(['tr', 'en']),
  mode: z.enum(['exam', 'class']),
  durationSeconds: z.number().int().min(30).max(24 * 60 * 60),
  questionTimeSeconds: z.number().int().min(5).max(3600),
  questions: z.array(examQuestionSchema).min(1).max(200),
}).strict().refine(pack => new Set(pack.questions.map(question => question.id)).size === pack.questions.length, {
  message: 'question ids must be unique', path: ['questions'],
})
