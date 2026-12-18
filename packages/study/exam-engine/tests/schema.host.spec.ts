import { describe, expect, it } from 'vitest'
import { examPackSchema } from '../src/exam-validation.ts'

const valid = {
  id: 'tiny', title: 'Tiny exam', language: 'en', mode: 'exam', durationSeconds: 120, questionTimeSeconds: 30,
  questions: [{ id: 'q1', section: 'Reading', prompt: 'Pick one', options: ['A', 'B'], answerIndex: 1 }],
}

describe('exam pack schema', () => {
  it('accepts a valid pack and rejects answer indexes outside its choices', () => {
    expect(examPackSchema.safeParse(valid).success).toBe(true)
    expect(examPackSchema.safeParse({ ...valid, questions: [{ ...valid.questions[0], answerIndex: 2 }] }).success).toBe(false)
  })
  it('rejects repeated question ids and unexpected fields', () => {
    expect(examPackSchema.safeParse({ ...valid, questions: [valid.questions[0], valid.questions[0]] }).success).toBe(false)
    expect(examPackSchema.safeParse({ ...valid, unexpected: true }).success).toBe(false)
  })
})
