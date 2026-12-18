import { describe, expect, it } from 'vitest'
import { parseExamPack } from '../src/client/validation.ts'

const valid = {
  id: 'tiny',
  title: 'Tiny exam',
  language: 'en',
  mode: 'exam',
  durationSeconds: 120,
  questionTimeSeconds: 30,
  questions: [{ id: 'q1', section: 'Reading', prompt: 'Pick one', options: ['A', 'B'], answerIndex: 1 }],
}

describe('client exam-pack validation', () => {
  it('accepts the documented shape and optional question fields', () => {
    expect(parseExamPack(valid)).toEqual(valid)
    expect(parseExamPack({
      ...valid,
      questions: [{ ...valid.questions[0], explanation: '', timeLimitSeconds: 5 }],
    })).not.toBeUndefined()
  })

  it('rejects unknown fields, invalid answer indexes, and duplicate question ids', () => {
    expect(parseExamPack({ ...valid, unexpected: true })).toBeUndefined()
    expect(parseExamPack({
      ...valid,
      questions: [{ ...valid.questions[0], answerIndex: 2 }],
    })).toBeUndefined()
    expect(parseExamPack({
      ...valid,
      questions: [valid.questions[0], { ...valid.questions[0] }],
    })).toBeUndefined()
  })

  it('rejects question and pack values outside their documented limits', () => {
    expect(parseExamPack({ ...valid, durationSeconds: 29 })).toBeUndefined()
    expect(parseExamPack({
      ...valid,
      questions: [{ ...valid.questions[0], timeLimitSeconds: 4 }],
    })).toBeUndefined()
  })
})
