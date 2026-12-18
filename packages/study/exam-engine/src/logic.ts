/** Pure progression and spaced-repetition rules, covered independently of Cordis. */
import type { Flashcard, PracticeState, ReviewGrade } from './types.ts'

export const STARTING_HEARTS = 5
export const ANSWER_XP = 10
export const REVIEW_XP = 3

/** Empty record for a new Workspace. */
export function emptyPracticeState(): PracticeState {
  return { xp: 0, dailyXp: 0, dailyStreak: 0, hearts: STARTING_HEARTS, lastActiveDate: '', flashcards: [], exams: [] }
}

/** UTC day key; it is independent of machine locale and daylight-saving changes. */
export function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10)
}

/** Start a new day with a full heart meter without advancing the streak until the learner practices. */
export function resetForToday(state: PracticeState, now: number): PracticeState {
  const today = utcDay(now)
  return state.lastActiveDate === today ? state : { ...state, hearts: STARTING_HEARTS, dailyXp: 0 }
}

/** Mark active practice, advancing a consecutive UTC-day streak once per day. */
export function touchDay(state: PracticeState, now: number): PracticeState {
  const today = utcDay(now)
  if (state.lastActiveDate === today) return state
  const yesterday = utcDay(now - 24 * 60 * 60 * 1000)
  const streak = state.lastActiveDate === yesterday ? state.dailyStreak + 1 : 1
  return { ...state, lastActiveDate: today, dailyStreak: streak, hearts: STARTING_HEARTS, dailyXp: 0 }
}

/** Apply one answer to the local progression meter. */
export function recordPracticeAnswer(state: PracticeState, correct: boolean, now: number): PracticeState {
  const current = touchDay(state, now)
  if (!correct) return { ...current, hearts: Math.max(0, current.hearts - 1) }
  return {
    ...current,
    xp: Math.min(Number.MAX_SAFE_INTEGER, current.xp + ANSWER_XP),
    dailyXp: Math.min(Number.MAX_SAFE_INTEGER, current.dailyXp + ANSWER_XP),
  }
}

/** Apply one SM-2-inspired review grade with a capped, transparent interval schedule. */
export function reviewFlashcard(card: Flashcard, grade: ReviewGrade, now: number): Flashcard {
  let intervalDays: number
  if (grade === 'again') intervalDays = 0
  else if (grade === 'hard') intervalDays = Math.max(1, Math.round(Math.max(1, card.intervalDays) * 1.2))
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
