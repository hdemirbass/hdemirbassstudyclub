/** Pure browser-side exam-pack validation; the Host remains authoritative on save. */
import type { ExamPack } from '@deepseek-ai/dsh-exam-engine/types'

const PACK_KEYS = new Set([
  'id', 'title', 'language', 'mode', 'durationSeconds', 'questionTimeSeconds', 'questions',
])
const QUESTION_KEYS = new Set([
  'id', 'section', 'prompt', 'options', 'answerIndex', 'explanation', 'timeLimitSeconds',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  return Object.keys(value).every(key => allowed.has(key))
}

function isBoundedString(value: unknown, min: number, max: number): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max
}

function isIntegerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

function isExamQuestion(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value) || !hasOnlyKeys(value, QUESTION_KEYS)) return false
  if (!isBoundedString(value.id, 1, 96)
    || !isBoundedString(value.section, 1, 120)
    || !isBoundedString(value.prompt, 1, 6000)
    || !Array.isArray(value.options)
    || value.options.length < 2
    || value.options.length > 8
    || !value.options.every(option => isBoundedString(option, 1, 2000))
    || !isIntegerInRange(value.answerIndex, 0, 7)
    || value.answerIndex >= value.options.length) return false

  if (value.explanation !== undefined && !isBoundedString(value.explanation, 0, 4000)) return false
  return value.timeLimitSeconds === undefined || isIntegerInRange(value.timeLimitSeconds, 5, 3600)
}

/** Parse an untrusted JSON value into the shared exam wire type, or reject it. */
export function parseExamPack(value: unknown): ExamPack | undefined {
  if (!isRecord(value) || !hasOnlyKeys(value, PACK_KEYS)
    || !isBoundedString(value.id, 1, 96)
    || !isBoundedString(value.title, 1, 160)
    || (value.language !== 'tr' && value.language !== 'en')
    || (value.mode !== 'exam' && value.mode !== 'class')
    || !isIntegerInRange(value.durationSeconds, 30, 24 * 60 * 60)
    || !isIntegerInRange(value.questionTimeSeconds, 5, 3600)
    || !Array.isArray(value.questions)
    || value.questions.length < 1
    || value.questions.length > 200
    || !value.questions.every(isExamQuestion)) return undefined

  const questionIds = value.questions.map(question => question.id)
  if (new Set(questionIds).size !== questionIds.length) return undefined
  return value as unknown as ExamPack
}
