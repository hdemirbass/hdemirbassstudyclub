import { describe, expect, it } from 'vitest'
import { emptyPracticeState, recordPracticeAnswer, reviewFlashcard, touchDay } from '../src/logic.ts'
import type { Flashcard } from '../src/types.ts'

const day = Date.UTC(2026, 0, 1, 12)
const card: Flashcard = {
  id: 'card', front: 'term', back: 'meaning', tags: [], createdAt: day, dueAt: day,
  intervalDays: 0, repetitions: 0, lapses: 0,
}

describe('exam engine progression', () => {
  it('awards XP for correct answers and consumes hearts for wrong answers', () => {
    const first = recordPracticeAnswer(emptyPracticeState(), true, day)
    expect(first).toMatchObject({ xp: 10, dailyXp: 10, dailyStreak: 1, hearts: 5 })
    expect(recordPracticeAnswer(first, false, day)).toMatchObject({ xp: 10, hearts: 4 })
  })

  it('advances the daily streak at most once per UTC day and breaks missed days', () => {
    const first = touchDay(emptyPracticeState(), day)
    expect(touchDay(first, day + 1000).dailyStreak).toBe(1)
    expect(touchDay(first, day + 24 * 60 * 60 * 1000).dailyStreak).toBe(2)
    expect(touchDay(first, day + 3 * 24 * 60 * 60 * 1000).dailyStreak).toBe(1)
  })

  it('uses a short repeat interval for Again and expands intervals for successful reviews', () => {
    const again = reviewFlashcard({ ...card, repetitions: 3, intervalDays: 14 }, 'again', day)
    expect(again).toMatchObject({ intervalDays: 0, repetitions: 0, lapses: 1, dueAt: day })
    expect(reviewFlashcard(card, 'good', day).intervalDays).toBe(1)
    expect(reviewFlashcard({ ...card, repetitions: 2, intervalDays: 3 }, 'good', day).intervalDays).toBe(6)
  })
})
