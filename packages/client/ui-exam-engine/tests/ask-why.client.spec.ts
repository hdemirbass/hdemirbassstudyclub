import { describe, expect, it } from 'vitest'
import { en } from '../src/client/locales.ts'
import { targetedWhyPrompt } from '../src/client/why-prompt.ts'
import type { ExamEngineKey } from '../src/client/locales.ts'

const t = (key: ExamEngineKey): string => en[key]

describe('Ask Why tutor handoff', () => {
  it('sends the question, every option, the learner answer, and the key', () => {
    const prompt = targetedWhyPrompt(t, {
      id: 'q', section: 'Reading', prompt: 'Which word means reduce?', options: ['Predict', 'Mitigate'],
      answerIndex: 1, explanation: 'Mitigate means lessen.',
    }, { choice: 0, correct: false })
    expect(prompt).toContain('Which word means reduce?')
    expect(prompt).toContain('1. Predict')
    expect(prompt).toContain('2. Mitigate')
    expect(prompt).toContain('My answer: Predict')
    expect(prompt).toContain('Correct answer: Mitigate')
    expect(prompt).toContain('Mitigate means lessen.')
  })

  it('identifies an unanswered timed-out item without omitting the answer key', () => {
    const prompt = targetedWhyPrompt(t, {
      id: 'q', section: 'Grammar', prompt: 'Choose one.', options: ['A', 'B'], answerIndex: 1,
    }, { choice: null, correct: false })
    expect(prompt).toContain('My answer: Incorrect')
    expect(prompt).toContain('Correct answer: B')
  })
})
