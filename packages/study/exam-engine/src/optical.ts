/**
 * Pure optical-sheet helpers: answer-key parsing, YKS scoring, and answer counting.
 * No Host or DOM dependencies, so both Host grading and browser fallback use the same rules.
 */
import type { ExamCategory } from './types.ts'

/** Selectable exam families offered by the metadata editor. */
export const EXAM_CATEGORIES: readonly ExamCategory[] = ['YKS/TYT', 'YKS/AYT', 'IELTS', 'Other']

/** Default optical sheet size for a brand-new PDF exam row. */
export const DEFAULT_PDF_QUESTION_COUNT = 40

/** Default setup shown before the first PDF attempt. */
export const DEFAULT_PDF_CONFIG = {
  questionCount: DEFAULT_PDF_QUESTION_COUNT,
  choiceCount: 5,
  timerMode: 'countdown',
  durationSeconds: 3600,
  yksPenalty: true,
} as const

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const

/**
 * Uppercase choice letters available for a configured choice count (clamped to A–H).
 * @param choiceCount - number of answer choices per question
 * @returns - ordered choice letters
 */
export function choiceLetters(choiceCount: number): readonly string[] {
  const count = Math.max(1, Math.min(8, Math.floor(choiceCount)))
  return LETTERS.slice(0, count)
}

/**
 * Whether `value` is one of the allowed uppercase choice letters for `choiceCount`.
 * @param value - candidate value to validate or normalize
 * @param choiceCount - number of answer choices per question
 * @returns - whether the condition holds
 */
export function isChoiceLetter(value: unknown, choiceCount: number): value is string {
  if (typeof value !== 'string' || value.length !== 1) return false
  const index = value.charCodeAt(0) - 65
  const max = Math.max(1, Math.min(8, Math.floor(choiceCount)))
  return index >= 0 && index < max
}

/**
 * Count valid non-blank answers among questions `1..questionCount`.
 * @param answers - selected answers by question number
 * @param questionCount - number of questions on the sheet
 * @param choiceCount - number of answer choices per question
 * @returns - resulting numeric value
 */
export function countAnswered(
  answers: Record<string, string>,
  questionCount: number,
  choiceCount: number,
): number {
  let count = 0
  for (let question = 1; question <= questionCount; question += 1) {
    if (isChoiceLetter(answers[String(question)], choiceCount)) count += 1
  }
  return count
}

/** Why a pasted answer key could not be read cleanly. */
export type AnswerKeyErrorCode =
  | 'empty'
  | 'invalid-choice'
  | 'invalid-number'
  | 'too-long'
  | 'invalid-format'

/** Parsed key fragment; `error` is set only when the paste itself is malformed. */
export interface AnswerKeyParseResult {
  readonly key: Record<string, string>
  readonly error?: AnswerKeyErrorCode
}

/** Map string keys `1..questionCount` from a letter sequence, validating range and choice letters. */
function keyFromLetters(
  letters: readonly string[],
  questionCount: number,
  choiceCount: number,
): AnswerKeyParseResult {
  if (letters.length > questionCount) return { key: {}, error: 'too-long' }
  for (const letter of letters) {
    if (!isChoiceLetter(letter, choiceCount)) return { key: {}, error: 'invalid-choice' }
  }
  const key: Record<string, string> = {}
  letters.forEach((letter, index) => { key[String(index + 1)] = letter })
  return { key }
}

/** Map explicit `(questionNumber, letter)` pairs into the result key. */
function keyFromPairs(
  pairs: readonly (readonly [number, string])[],
  questionCount: number,
  choiceCount: number,
): AnswerKeyParseResult {
  const key: Record<string, string> = {}
  for (const [question, letter] of pairs) {
    if (!Number.isInteger(question) || question < 1 || question > questionCount) {
      return { key: {}, error: 'invalid-number' }
    }
    if (!isChoiceLetter(letter, choiceCount)) return { key: {}, error: 'invalid-choice' }
    key[String(question)] = letter
  }
  return { key }
}

/**
 * Parse pasted answer keys in three supported shapes:
 * - continuous letters (`ABCDE...`, newlines, lowercase allowed);
 * - numbered pairs (`1.A 2.C`, `1) A`, `1: A`, also `1 A`);
 * - comma/semicolon/space separated letters (`A, C, B, D`, `A C B`).
 * Partial keys are returned without an error so manual tapping can fill remaining slots.
 * @param text - raw answer-key text to parse
 * @param questionCount - number of questions on the sheet
 * @param choiceCount - number of answer choices per question
 * @returns - computed result of the operation
 */
export function parseAnswerKey(
  text: string,
  questionCount: number,
  choiceCount: number,
): AnswerKeyParseResult {
  const trimmed = text.trim()
  if (trimmed === '') return { key: {}, error: 'empty' }
  const maxQuestions = Math.max(1, Math.floor(questionCount))

  const dotted = [...trimmed.matchAll(/(\d{1,3})\s*[.)：:\-–]\s*([A-Za-z])/g)]
  if (dotted.length > 0) {
    const pairs: [number, string][] = []
    for (const match of dotted) pairs.push([Number(match[1]), String(match[2]).toUpperCase()])
    return keyFromPairs(pairs, maxQuestions, choiceCount)
  }

  if (/^\s*\d{1,3}\s+[A-Za-z](?=\s|,|;|$)/.test(trimmed)) {
    const pairs: [number, string][] = []
    for (const match of trimmed.matchAll(/(\d{1,3})\s+([A-Za-z])(?=\s|,|;|$)/g)) pairs.push([Number(match[1]), String(match[2]).toUpperCase()])
    return keyFromPairs(pairs, maxQuestions, choiceCount)
  }

  const compact = trimmed.replace(/[,;|\s]+/g, '').toUpperCase()
  if (!/^[A-Z]+$/.test(compact)) return { key: {}, error: 'invalid-format' }
  return keyFromLetters([...compact], maxQuestions, choiceCount)
}

/**
 * Whether every question `1..questionCount` has a valid choice letter in `answerKey`.
 * @param answerKey - answer key letters by question number
 * @param questionCount - number of questions on the sheet
 * @param choiceCount - number of answer choices per question
 * @returns - whether the condition holds
 */
export function hasCompleteAnswerKey(
  answerKey: Record<string, string>,
  questionCount: number,
  choiceCount: number,
): boolean {
  for (let question = 1; question <= questionCount; question += 1) {
    if (!isChoiceLetter(answerKey[String(question)], choiceCount)) return false
  }
  return true
}

/** Outcome of grading one optical answer sheet. */
export interface OpticalGrade {
  readonly correct: number
  readonly wrong: number
  readonly blank: number
  readonly net: number
  /** 1-based question numbers the learner answered wrong. */
  readonly wrongItems: readonly number[]
  /** 1-based question numbers the learner left blank. */
  readonly blankItems: readonly number[]
}

/**
 * Grade an optical sheet: correct, wrong, and blank counts, plus `net`.
 * With `yksPenalty` enabled, four wrong answers subtract one correct (`net = correct - wrong / 4`);
 * blanks never reduce net. `correct + wrong + blank` always equals `questionCount`.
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
    if (keyLetter === undefined) {
      blank += 1
      blankItems.push(question)
      continue
    }
    if (chosen === undefined || !isChoiceLetter(chosen, input.choiceCount)) {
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

/**
 * Coerce an untrusted category label into the four supported exam categories.
 * @param value - candidate value to validate or normalize
 * @returns - normalized exam category
 */
export function normalizeCategory(value: unknown): ExamCategory {
  for (const category of EXAM_CATEGORIES) {
    if (category === value) return category
  }
  return 'Other'
}
