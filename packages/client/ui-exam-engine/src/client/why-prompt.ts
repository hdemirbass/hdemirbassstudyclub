/** Compose the complete mistake context the active Socratic tutor needs. */
import type { ExamQuestion } from '@deepseek-ai/dsh-exam-engine/types'
import type { ExamEngineKey } from './locales.ts'

/** A submitted or timed-out answer. */
export interface WhyAnswer { readonly choice: number | null; readonly correct: boolean }

/** Localized translation function required to compose Ask Why context. */
export type WhyTranslate = (key: ExamEngineKey, params?: Record<string, unknown>) => string

/** Include the whole item, every choice, the learner's answer, and the key. */
export function targetedWhyPrompt(t: WhyTranslate, question: ExamQuestion, answer: WhyAnswer): string {
  const choice = answer.choice === null ? t('wrong') : question.options[answer.choice] ?? t('wrong')
  return [
    t('why.instruction'),
    `${t('question.label')}: ${question.prompt}`,
    `${t('options.label')}:`,
    ...question.options.map((option, index) => `${index + 1}. ${option}`),
    `${t('choice.label')}: ${choice}`,
    `${t('why.answer.label')}: ${question.options[question.answerIndex]}`,
    question.explanation ?? '',
  ].filter(Boolean).join('\n')
}
