/** Small offline bundled packs used when the user has not imported an exam. */
import type { ExamPack } from '@deepseek-ai/dsh-exam-engine/types'
import { parseExamPack } from './validation.ts'
import tyt from './samples/tyt-mini.json'
import ielts from './samples/ielts-mini.json'

function bundledPack(value: unknown, filename: string): ExamPack {
  const pack = parseExamPack(value)
  if (pack === undefined) throw new Error(`Bundled exam sample ${filename} does not match the exam-pack schema.`)
  return pack
}

export const samplePacks: readonly ExamPack[] = [
  bundledPack(tyt, 'tyt-mini.json'),
  bundledPack(ielts, 'ielts-mini.json'),
]
