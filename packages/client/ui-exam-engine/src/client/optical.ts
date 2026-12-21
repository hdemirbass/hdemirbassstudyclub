/**
 * Pure browser-side optical-sheet rules (mirroring the Host optical.ts authority).
 * Used for instant answer-key validation, timer bounds, and offline IndexedDB fallback grading.
 */
import type { ExamCategory } from '@deepseek-ai/dsh-exam-engine/types'

/** Exam families offered in the metadata editor and filter groupings. */
export const EXAM_CATEGORIES: readonly ExamCategory[] = ['YKS/TYT', 'YKS/AYT', 'IELTS', 'Other']

/** Default question count for a brand-new optical sheet. */
export const DEFAULT_QUESTION_COUNT = 40
/** Smallest allowed question count in setup. */
export const MIN_QUESTION_COUNT = 1
/** Largest allowed question count in setup. */
export const MAX_QUESTION_COUNT = 200
/** Smallest and largest countdown duration offered in minutes. */
export const MIN_DURATION_MINUTES = 1
/** Maximum allowed exam duration in minutes. */
export const MAX_DURATION_MINUTES = 600
/** Default exam duration in minutes when none is configured. */
export const DEFAULT_DURATION_MINUTES = 60

/** Error code describing why an answer key could not be parsed. */
export type AnswerKeyErrorCode = 'empty' | 'invalid-choice' | 'invalid-number' | 'too-long' | 'invalid-format'

/** Result of parsing a pasted answer key; partial keys return without error so tapping can finish them. */
export interface AnswerKeyParseResult {
  readonly key: Record<string, string>
  readonly error?: AnswerKeyErrorCode
}

/** Outcome of grading one optical answer sheet. */
export interface OpticalGrade {
  readonly correct: number
  readonly wrong: number
  readonly blank: number
  readonly net: number
  readonly wrongItems: readonly number[]
  readonly blankItems: readonly number[]
}

/**
 * Normalize an untrusted choice count to the two supported presets: A–D (4) or A–E (5).
 * @param value - candidate value to validate or normalize
 * @returns - normalized choice count (4 or 5)
 */
export function normalizeChoiceCount(value: number): 4 | 5 {
  return value === 4 ? 4 : 5
}

/**
 * Clamp a question count to `1..200` integers.
 * @param value - candidate value to validate or normalize
 * @returns - resulting numeric value
 */
export function clampQuestionCount(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_QUESTION_COUNT
  return Math.max(MIN_QUESTION_COUNT, Math.min(MAX_QUESTION_COUNT, Math.round(value)))
}

/**
 * Clamp countdown minutes to the allowed range.
 * @param value - candidate value to validate or normalize
 * @returns - resulting numeric value
 */
export function clampDurationMinutes(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_DURATION_MINUTES
  return Math.max(MIN_DURATION_MINUTES, Math.min(MAX_DURATION_MINUTES, Math.round(value)))
}

/**
 * Choice letters `['A', 'B', 'C', 'D']` for 4 choices or `['A', ..., 'E']` for 5.
 * @param choiceCount - number of answer choices per question
 * @returns - ordered choice letters
 */
export function choiceLetters(choiceCount: number): readonly string[] {
  const count = normalizeChoiceCount(choiceCount)
  return Array.from({ length: count }, (_, index) => String.fromCharCode(65 + index))
}

/**
 * Human-readable choice span such as `A–D` or `A–E`, built without literal letters.
 * @param choiceCount - number of answer choices per question
 * @returns - formatted result string
 */
export function choiceRangeLabel(choiceCount: number): string {
  const letters = choiceLetters(choiceCount)
  return `${letters.slice(0, 1).join('')}–${letters.slice(-1).join('')}`
}

/**
 * Whether `value` is one of the allowed choice letters for this sheet's choice count.
 * @param value - candidate value to validate or normalize
 * @param choiceCount - number of answer choices per question
 * @returns - whether the condition holds
 */
export function isChoiceLetter(value: unknown, choiceCount: number): value is string {
  if (typeof value !== 'string' || value.length !== 1) return false
  const code = value.charCodeAt(0) - 65
  const count = normalizeChoiceCount(choiceCount)
  return code >= 0 && code < count
}

/**
 * Count answered (non-blank, valid-letter) questions among `1..questionCount`.
 * @param answers - selected answers by question number
 * @param questionCount - number of questions on the sheet
 * @param choiceCount - number of answer choices per question
 * @returns - resulting numeric value
 */
export function countAnswered(answers: Record<string, string>, questionCount: number, choiceCount: number): number {
  let total = 0
  for (let question = 1; question <= questionCount; question += 1) {
    if (isChoiceLetter(answers[String(question)], choiceCount)) total += 1
  }
  return total
}

function keyFromLetters(letters: readonly string[], questionCount: number, choiceCount: number): AnswerKeyParseResult {
  if (letters.length > questionCount) return { key: {}, error: 'too-long' }
  for (const letter of letters) {
    if (!isChoiceLetter(letter, choiceCount)) return { key: {}, error: 'invalid-choice' }
  }
  const key: Record<string, string> = {}
  letters.forEach((letter, index) => { key[String(index + 1)] = letter })
  return { key }
}

function keyFromPairs(pairs: readonly (readonly [number, string])[], questionCount: number, choiceCount: number): AnswerKeyParseResult {
  const key: Record<string, string> = {}
  for (const [question, letter] of pairs) {
    if (!Number.isInteger(question) || question < 1 || question > questionCount) return { key: {}, error: 'invalid-number' }
    if (!isChoiceLetter(letter, choiceCount)) return { key: {}, error: 'invalid-choice' }
    key[String(question)] = letter
  }
  return { key }
}

/**
 * Parse pasted answer keys in three formats:
 * 1. Numbered pairs: `1. A`, `2) C`, `3: B`, `4-B` (or `1 A` separated by whitespace).
 * 2. Continuous letters: `ABCDE` (case-insensitive, whitespace tolerated).
 * 3. Separated letters: `A, B, C` or `A; B; C` or `A B C`.
 * Partial keys are returned without an error; malformed letters/numbers carry a typed `error`.
 * @param text - raw answer-key text to parse
 * @param questionCount - number of questions on the sheet
 * @param choiceCount - number of answer choices per question
 * @returns - computed result of the operation
 */
export function parseAnswerKey(text: string, questionCount: number, choiceCount: number): AnswerKeyParseResult {
  const trimmed = text.trim()
  if (trimmed === '') return { key: {}, error: 'empty' }
  const maxQuestions = Math.max(1, Math.floor(questionCount))

  const dotted = [...trimmed.matchAll(/(\d{1,3})\s*[.)：:\-–]\s*([A-Za-z])/g)]
  if (dotted.length > 0) {
    return keyFromPairs(dotted.map(match => [Number(match[1]), String(match[2]).toUpperCase()] as const), maxQuestions, choiceCount)
  }

  if (/^\s*\d{1,3}\s+[A-Za-z](?=\s|,|;|$)/.test(trimmed)) {
    const spaced = [...trimmed.matchAll(/(\d{1,3})\s+([A-Za-z])(?=\s|,|;|$)/g)]
    return keyFromPairs(spaced.map(match => [Number(match[1]), String(match[2]).toUpperCase()] as const), maxQuestions, choiceCount)
  }

  const compact = trimmed.replace(/[,;|\s]+/g, '').toUpperCase()
  if (!/^[A-Z]+$/.test(compact)) return { key: {}, error: 'invalid-format' }
  return keyFromLetters([...compact], maxQuestions, choiceCount)
}

/**
 * Whether every question `1..questionCount` has a valid letter in `answerKey`.
 * @param answerKey - answer key letters by question number
 * @param questionCount - number of questions on the sheet
 * @param choiceCount - number of answer choices per question
 * @returns - whether the condition holds
 */
export function hasCompleteAnswerKey(answerKey: Record<string, string>, questionCount: number, choiceCount: number): boolean {
  return countAnswered(answerKey, questionCount, choiceCount) === questionCount
}

/**
 * Grade an optical sheet: returns Correct, Wrong, and Blank counts, `net`, and 1-based `wrongItems` / `blankItems`.
 * YKS penalty (`yksPenalty === true`) computes `net = correct - wrong / 4`; blanks never reduce net.
 * @param input - optical grading input and answer key
 * @returns - computed result of the operation
 */
export function gradeOpticalAnswers(input: {
  readonly questionCount: number
  readonly choiceCount: number
  readonly yksPenalty: boolean
  readonly answers: Record<string, string>
  readonly answerKey: Record<string, string>
}): OpticalGrade {
  const count = Math.max(0, Math.floor(input.questionCount))
  let correct = 0
  let wrong = 0
  let blank = 0
  const wrongItems: number[] = []
  const blankItems: number[] = []
  for (let question = 1; question <= count; question += 1) {
    const keyLetter = input.answerKey[String(question)]
    const chosen = input.answers[String(question)]
    if (keyLetter === undefined || !isChoiceLetter(chosen, input.choiceCount)) {
      blank += 1
      blankItems.push(question)
      continue
    }
    if (chosen === keyLetter) correct += 1
    else {
      wrong += 1
      wrongItems.push(question)
    }
  }
  const net = Math.round((input.yksPenalty ? correct - wrong / 4 : correct) * 100) / 100
  return { correct, wrong, blank, net, wrongItems, blankItems }
}
