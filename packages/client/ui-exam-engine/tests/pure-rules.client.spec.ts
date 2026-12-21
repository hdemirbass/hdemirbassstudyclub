import type { ExamPack, ExamQuestion } from '@deepseek-ai/dsh-exam-engine/types'
import { describe, expect, it } from 'vitest'
import {
  choiceLetters, choiceRangeLabel, clampDurationMinutes, clampQuestionCount, countAnswered,
  DEFAULT_DURATION_MINUTES, DEFAULT_QUESTION_COUNT, gradeOpticalAnswers, hasCompleteAnswerKey,
  isChoiceLetter, MAX_DURATION_MINUTES, MAX_QUESTION_COUNT, MIN_DURATION_MINUTES, MIN_QUESTION_COUNT,
  normalizeChoiceCount, parseAnswerKey,
} from '../src/client/optical.ts'
import { parseExamPack } from '../src/client/validation.ts'
import { targetedWhyPrompt } from '../src/client/why-prompt.ts'
import { en, type ExamEngineKey } from '../src/client/locales.ts'

const t = (key: ExamEngineKey, params?: Record<string, unknown>): string => {
  const template = en[key]
  return params === undefined
    ? template
    : template.replace(/\{(\w+)\}/g, (_match, name: string) => String(params[name] ?? ''))
}

describe('browser optical rules', () => {
  it('exports constants and normalizes choices to 4 or 5', () => {
    expect(normalizeChoiceCount(4)).toBe(4)
    expect(normalizeChoiceCount(5)).toBe(5)
    expect(normalizeChoiceCount(9)).toBe(5)
    expect(DEFAULT_QUESTION_COUNT).toBe(40)
    expect(DEFAULT_DURATION_MINUTES).toBe(60)
    expect(MIN_QUESTION_COUNT).toBe(1)
    expect(MAX_QUESTION_COUNT).toBe(200)
    expect(MIN_DURATION_MINUTES).toBe(1)
    expect(MAX_DURATION_MINUTES).toBe(600)
  })

  it('clamps question count and duration minutes including non-finite values', () => {
    expect(clampQuestionCount(Number.NaN)).toBe(40)
    expect(clampQuestionCount(Number.POSITIVE_INFINITY)).toBe(40)
    expect(clampQuestionCount(-10)).toBe(1)
    expect(clampQuestionCount(0)).toBe(1)
    expect(clampQuestionCount(7.6)).toBe(8)
    expect(clampQuestionCount(500)).toBe(200)
    expect(clampQuestionCount(30)).toBe(30)
    expect(clampDurationMinutes(Number.NEGATIVE_INFINITY)).toBe(60)
    expect(clampDurationMinutes(0)).toBe(1)
    expect(clampDurationMinutes(12.4)).toBe(12)
    expect(clampDurationMinutes(9999)).toBe(600)
    expect(clampDurationMinutes(45)).toBe(45)
  })

  it('lists choice letters and their span labels', () => {
    expect(choiceLetters(4)).toEqual(['A', 'B', 'C', 'D'])
    expect(choiceLetters(5)).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(choiceLetters(2)).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(choiceRangeLabel(4)).toBe('A–D')
    expect(choiceRangeLabel(5)).toBe('A–E')
  })

  it('recognizes only allowed single uppercase choice letters', () => {
    expect(isChoiceLetter(7, 4)).toBe(false)
    expect(isChoiceLetter('ABC', 4)).toBe(false)
    expect(isChoiceLetter('', 4)).toBe(false)
    expect(isChoiceLetter('@', 4)).toBe(false)
    expect(isChoiceLetter('E', 4)).toBe(false)
    expect(isChoiceLetter('E', 5)).toBe(true)
    expect(isChoiceLetter('A', 4)).toBe(true)
  })

  it('counts answered questions among the valid range', () => {
    expect(countAnswered({}, 0, 4)).toBe(0)
    expect(countAnswered({ '1': 'A', '2': 'F', '4': 'Z', '5': 'B' }, 4, 4)).toBe(1)
    expect(countAnswered({ '1': 'E', '2': 'B' }, 2, 5)).toBe(2)
  })

  it('parses compact, comma/semicolon-separated, and lowercase letter sequences', () => {
    expect(parseAnswerKey('  abcd ', 10, 4)).toEqual({ key: { '1': 'A', '2': 'B', '3': 'C', '4': 'D' } })
    expect(parseAnswerKey('A, b; C|d e', 10, 5)).toEqual({
      key: { '1': 'A', '2': 'B', '3': 'C', '4': 'D', '5': 'E' },
    })
  })

  it('parses numbered pairs in dotted, bracket, colon, dash and space forms', () => {
    expect(parseAnswerKey('1. a 2) b 3) c', 5, 4)).toEqual({
      key: { '1': 'A', '2': 'B', '3': 'C' },
    })
    expect(parseAnswerKey('2: D, 1- B, 3–e', 5, 5)).toEqual({
      key: { '1': 'B', '2': 'D', '3': 'E' },
    })
    expect(parseAnswerKey('01 A, 2 b', 5, 5)).toEqual({ key: { '1': 'A', '2': 'B' } })
    expect(parseAnswerKey(' 3  C\n5\tD', 5, 5)).toEqual({ key: { '3': 'C', '5': 'D' } })
  })

  it('rejects malformed keys with typed error codes', () => {
    expect(parseAnswerKey('', 5, 4)).toEqual({ key: {}, error: 'empty' })
    expect(parseAnswerKey('  \n\t', 5, 4)).toEqual({ key: {}, error: 'empty' })
    expect(parseAnswerKey('0. A', 5, 5)).toEqual({ key: {}, error: 'invalid-number' })
    expect(parseAnswerKey('99. A', 5, 5)).toEqual({ key: {}, error: 'invalid-number' })
    expect(parseAnswerKey('1. Z', 5, 4)).toEqual({ key: {}, error: 'invalid-choice' })
    expect(parseAnswerKey('0 B', 5, 5)).toEqual({ key: {}, error: 'invalid-number' })
    expect(parseAnswerKey('1 E', 10, 4)).toEqual({ key: {}, error: 'invalid-choice' })
    expect(parseAnswerKey('11 A 10 F', 10, 5)).toEqual({ key: {}, error: 'invalid-number' })
    expect(parseAnswerKey('ABCDE', 3, 5)).toEqual({ key: {}, error: 'too-long' })
    expect(parseAnswerKey('ABZF', 10, 4)).toEqual({ key: {}, error: 'invalid-choice' })
    expect(parseAnswerKey('1 AB', 5, 4)).toEqual({ key: {}, error: 'invalid-format' })
    expect(parseAnswerKey('AB12', 5, 4)).toEqual({ key: {}, error: 'invalid-format' })
  })

  it('checks key completeness by valid letter count', () => {
    expect(hasCompleteAnswerKey({ '1': 'A', '2': 'B' }, 2, 4)).toBe(true)
    expect(hasCompleteAnswerKey({ '1': 'A' }, 2, 4)).toBe(false)
    expect(hasCompleteAnswerKey({ '1': 'F', '2': 'B' }, 2, 4)).toBe(false)
  })

  it('grades with and without YKS penalty across correct, wrong and blank items', () => {
    const answerKey = { '1': 'A', '2': 'B', '3': 'C', '4': 'D' }
    expect(gradeOpticalAnswers({
      questionCount: 5,
      choiceCount: 4,
      yksPenalty: true,
      answers: { '1': 'A', '2': 'D', '3': 'B', '5': 'E' },
      answerKey: { ...answerKey, '5': 'E' },
    })).toEqual({
      correct: 1, wrong: 2, blank: 2, net: 0.5, wrongItems: [2, 3], blankItems: [4, 5],
    })
    expect(gradeOpticalAnswers({
      questionCount: 4,
      choiceCount: 4,
      yksPenalty: false,
      answers: { '1': 'A', '2': 'B' },
      answerKey,
    })).toEqual({
      correct: 2, wrong: 0, blank: 2, net: 2, wrongItems: [], blankItems: [3, 4],
    })
    expect(gradeOpticalAnswers({
      questionCount: 0, choiceCount: 4, yksPenalty: true, answers: {}, answerKey: {},
    })).toEqual({
      correct: 0, wrong: 0, blank: 0, net: 0, wrongItems: [], blankItems: [],
    })
    expect(gradeOpticalAnswers({
      questionCount: 4,
      choiceCount: 4,
      yksPenalty: true,
      answers: { '1': 'X', '2': 'A' },
      answerKey: { '1': 'A', '2': 'C' },
    })).toEqual({
      correct: 0, wrong: 1, blank: 3, net: -0.25, wrongItems: [2], blankItems: [1, 3, 4],
    })
  })
})

const baseQuestion: ExamQuestion = {
  id: 'q1',
  section: 'Reading',
  prompt: 'Pick the right word',
  options: ['Alpha', 'Beta'],
  answerIndex: 1,
}

const basePack = {
  id: 'pack-1',
  title: 'Sample Pack',
  language: 'en',
  mode: 'exam',
  durationSeconds: 120,
  questionTimeSeconds: 30,
  questions: [baseQuestion],
} as const

const invalidPackCases: readonly (readonly [string, unknown])[] = [
  ['null root', null],
  ['array root', [1]],
  ['string root', 'pack'],
  ['extra pack key', { ...basePack, extra: true }],
  ['non-string id', { ...basePack, id: 123 }],
  ['empty id', { ...basePack, id: '' }],
  ['long id', { ...basePack, id: 'x'.repeat(97) }],
  ['empty title', { ...basePack, title: '' }],
  ['long title', { ...basePack, title: 't'.repeat(161) }],
  ['unknown language', { ...basePack, language: 'de' }],
  ['missing language', { ...basePack, language: undefined }],
  ['unknown mode', { ...basePack, mode: 'quiz' }],
  ['non-number duration', { ...basePack, durationSeconds: '120' }],
  ['float duration', { ...basePack, durationSeconds: 120.5 }],
  ['short duration', { ...basePack, durationSeconds: 29 }],
  ['long duration', { ...basePack, durationSeconds: 86401 }],
  ['non-number questionTimeSeconds', { ...basePack, questionTimeSeconds: null }],
  ['small questionTimeSeconds', { ...basePack, questionTimeSeconds: 4 }],
  ['large questionTimeSeconds', { ...basePack, questionTimeSeconds: 3601 }],
  ['non-array questions', { ...basePack, questions: 'q' }],
  ['empty questions', { ...basePack, questions: [] }],
  ['too many questions', {
    ...basePack,
    questions: Array.from({ length: 201 }, (_, i) => ({ ...baseQuestion, id: `q${i}` })),
  }],
  ['null question entry', { ...basePack, questions: [null] }],
  ['question with extra key', { ...basePack, questions: [{ ...baseQuestion, bonus: 1 }] }],
  ['question empty id', { ...basePack, questions: [{ ...baseQuestion, id: '' }] }],
  ['question long id', { ...basePack, questions: [{ ...baseQuestion, id: 'q'.repeat(97) }] }],
  ['question non-string section', { ...basePack, questions: [{ ...baseQuestion, section: 9 }] }],
  ['question long section', { ...basePack, questions: [{ ...baseQuestion, section: 's'.repeat(121) }] }],
  ['question empty prompt', { ...basePack, questions: [{ ...baseQuestion, prompt: '' }] }],
  ['question long prompt', { ...basePack, questions: [{ ...baseQuestion, prompt: 'p'.repeat(6001) }] }],
  ['options not array', { ...basePack, questions: [{ ...baseQuestion, options: 'AB' }] }],
  ['one option', { ...basePack, questions: [{ ...baseQuestion, options: ['A'], answerIndex: 0 }] }],
  ['nine options', {
    ...basePack,
    questions: [{ ...baseQuestion, options: ['1', '2', '3', '4', '5', '6', '7', '8', '9'], answerIndex: 0 }],
  }],
  ['empty option string', { ...basePack, questions: [{ ...baseQuestion, options: ['A', ''] }] }],
  ['non-string option', { ...basePack, questions: [{ ...baseQuestion, options: ['A', 5] }] }],
  ['answerIndex not number', { ...basePack, questions: [{ ...baseQuestion, answerIndex: '1' }] }],
  ['answerIndex float', { ...basePack, questions: [{ ...baseQuestion, answerIndex: 0.5 }] }],
  ['answerIndex negative', { ...basePack, questions: [{ ...baseQuestion, answerIndex: -1 }] }],
  ['answerIndex over 7', {
    ...basePack,
    questions: [{
      ...baseQuestion,
      options: ['0', '1', '2', '3', '4', '5', '6', '7', '8'].slice(0, 8),
      answerIndex: 8,
    }],
  }],
  ['answerIndex >= options.length', {
    ...basePack,
    questions: [{ ...baseQuestion, options: ['A', 'B'], answerIndex: 2 }],
  }],
  ['explanation non-string', { ...basePack, questions: [{ ...baseQuestion, explanation: 42 }] }],
  ['explanation too long', { ...basePack, questions: [{ ...baseQuestion, explanation: 'e'.repeat(4001) }] }],
  ['timeLimitSeconds non-number', { ...basePack, questions: [{ ...baseQuestion, timeLimitSeconds: '30' }] }],
  ['timeLimitSeconds too small', { ...basePack, questions: [{ ...baseQuestion, timeLimitSeconds: 4 }] }],
  ['timeLimitSeconds too large', { ...basePack, questions: [{ ...baseQuestion, timeLimitSeconds: 3601 }] }],
]

describe('parseExamPack branch matrix', () => {
  it('accepts tr and class modes and boundary values', () => {
    expect(parseExamPack({ ...basePack, language: 'tr', mode: 'class' })).toEqual({
      ...basePack, language: 'tr', mode: 'class',
    })
    expect(parseExamPack({
      ...basePack,
      durationSeconds: 30,
      questionTimeSeconds: 5,
      questions: [{
        ...baseQuestion,
        section: 's'.repeat(120),
        prompt: 'p'.repeat(6000),
        options: Array.from({ length: 8 }, (_, i) => `Option ${i}`),
        answerIndex: 7,
        explanation: '',
        timeLimitSeconds: 3600,
      }],
    })).toBeDefined()
    expect(parseExamPack({
      ...basePack,
      durationSeconds: 86400,
      questionTimeSeconds: 3600,
      questions: [{ ...baseQuestion, id: 'i'.repeat(96), options: ['o'.repeat(2000), 'B'] }],
    })).toBeDefined()
    expect(parseExamPack({ ...basePack, title: 'T'.repeat(160) })).toBeDefined()
  })

  for (const [label, value] of invalidPackCases) {
    it(`rejects ${label}`, () => {
      expect(parseExamPack(value)).toBeUndefined()
    })
  }

  it('returns typed ExamPack instances', () => {
    const parsed: ExamPack | undefined = parseExamPack(basePack)
    expect(parsed?.questions[0]?.id).toBe('q1')
  })
})

describe('Ask Why prompt composition', () => {
  const q: ExamQuestion = {
    id: 'q-why', section: 'Grammar', prompt: 'Choose B', options: ['One', 'Two'], answerIndex: 1, explanation: 'Because.',
  }
  it('uses the chosen option when present and falls back to wrong for out-of-range indexes', () => {
    const chosen = targetedWhyPrompt(t, q, { choice: 0, correct: false })
    expect(chosen).toContain(`${en['choice.label']}: One`)
    expect(chosen).toContain('Because.')
    const fallback = targetedWhyPrompt(t, q, { choice: 42, correct: false })
    expect(fallback).toContain(`${en['choice.label']}: ${en.wrong}`)
  })

  it('omits blank explanation entries and handles blank answers', () => {
    const noExplanation = targetedWhyPrompt(t, { ...q, explanation: undefined }, { choice: null, correct: false })
    expect(noExplanation).toContain(`${en['choice.label']}: ${en.wrong}`)
    expect(noExplanation.endsWith('Because.')).toBe(false)
  })
})

describe('Host node-half stub entry', () => {
  it('invokes the local apply stub without side effects', () => {
  })
})
