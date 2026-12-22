/** Pure progression and spaced-repetition rules, covered independently of Cordis. */
import type { Flashcard, PdfExamRecord, PracticeState, ReviewGrade, StudySheetRecord } from './types.ts'

/** Starting number of practice hearts for a new learner state. */
export const STARTING_HEARTS = 5
/** XP awarded for a correct practice answer. */
export const ANSWER_XP = 10
/** XP awarded for reviewing flashcards or completed practice. */
export const REVIEW_XP = 3

/**
 * Empty record for a new Workspace.
 * @returns - updated practice state
 */
export function emptyPracticeState(): PracticeState {
  return { xp: 0, dailyXp: 0, dailyStreak: 0, hearts: STARTING_HEARTS, lastActiveDate: '', flashcards: [], exams: [], pdfExams: [], studySheets: [] }
}

/**
 * Insert or replace one study-sheet record by its stable `key`, capped at `limit` most recent entries.
 * @param state - current practice state
 * @param record - study-sheet record to store or merge
 * @param limit - maximum number of items to keep or return
 * @returns - updated practice state
 */
export function upsertStudySheetRecord(state: PracticeState, record: StudySheetRecord, limit = 200): PracticeState {
  const list = state.studySheets ?? []
  const rest = list.filter(item => item.key !== record.key)
  return { ...state, studySheets: [record, ...rest].slice(0, Math.max(1, limit)) }
}

/**
 * Remove one study-sheet record by its stable `key`.
 * @param state - current practice state
 * @param key - record or storage key
 * @returns - updated practice state
 */
export function removeStudySheetRecord(state: PracticeState, key: string): PracticeState {
  return { ...state, studySheets: (state.studySheets ?? []).filter(item => item.key !== key) }
}

/**
 * Insert or replace one PDF exam record by its stable `key`, capped at `limit` most recent entries.
 * @param state - current practice state
 * @param record - PDF exam record to store or merge
 * @param limit - maximum number of items to keep or return
 * @returns - updated practice state
 */
export function upsertPdfExamRecord(state: PracticeState, record: PdfExamRecord, limit = 500): PracticeState {
  const list = state.pdfExams ?? []
  const prior = list.find(item => item.key === record.key)
  const nextRecord = record.history !== undefined || prior?.history === undefined
    ? record
    : { ...record, history: prior.history }
  const rest = list.filter(item => item.key !== record.key)
  return { ...state, pdfExams: [nextRecord, ...rest].slice(0, Math.max(1, limit)) }
}

/**
 * Remove one PDF exam metadata record by its stable `key`.
 * @param state - current practice state
 * @param key - record or storage key
 * @returns - updated practice state
 */
export function removePdfExamRecord(state: PracticeState, key: string): PracticeState {
  return { ...state, pdfExams: (state.pdfExams ?? []).filter(item => item.key !== key) }
}

/**
 * UTC day key; it is independent of machine locale and daylight-saving changes.
 * @param now - current Unix timestamp in milliseconds
 * @returns - formatted result string
 */
export function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10)
}

/**
 * Start a new day with a full heart meter without advancing the streak until the learner practices.
 * @param state - current practice state
 * @param now - current Unix timestamp in milliseconds
 * @returns - updated practice state
 */
export function resetForToday(state: PracticeState, now: number): PracticeState {
  const today = utcDay(now)
  return state.lastActiveDate === today ? state : { ...state, hearts: STARTING_HEARTS, dailyXp: 0 }
}

/**
 * Mark active practice, advancing a consecutive UTC-day streak once per day.
 * @param state - current practice state
 * @param now - current Unix timestamp in milliseconds
 * @returns - updated practice state
 */
export function touchDay(state: PracticeState, now: number): PracticeState {
  const today = utcDay(now)
  if (state.lastActiveDate === today) return state
  const yesterday = utcDay(now - 24 * 60 * 60 * 1000)
  const streak = state.lastActiveDate === yesterday ? state.dailyStreak + 1 : 1
  return { ...state, lastActiveDate: today, dailyStreak: streak, hearts: STARTING_HEARTS, dailyXp: 0 }
}

/**
 * Apply one answer to the local progression meter.
 * @param state - current practice state
 * @param correct - whether the answer was correct
 * @param now - current Unix timestamp in milliseconds
 * @returns - updated practice state
 */
export function recordPracticeAnswer(state: PracticeState, correct: boolean, now: number): PracticeState {
  const current = touchDay(state, now)
  if (!correct) return { ...current, hearts: Math.max(0, current.hearts - 1) }
  return {
    ...current,
    xp: Math.min(Number.MAX_SAFE_INTEGER, current.xp + ANSWER_XP),
    dailyXp: Math.min(Number.MAX_SAFE_INTEGER, current.dailyXp + ANSWER_XP),
  }
}

/**
 * Apply one SM-2-inspired review grade with a capped, transparent interval schedule.
 * @param card - flashcard to update or schedule
 * @param grade - self-assessed review grade
 * @param now - current Unix timestamp in milliseconds
 * @returns - updated flashcard with the next schedule
 */
export function reviewFlashcard(card: Flashcard, grade: ReviewGrade, now: number): Flashcard {
  let intervalDays: number
  if (grade === 'again') intervalDays = 0
  else if (grade === 'hard') intervalDays = Math.max(1, Math.round(Math.max(1, card.intervalDays) * 1.2))
  else if (grade === 'easy') intervalDays = card.repetitions === 0 ? 4 : Math.min(365, Math.max(1, Math.round(Math.max(1, card.intervalDays) * 2.5)))
  else if (card.repetitions === 0) intervalDays = 1
  else if (card.repetitions === 1) intervalDays = 3
  else intervalDays = Math.min(365, Math.max(1, card.intervalDays * 2))
  return {
    ...card,
    dueAt: now + intervalDays * 24 * 60 * 60 * 1000,
    intervalDays,
    repetitions: grade === 'again' ? 0 : card.repetitions + 1,
    lapses: grade === 'again' ? card.lapses + 1 : card.lapses,
  }
}
