import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { ExamCategory, ExamPack, Flashcard, PdfExamConfig, PdfExamRecord, PracticeState } from '../src/types.ts'
import {
  choiceLetters, countAnswered, DEFAULT_PDF_CONFIG, DEFAULT_PDF_QUESTION_COUNT, EXAM_CATEGORIES,
  gradeOpticalAnswers, hasCompleteAnswerKey, isChoiceLetter, normalizeCategory, parseAnswerKey,
} from '../src/optical.ts'
import {
  assertSafeExamFileName, DEFAULT_EXAMS_FOLDER_LABEL, EXAMS_FOLDER, ExamLibraryError, ExamLibraryStore,
  examTitleFromFileName, isPdfBytes, MAX_JSON_FILE_BYTES, MAX_PDF_BYTES, resolveStudyExamsRoot, sanitizeUploadPdfName,
  STUDY_WORKSPACE_FOLDER,
} from '../src/exam-library.ts'
import {
  ANSWER_XP, emptyPracticeState, recordPracticeAnswer, removePdfExamRecord, resetForToday, reviewFlashcard, REVIEW_XP,
  STARTING_HEARTS, touchDay, upsertPdfExamRecord, utcDay,
} from '../src/logic.ts'
import {
  examEngineDomain, examPackSchema, flashcardSchema, pdfExamConfigSchema, pdfExamHistoryPointSchema,
  pdfExamProgressSchema, pdfExamRecordSchema, pdfExamResultSchema, practiceStateSchema, reviewGradeSchema,
} from '../src/schema.ts'
import packageDefault from '../src/index.ts'
import ExamEngine from '../src/ExamEngine.ts'
import { apply as clientFaceApply, inject as clientFaceInject } from '../src/client/index.ts'

const PDF_BYTES = new TextEncoder().encode('%PDF-1.7\n%test fixture pdf body\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF\n')

function makePack(id = 'pack-1'): ExamPack {
  return {
    id,
    title: 'Local JSON Pack',
    language: 'en',
    mode: 'exam',
    durationSeconds: 60,
    questionTimeSeconds: 30,
    questions: [{ id: `${id}-q1`, section: 'S', prompt: '2+2?', options: ['3', '4'], answerIndex: 1 }],
  }
}

function makeConfig(overrides: Partial<PdfExamConfig> = {}): PdfExamConfig {
  return {
    questionCount: 40, choiceCount: 5, timerMode: 'countdown', durationSeconds: 3600, yksPenalty: true, ...overrides,
  }
}

function makeProgress(overrides: Partial<NonNullable<PdfExamRecord['progress']>> = {}): NonNullable<PdfExamRecord['progress']> {
  return {
    answers: { '1': 'A', '2': 'E' }, flags: [2], page: 3, elapsedSeconds: 120, paused: false, startedAt: 50, updatedAt: 120,
    ...overrides,
  }
}

function makeRecord(overrides: Partial<PdfExamRecord> = {}): PdfExamRecord {
  return {
    key: 'host:a.pdf',
    fileName: 'a.pdf',
    title: 'A',
    category: 'YKS/TYT',
    origin: 'local',
    size: 10,
    status: 'in-progress',
    updatedAt: 100,
    ...overrides,
  }
}

function makeFlashcard(overrides: Partial<Flashcard> = {}): Flashcard {
  return {
    id: 'fc-1', front: 'Front', back: 'Back', tags: ['tag'],
    createdAt: 1000, dueAt: 2000, intervalDays: 0, repetitions: 0, lapses: 0, ...overrides,
  }
}

let tempDir = ''
let examsDir = ''

beforeEach(async () => {
  tempDir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'dsh-exam-lib-test-')))
  examsDir = path.join(tempDir, 'workspace', 'exams')
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(tempDir, { recursive: true, force: true })
})

describe('Host optical helpers', () => {
  it('exposes category constants, default 40-question setup, and 1..8 choice letter clamping', () => {
    expect(EXAM_CATEGORIES).toEqual(['YKS/TYT', 'YKS/AYT', 'IELTS', 'Other'])
    expect(DEFAULT_PDF_QUESTION_COUNT).toBe(40)
    expect(DEFAULT_PDF_CONFIG).toEqual({
      questionCount: 40, choiceCount: 5, timerMode: 'countdown', durationSeconds: 3600, yksPenalty: true,
    })
    expect(choiceLetters(4)).toEqual(['A', 'B', 'C', 'D'])
    expect(choiceLetters(5)).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(choiceLetters(0)).toEqual(['A'])
    expect(choiceLetters(12)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'])
    expect(choiceLetters(2.9)).toEqual(['A', 'B'])

    expect(isChoiceLetter('E', 5)).toBe(true)
    expect(isChoiceLetter('E', 4)).toBe(false)
    expect(isChoiceLetter('A', 0)).toBe(true) // choiceCount clamped to minimum 1
    expect(isChoiceLetter('H', 99)).toBe(true) // choiceCount clamped to max 8
    expect(isChoiceLetter('I', 99)).toBe(false)
    expect(isChoiceLetter('F', 5)).toBe(false)
    expect(isChoiceLetter('a', 5)).toBe(false)
    expect(isChoiceLetter('AA', 5)).toBe(false)
    expect(isChoiceLetter('', 5)).toBe(false)
    expect(isChoiceLetter(1, 5)).toBe(false)

    expect(normalizeCategory('YKS/TYT')).toBe('YKS/TYT')
    expect(normalizeCategory('YKS/AYT')).toBe('YKS/AYT')
    expect(normalizeCategory('IELTS')).toBe('IELTS')
    expect(normalizeCategory('Other')).toBe('Other')
    expect(normalizeCategory('TOEFL')).toBe('Other')
    expect(normalizeCategory(null)).toBe('Other')
  })

  it('counts valid answers, parses all paste formats, and returns precise error codes', () => {
    expect(countAnswered({ '1': 'A', '2': 'E', '3': 'Z', '4': 'B' }, 4, 5)).toBe(3)
    expect(countAnswered({ '1': 'A', '2': 'E' }, 4, 4)).toBe(1)

    expect(parseAnswerKey('ABCDE\nab', 10, 5)).toEqual({
      key: { '1': 'A', '2': 'B', '3': 'C', '4': 'D', '5': 'E', '6': 'A', '7': 'B' },
    })
    expect(parseAnswerKey('A, C, B, D', 4, 4)).toEqual({ key: { '1': 'A', '2': 'C', '3': 'B', '4': 'D' } })
    expect(parseAnswerKey('A;B|C D', 5, 5)).toEqual({ key: { '1': 'A', '2': 'B', '3': 'C', '4': 'D' } })
    expect(parseAnswerKey('1. A 2) C 3: B 4-d 5–E', 5, 5)).toEqual({
      key: { '1': 'A', '2': 'C', '3': 'B', '4': 'D', '5': 'E' },
    })
    expect(parseAnswerKey('1 A 2 D', 5, 4)).toEqual({ key: { '1': 'A', '2': 'D' } })
    expect(parseAnswerKey('  1 a, 2 B; ', 5, 4)).toEqual({ key: { '1': 'A', '2': 'B' } })
    expect(parseAnswerKey('2. B', 3, 4)).toEqual({ key: { '2': 'B' } })

    expect(parseAnswerKey('', 4, 4)).toEqual({ key: {}, error: 'empty' })
    expect(parseAnswerKey('  \n ', 4, 4)).toEqual({ key: {}, error: 'empty' })
    expect(parseAnswerKey('ABC@D', 5, 5)).toEqual({ key: {}, error: 'invalid-format' })
    expect(parseAnswerKey('123', 5, 5)).toEqual({ key: {}, error: 'invalid-format' })
    expect(parseAnswerKey('AEF', 5, 4)).toEqual({ key: {}, error: 'invalid-choice' })
    expect(parseAnswerKey('ABCDE', 2, 5)).toEqual({ key: {}, error: 'too-long' })
    expect(parseAnswerKey('99. A', 5, 5)).toEqual({ key: {}, error: 'invalid-number' })
    expect(parseAnswerKey('0. A', 5, 5)).toEqual({ key: {}, error: 'invalid-number' })
    expect(parseAnswerKey('99 A', 5, 5)).toEqual({ key: {}, error: 'invalid-number' })
    expect(parseAnswerKey('1. E', 5, 4)).toEqual({ key: {}, error: 'invalid-choice' })
    expect(parseAnswerKey('1 E', 5, 4)).toEqual({ key: {}, error: 'invalid-choice' })
    expect(parseAnswerKey('A', 0, 4)).toEqual({ key: { '1': 'A' } }) // maxQuestions min 1
  })

  it('checks complete answer keys and grades Correct / Wrong / Blank / Net with YKS penalty option', () => {
    const fullKey = { '1': 'A', '2': 'B', '3': 'C', '4': 'D' }
    expect(hasCompleteAnswerKey(fullKey, 4, 4)).toBe(true)
    expect(hasCompleteAnswerKey(fullKey, 5, 4)).toBe(false)
    expect(hasCompleteAnswerKey({ ...fullKey, '3': 'E' }, 4, 4)).toBe(false)
    expect(hasCompleteAnswerKey({}, 0, 4)).toBe(true)

    // key A,B,C,D (choiceCount 4):
    // q1 chosen A -> correct
    // q2 chosen A -> wrong
    // q3 missing answer -> blank (chosen undefined branch)
    // q4 chosen Z (invalid for 4 choices) -> blank (chosen defined but not valid choice letter)
    // q5 has no key -> blank (keyLetter undefined branch; ignored when questionCount is 4)
    const gradedPenalty = gradeOpticalAnswers({
      questionCount: 4,
      choiceCount: 4,
      yksPenalty: true,
      answers: { '1': 'A', '2': 'A', '4': 'Z', '5': 'B' },
      answerKey: { ...fullKey, '5': 'B' },
    })
    expect(gradedPenalty).toEqual({
      correct: 1, wrong: 1, blank: 2, net: 0.75, wrongItems: [2], blankItems: [3, 4],
    })

    const gradedNoPenalty = gradeOpticalAnswers({
      questionCount: 4, choiceCount: 4, yksPenalty: false,
      answers: { '1': 'A', '2': 'B', '3': 'C' },
      answerKey: fullKey,
    })
    expect(gradedNoPenalty).toEqual({
      correct: 3, wrong: 0, blank: 1, net: 3, wrongItems: [], blankItems: [4],
    })

    // 5 right (q5..q9) and 4 wrong (q1..q4) => net = 5 - 4/4 = 4.
    const keys = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [String(i + 1), 'A']))
    const ans = { '1': 'B', '2': 'B', '3': 'B', '4': 'B', '5': 'A', '6': 'A', '7': 'A', '8': 'A', '9': 'A' }
    expect(gradeOpticalAnswers({ questionCount: 9, choiceCount: 5, yksPenalty: true, answers: ans, answerKey: keys }).net).toBe(4)
    // 1 right and 8 wrong => net = 1 - 8/4 = -1 (negative net allowed).
    const ansNegative = { '1': 'A', '2': 'B', '3': 'B', '4': 'B', '5': 'B', '6': 'B', '7': 'B', '8': 'B', '9': 'B' }
    expect(gradeOpticalAnswers({ questionCount: 9, choiceCount: 5, yksPenalty: true, answers: ansNegative, answerKey: keys }).net).toBe(-1)
    // 6 right (q4 also A) and 3 wrong => net = 6 - 0.75 = 5.25.
    const ans2 = { ...ans, '4': 'A' }
    expect(gradeOpticalAnswers({ questionCount: 9, choiceCount: 5, yksPenalty: true, answers: ans2, answerKey: keys }).net).toBe(5.25)
    expect(gradeOpticalAnswers({ questionCount: -3, choiceCount: 5, yksPenalty: true, answers: {}, answerKey: {} }).net).toBe(0)
    expect(gradeOpticalAnswers({ questionCount: 2.5, choiceCount: 4, yksPenalty: false, answers: {}, answerKey: {} }).correct).toBe(0)
  })
})

describe('Sandbox path and file-name safety', () => {
  it('resolves <workspace>/exams from DSH_DESKTOP_WORKSPACE_ROOT or ~/Documents fallback', () => {
    expect(DEFAULT_EXAMS_FOLDER_LABEL).toBe('Documents/hdemirbassstudyclub-workspace/exams')
    expect(STUDY_WORKSPACE_FOLDER).toBe('hdemirbassstudyclub-workspace')
    expect(EXAMS_FOLDER).toBe('exams')

    expect(resolveStudyExamsRoot({ workspaceRoot: tempDir, env: {} })).toBe(path.join(tempDir, 'exams'))
    expect(resolveStudyExamsRoot({ env: { DSH_DESKTOP_WORKSPACE_ROOT: ` ${tempDir} ` } })).toBe(path.join(tempDir, 'exams'))
    vi.stubEnv('DSH_DESKTOP_WORKSPACE_ROOT', tempDir)
    expect(resolveStudyExamsRoot({ homeDir: '/unused' })).toBe(path.join(tempDir, 'exams')) // process.env default branch
    vi.stubEnv('DSH_DESKTOP_WORKSPACE_ROOT', '')

    const fakeHome = path.join(tempDir, 'home')
    const defaultPath = path.join(fakeHome, 'Documents', 'hdemirbassstudyclub-workspace', 'exams')
    for (const env of [
      {},
      { DSH_DESKTOP_WORKSPACE_ROOT: '   ' },
      { DSH_DESKTOP_WORKSPACE_ROOT: 'relative/escape' },
      { DSH_DESKTOP_WORKSPACE_ROOT: `${tempDir}\0bad` },
    ]) {
      expect(resolveStudyExamsRoot({ env, homeDir: fakeHome })).toBe(defaultPath)
    }
    vi.stubEnv('DSH_DESKTOP_WORKSPACE_ROOT', '/absolute/env/workspace')
    expect(resolveStudyExamsRoot({ homeDir: fakeHome })).toBe(path.join('/absolute/env/workspace', 'exams'))
    expect(resolveStudyExamsRoot({ workspaceRoot: tempDir })).toBe(path.join(tempDir, 'exams')) // options.workspaceRoot wins over env
  })

  it('accepts only flat non-hidden .pdf/.json names and sanitizes messy upload names', () => {
    expect(assertSafeExamFileName('TYT Deneme 1.pdf', 'pdf')).toBe('TYT Deneme 1.pdf')
    expect(assertSafeExamFileName('TYT Deneme.PDF', 'pdf')).toBe('TYT Deneme.PDF')
    expect(assertSafeExamFileName('pack.json', 'json')).toBe('pack.json')
    expect(assertSafeExamFileName('pack.PDF')).toBe('pack.PDF') // default kind 'any'
    expect(assertSafeExamFileName('pack.json', 'any')).toBe('pack.json')

    const invalidNames: readonly unknown[] = [
      42, undefined, 'a.p', 'x'.repeat(161), ` ${'x'.repeat(30)}.pdf`, 'tail.pdf ',
      '.hidden.pdf', '..pdf', 'a/b.pdf', 'a\\b.pdf', 'has:colon.pdf', 'q?.pdf', 'a\0b.pdf', 'x\ny.pdf',
      'con.pdf', 'CON.PDF', 'prn.pdf', 'aux.pdf', 'nul.pdf', 'com1.pdf', 'lpt9.pdf',
    ]
    for (const bad of invalidNames) {
      expect(() => assertSafeExamFileName(bad, 'any'), String(bad)).toThrowError(ExamLibraryError)
    }
    try {
      assertSafeExamFileName('con.pdf', 'any')
    } catch (error) {
      expect((error as ExamLibraryError).code).toBe('invalid-name')
    }
    expect(() => assertSafeExamFileName('notes.json', 'pdf')).toThrowError(expect.objectContaining({ code: 'invalid-extension' }))
    expect(() => assertSafeExamFileName('notes.pdf', 'json')).toThrowError(expect.objectContaining({ code: 'invalid-extension' }))
    expect(() => assertSafeExamFileName('notes.txt', 'any')).toThrowError(expect.objectContaining({ code: 'invalid-extension' }))

    expect(sanitizeUploadPdfName('../Desktop/My Exam.PDF')).toBe('My Exam.pdf')
    expect(sanitizeUploadPdfName('C:\\Users\\me\\Deneme 2026.pdf')).toBe('Deneme 2026.pdf')
    expect(sanitizeUploadPdfName('con')).toBe('exam-con.pdf')
    expect(sanitizeUploadPdfName('.secret')).toBe('exam-.secret.pdf')
    expect(sanitizeUploadPdfName('???')).toBe('---.pdf')
    expect(sanitizeUploadPdfName('.pdf')).toBe('exam-pdf.pdf')
    expect(sanitizeUploadPdfName(undefined)).toBe('exam-pdf.pdf')
    expect(sanitizeUploadPdfName('/etc/passwd.pdf')).toBe('passwd.pdf')
    expect(sanitizeUploadPdfName('name...  .pdf')).toBe('name.pdf')
    expect(sanitizeUploadPdfName('a'.repeat(140) + '.pdf').length).toBeLessThanOrEqual(124)
    // Non-Latin letters preserved by \p{L} rules.
    expect(sanitizeUploadPdfName('Türkçe Deneme 1.pdf')).toBe('Türkçe Deneme 1.pdf')

    expect(isPdfBytes(PDF_BYTES)).toBe(true)
    expect(isPdfBytes(new Uint8Array(4))).toBe(false)
    const deepOffset = new Uint8Array(1100)
    deepOffset.set([0x25, 0x50, 0x44, 0x46, 0x2d], 1024)
    expect(isPdfBytes(deepOffset)).toBe(true)
    const tooDeep = new Uint8Array(1100)
    tooDeep.set([0x25, 0x50, 0x44, 0x46, 0x2d], 1030)
    expect(isPdfBytes(tooDeep)).toBe(false)
    const wrongPrefix = new Uint8Array(20)
    wrongPrefix.set([0x25, 0x50, 0x44, 0x46, 0x2e], 2) // '%PDF.' (dot instead of hyphen)
    expect(isPdfBytes(wrongPrefix)).toBe(false)

    expect(examTitleFromFileName('TYT Deneme.pdf')).toBe('TYT Deneme')
    expect(examTitleFromFileName('pack.JSON')).toBe('pack')
    expect(examTitleFromFileName('.pdf')).toBe('.pdf')
  })
})

describe('ExamLibraryStore filesystem sandbox', () => {
  it('lists only flat real .pdf files and schema-valid .json packs, sorted by name', async () => {
    const store = new ExamLibraryStore(examsDir)
    expect(store.rootDir).toBe(path.resolve(examsDir))
    expect(await store.list()).toEqual([]) // creates directory on demand

    await writeFile(path.join(examsDir, 'zeta.pdf'), PDF_BYTES)
    await writeFile(path.join(examsDir, 'alpha.pdf'), PDF_BYTES)
    await writeFile(path.join(examsDir, '.hidden.pdf'), PDF_BYTES)
    await writeFile(path.join(examsDir, 'bad?.pdf'), PDF_BYTES)
    await writeFile(path.join(examsDir, 'notes.txt'), 'ignore me')
    await mkdir(path.join(examsDir, 'subfolder.pdf'))
    await symlink(path.join(examsDir, 'zeta.pdf'), path.join(examsDir, 'symlink.pdf'))

    await writeFile(path.join(examsDir, 'good.json'), JSON.stringify(makePack('good-json-pack')))
    await writeFile(path.join(examsDir, 'syntax.json'), '{not valid json')
    await writeFile(path.join(examsDir, 'schema.json'), JSON.stringify({ id: 123 }))
    await writeFile(path.join(examsDir, 'empty.json'), new Uint8Array(0))
    const bigJson = path.join(examsDir, 'big.json')
    await writeFile(bigJson, '{}')
    await truncate(bigJson, MAX_JSON_FILE_BYTES + 16)

    const listed = await store.list()
    expect(listed.map(item => item.name)).toEqual(['alpha.pdf', 'good.json', 'zeta.pdf'])
    const pdfs = listed.filter(item => item.kind === 'pdf')
    expect(pdfs.map(item => item.name)).toEqual(['alpha.pdf', 'zeta.pdf'])
    expect(pdfs[0]?.size).toBe(PDF_BYTES.byteLength)
    expect(typeof pdfs[0]?.modifiedAt).toBe('number')
    const jsons = listed.filter(item => item.kind === 'json')
    expect(jsons).toHaveLength(1)
    expect(jsons[0]?.pack?.id).toBe('good-json-pack')
  })

  it('saves uploads collision-free with wx and PDF magic checks; savePdf overwrites only regular non-link files', async () => {
    const store = new ExamLibraryStore(examsDir)
    const first = await store.saveNewPdf('..\\TYT Mock.pdf', PDF_BYTES)
    expect(first).toMatchObject({ name: 'TYT Mock.pdf', size: PDF_BYTES.byteLength })
    expect(new Uint8Array(await readFile(path.join(examsDir, 'TYT Mock.pdf')))).toEqual(PDF_BYTES)

    expect((await store.saveNewPdf('TYT Mock.pdf', PDF_BYTES)).name).toBe('TYT Mock-2.pdf')
    expect((await store.saveNewPdf('TYT Mock.pdf', PDF_BYTES)).name).toBe('TYT Mock-3.pdf')

    await expect(store.saveNewPdf('fake.pdf', new TextEncoder().encode('plain text not a pdf'))).rejects.toMatchObject({ code: 'invalid-pdf' })
    await expect(store.saveNewPdf('empty.pdf', new Uint8Array(0))).rejects.toMatchObject({ code: 'invalid-pdf' })
    const tooBig = new Uint8Array(MAX_PDF_BYTES + 1)
    tooBig.set([0x25, 0x50, 0x44, 0x46, 0x2d], 0)
    await expect(store.saveNewPdf('huge.pdf', tooBig)).rejects.toMatchObject({ code: 'too-large' })

    // savePdf writes to an exact safe name and atomically overwrites a regular file.
    await store.savePdf('exact.pdf', PDF_BYTES)
    const replacement = new TextEncoder().encode('%PDF-1.4\n%replaced body\n%%EOF\n')
    await store.savePdf('exact.pdf', replacement)
    expect(new Uint8Array(await readFile(path.join(examsDir, 'exact.pdf')))).toEqual(replacement)
    expect((await readdir(examsDir)).some(name => name.startsWith('.exam-write-'))).toBe(false)

    // Refuse saving over a symlink (does not touch the link target) or non-regular dir.
    const outsideTarget = path.join(tempDir, 'outside-target.pdf')
    await writeFile(outsideTarget, PDF_BYTES)
    await symlink(outsideTarget, path.join(examsDir, 'linked.pdf'))
    await expect(store.savePdf('linked.pdf', replacement)).rejects.toMatchObject({ code: 'outside-sandbox' })
    expect(new Uint8Array(await readFile(outsideTarget))).toEqual(PDF_BYTES)

    await mkdir(path.join(examsDir, 'adir.pdf'))
    await expect(store.savePdf('adir.pdf', replacement)).rejects.toMatchObject({ code: 'outside-sandbox' })
    await expect(store.savePdf('../escape.pdf', replacement)).rejects.toMatchObject({ code: 'invalid-name' })
    await expect(store.savePdf('bad.pdf', new Uint8Array(3))).rejects.toMatchObject({ code: 'invalid-pdf' })

    // Exhaust 1000 collision candidates -> typed 'too-large' collision failure (in tmpfs tmp dir).
    const collideStore = new ExamLibraryStore(path.join(tempDir, 'collisions'))
    const names = Array.from({ length: 1000 }, (_, i) => i === 0 ? 'c.pdf' : `c-${String(i + 1)}.pdf`)
    await mkdir(collideStore.rootDir, { recursive: true })
    await Promise.all(names.map(n => writeFile(path.join(collideStore.rootDir, n), PDF_BYTES)))
    await expect(collideStore.saveNewPdf('c.pdf', PDF_BYTES)).rejects.toMatchObject({ code: 'too-large' })
    expect(names).toHaveLength(1000)
  })

  it('reads PDF bytes and JSON packs after containment, size, and header validation', async () => {
    const store = new ExamLibraryStore(examsDir)
    await store.saveNewPdf('real.pdf', PDF_BYTES)
    expect(await store.readPdf('real.pdf')).toEqual(PDF_BYTES)
    expect(Buffer.from(await store.readPdf('real.pdf'))).toEqual(Buffer.from(PDF_BYTES))

    const outsidePdf = path.join(tempDir, 'outside.pdf')
    await writeFile(outsidePdf, PDF_BYTES)
    await symlink(outsidePdf, path.join(examsDir, 'link.pdf'))
    await expect(store.readPdf('link.pdf')).rejects.toMatchObject({ code: 'outside-sandbox' })
    await expect(store.readPdf('missing.pdf')).rejects.toMatchObject({ code: 'not-found' })
    await expect(store.readPdf('../outside.pdf')).rejects.toMatchObject({ code: 'invalid-name' })
    await expect(store.readPdf('pack.json')).rejects.toMatchObject({ code: 'invalid-extension' })

    await writeFile(path.join(examsDir, 'empty.pdf'), new Uint8Array(0))
    await expect(store.readPdf('empty.pdf')).rejects.toMatchObject({ code: 'invalid-pdf' })

    await writeFile(path.join(examsDir, 'sparse.pdf'), Buffer.from('%PDF-1.7\n'))
    await truncate(path.join(examsDir, 'sparse.pdf'), MAX_PDF_BYTES + 32)
    await expect(store.readPdf('sparse.pdf')).rejects.toMatchObject({ code: 'too-large' })

    const pack = makePack('read-json')
    await writeFile(path.join(examsDir, 'pack.json'), JSON.stringify(pack))
    expect(await store.readPack('pack.json')).toEqual(pack)
    await writeFile(path.join(examsDir, 'bad-json.json'), '{invalid')
    await expect(store.readPack('bad-json.json')).rejects.toMatchObject({ code: 'invalid-json' })
    await writeFile(path.join(examsDir, 'bad-schema.json'), JSON.stringify({ id: 'x' }))
    await expect(store.readPack('bad-schema.json')).rejects.toMatchObject({ code: 'invalid-json' })
    await writeFile(path.join(examsDir, 'empty.json'), '')
    await expect(store.readPack('empty.json')).rejects.toMatchObject({ code: 'too-large' })
    const hugeJson = path.join(examsDir, 'huge.json')
    await writeFile(hugeJson, '[]')
    await truncate(hugeJson, MAX_JSON_FILE_BYTES + 1)
    await expect(store.readPack('huge.json')).rejects.toMatchObject({ code: 'too-large' })
    await expect(store.readPack('nope.json')).rejects.toMatchObject({ code: 'not-found' })
    await symlink(outsidePdf, path.join(examsDir, 'link.json'))
    await expect(store.readPack('link.json')).rejects.toMatchObject({ code: 'outside-sandbox' })
  })

  it('deletes confirmed regular files inside the sandbox only and maps filesystem failures cleanly', async () => {
    const store = new ExamLibraryStore(examsDir)
    await store.saveNewPdf('remove.pdf', PDF_BYTES)
    await writeFile(path.join(examsDir, 'remove.json'), JSON.stringify(makePack('rm-json')))
    await store.deleteFile('remove.pdf')
    await store.deleteFile('remove.json')
    await expect(store.deleteFile('remove.pdf')).resolves.toBeUndefined() // idempotent missing file
    expect(await store.list()).toEqual([])

    const keepOutside = path.join(tempDir, 'keep-outside.pdf')
    await writeFile(keepOutside, PDF_BYTES)
    await symlink(keepOutside, path.join(examsDir, 'evil.pdf'))
    await expect(store.deleteFile('evil.pdf')).rejects.toMatchObject({ code: 'outside-sandbox' })
    expect((await lstat(keepOutside)).isFile()).toBe(true)

    await mkdir(path.join(examsDir, 'folder.pdf'))
    await expect(store.deleteFile('folder.pdf')).rejects.toMatchObject({ code: 'outside-sandbox' })
    await expect(store.deleteFile('../keep-outside.pdf')).rejects.toMatchObject({ code: 'invalid-name' })

    // Root path is a regular file on disk -> mkdir fails with EEXIST -> 'unavailable' via mapFsError.
    const fileRoot = path.join(tempDir, 'regular-file')
    await writeFile(fileRoot, 'not a directory')
    const brokenStore = new ExamLibraryStore(fileRoot)
    await expect(brokenStore.list()).rejects.toMatchObject({ code: 'unavailable' })
    await expect(brokenStore.saveNewPdf('x.pdf', PDF_BYTES)).rejects.toMatchObject({ code: 'unavailable' })
    await expect(brokenStore.readPdf('x.pdf')).rejects.toMatchObject({ code: 'unavailable' })
    await expect(brokenStore.deleteFile('x.pdf')).rejects.toMatchObject({ code: 'unavailable' })

    const e = new ExamLibraryError('not-found', 'missing', new Error('cause'))
    expect(e.name).toBe('ExamLibraryError')
    expect(e.code).toBe('not-found')
    expect(e.cause).toBeInstanceOf(Error)
    expect(new ExamLibraryError('outside-sandbox', 'plain').cause).toBeUndefined()
  })
})

describe('Logic rules and Zod schemas', () => {
  it('handles empty/legacy state, upserts/removes PDF records preserving history and caps, and progression helpers', () => {
    const empty = emptyPracticeState()
    expect(empty).toEqual({
      xp: 0, dailyXp: 0, dailyStreak: 0, hearts: STARTING_HEARTS, lastActiveDate: '', flashcards: [], exams: [], pdfExams: [],
    })
    expect(STARTING_HEARTS).toBe(5)
    expect(ANSWER_XP).toBe(10)
    expect(REVIEW_XP).toBe(3)

    const legacy: Record<string, unknown> = { ...empty }
    delete legacy['pdfExams']
    expect(practiceStateSchema.parse(legacy)).toEqual(legacy)

    // In-progress record (no history) then completed then metadata-only update keeps prior history.
    const initial = upsertPdfExamRecord(empty, makeRecord({ history: [{ completedAt: 10, correct: 5, wrong: 1, blank: 0, net: 4.75 }] }))
    const updated = upsertPdfExamRecord(initial, makeRecord({ title: 'New Title', updatedAt: 200, status: 'completed' }))
    expect(updated.pdfExams?.[0]?.title).toBe('New Title')
    expect(updated.pdfExams?.[0]?.history).toEqual([{ completedAt: 10, correct: 5, wrong: 1, blank: 0, net: 4.75 }])
    expect(updated.pdfExams).toHaveLength(1)

    const replacedHistory = upsertPdfExamRecord(updated, makeRecord({ history: [] }))
    expect(replacedHistory.pdfExams?.[0]?.history).toEqual([])
    const fromEmptyRecord = upsertPdfExamRecord({ ...empty, pdfExams: undefined }, makeRecord({ history: [ { completedAt: 5, correct: 1, wrong: 0, blank: 0, net: 1 } ] }))
    expect(fromEmptyRecord.pdfExams?.[0]?.history).toHaveLength(1)

    const many = Array.from({ length: 5 }, (_, i) => makeRecord({ key: `host:${String(i)}.pdf`, fileName: `${String(i)}.pdf` }))
    let capped: PracticeState = { ...empty, pdfExams: many }
    capped = upsertPdfExamRecord(capped, makeRecord({ key: 'host:new.pdf', fileName: 'new.pdf' }), 3)
    expect(capped.pdfExams).toHaveLength(3)
    expect(capped.pdfExams?.[0]?.key).toBe('host:new.pdf')
    capped = upsertPdfExamRecord(capped, makeRecord({ key: 'host:another.pdf', fileName: 'another.pdf' }), 0)
    expect(capped.pdfExams).toHaveLength(1) // Math.max(1, limit)

    expect(removePdfExamRecord(capped, 'host:new.pdf').pdfExams).toHaveLength(1)
    expect(removePdfExamRecord({ ...empty, pdfExams: undefined }, 'host:none.pdf').pdfExams).toEqual([])

    // Day handling (UTC day boundaries, streak continuity, hearts reset).
    const t0 = Date.UTC(2026, 0, 1, 10, 0, 0)
    expect(utcDay(t0)).toBe('2026-01-01')
    const day1 = recordPracticeAnswer({ ...empty, lastActiveDate: '' }, true, t0)
    expect(day1).toMatchObject({ lastActiveDate: '2026-01-01', dailyStreak: 1, hearts: 5, xp: 10, dailyXp: 10 })
    expect(touchDay(day1, t0 + 1000)).toBe(day1) // same UTC day -> identity
    expect(resetForToday(day1, t0 + 1000)).toBe(day1) // resetForToday same day -> identity
    const nextDayReset = resetForToday(day1, t0 + 24 * 3600 * 1000)
    expect(nextDayReset).toMatchObject({ hearts: 5, dailyXp: 0 })
    const day2 = touchDay(day1, t0 + 24 * 3600 * 1000)
    expect(day2.dailyStreak).toBe(2)
    const day5 = touchDay(day1, t0 + 4 * 24 * 3600 * 1000)
    expect(day5.dailyStreak).toBe(1) // gap resets streak to 1
    const wrongDay = recordPracticeAnswer({ ...day1, hearts: 1 }, false, t0 + 1000)
    expect(wrongDay.hearts).toBe(0) // Math.max(0, hearts - 1)
    expect(wrongDay.hearts).toBeGreaterThanOrEqual(0)
    const maxXp = recordPracticeAnswer({ ...day1, xp: Number.MAX_SAFE_INTEGER, dailyXp: Number.MAX_SAFE_INTEGER }, true, t0 + 1000)
    expect(maxXp.xp).toBe(Number.MAX_SAFE_INTEGER)
    expect(maxXp.dailyXp).toBe(Number.MAX_SAFE_INTEGER)

    // Spaced-repetition review schedule branches.
    const again = reviewFlashcard(makeFlashcard({ intervalDays: 4, repetitions: 3, lapses: 1 }), 'again', t0)
    expect(again).toMatchObject({ intervalDays: 0, repetitions: 0, lapses: 2, dueAt: t0 })
    const hard1 = reviewFlashcard(makeFlashcard({ intervalDays: 0 }), 'hard', t0)
    expect(hard1.intervalDays).toBe(1) // Math.max(1, card.intervalDays) = 1
    const hardBig = reviewFlashcard(makeFlashcard({ intervalDays: 10, repetitions: 2 }), 'hard', t0)
    expect(hardBig).toMatchObject({ intervalDays: 12, repetitions: 3, dueAt: t0 + 12 * 86400 * 1000 })
    const good0 = reviewFlashcard(makeFlashcard({ repetitions: 0 }), 'good', t0)
    expect(good0.intervalDays).toBe(1)
    const good1 = reviewFlashcard(makeFlashcard({ repetitions: 1 }), 'good', t0)
    expect(good1.intervalDays).toBe(3)
    const good2 = reviewFlashcard(makeFlashcard({ repetitions: 2, intervalDays: 3 }), 'good', t0)
    expect(good2).toMatchObject({ intervalDays: 6, repetitions: 3, lapses: 0 })
    const goodCap = reviewFlashcard(makeFlashcard({ repetitions: 20, intervalDays: 300 }), 'good', t0)
    expect(goodCap.intervalDays).toBe(365)
  })

  it('validates pdf config/progress/result/history/record schemas and flashcard schemas strictly', () => {
    expect(examEngineDomain.name).toBe('exam_engine')
    expect(examPackSchema.safeParse(makePack()).success).toBe(true)
    expect(examPackSchema.safeParse({ ...makePack(), extra: 1 }).success).toBe(false)

    expect(reviewGradeSchema.parse('good')).toBe('good')
    expect(reviewGradeSchema.safeParse('bad').success).toBe(false)
    expect(flashcardSchema.safeParse(makeFlashcard()).success).toBe(true)
    expect(flashcardSchema.safeParse(makeFlashcard({ intervalDays: 400 })).success).toBe(false)

    for (const choiceCount of [4, 5]) {
      expect(pdfExamConfigSchema.safeParse(makeConfig({ choiceCount })).success).toBe(true)
    }
    for (const choiceCount of [0, 3, 6, 7, 8]) {
      expect(pdfExamConfigSchema.safeParse(makeConfig({ choiceCount })).success).toBe(false)
    }
    expect(pdfExamConfigSchema.safeParse(makeConfig({ questionCount: 201 })).success).toBe(false)
    expect(pdfExamConfigSchema.safeParse(makeConfig({ questionCount: 0 })).success).toBe(false)
    expect(pdfExamConfigSchema.safeParse(makeConfig({ durationSeconds: 5 })).success).toBe(false)

    const progress = makeProgress()
    expect(pdfExamProgressSchema.safeParse(progress).success).toBe(true)
    expect(pdfExamProgressSchema.safeParse({ ...progress, extra: true }).success).toBe(false)
    expect(pdfExamProgressSchema.safeParse({ ...progress, flags: [0] }).success).toBe(false)

    const result = {
      correct: 10, wrong: 2, blank: 3, net: 9.5, wrongItems: [2, 5], blankItems: [1, 4, 9],
      answers: { '1': 'B' }, answerKey: { '1': 'A' }, resolvedItems: [2], category: 'YKS/TYT' as const, completedAt: 1234,
    }
    expect(pdfExamResultSchema.safeParse(result).success).toBe(true)
    expect(pdfExamResultSchema.safeParse({ ...result, net: -500 }).success).toBe(false)
    const { resolvedItems: _ignored, ...noResolved } = result
    expect(noResolved.correct).toBe(10)
    expect(pdfExamResultSchema.safeParse(noResolved).success).toBe(true)

    const point = { completedAt: 100, correct: 8, wrong: 1, blank: 1, net: 7.75 }
    expect(pdfExamHistoryPointSchema.safeParse(point).success).toBe(true)
    expect(pdfExamHistoryPointSchema.safeParse({ ...point, correct: 300 }).success).toBe(false)

    const rec = makeRecord({ config: makeConfig(), progress: progress as NonNullable<PdfExamRecord['progress']>, history: [point] })
    expect(pdfExamRecordSchema.safeParse(rec).success).toBe(true)
    expect(pdfExamRecordSchema.safeParse({ ...rec, extra: 1 }).success).toBe(false)
    expect(pdfExamRecordSchema.safeParse({ ...rec, origin: 'dropbox' }).success).toBe(false)
    expect(pdfExamRecordSchema.safeParse({ ...rec, status: 'paused' }).success).toBe(false)
    expect(pdfExamRecordSchema.safeParse({ ...rec, size: -5 }).success).toBe(false)
    expect(pdfExamRecordSchema.safeParse({ ...rec, history: Array.from({ length: 51 }, () => point) }).success).toBe(false)
    expect(pdfExamRecordSchema.safeParse({ ...rec, lastResult: result }).success).toBe(true)

    const state: PracticeState = { ...emptyPracticeState(), pdfExams: [rec], exams: [makePack()], flashcards: [makeFlashcard()] }
    expect(practiceStateSchema.safeParse(state).success).toBe(true)
    expect(practiceStateSchema.safeParse({ ...state, hearts: 6 }).success).toBe(false)
    expect(practiceStateSchema.safeParse({ ...state, pdfExams: Array.from({ length: 501 }, (_, i) => ({ ...rec, key: `k${i}` })) }).success).toBe(false)
    const category: ExamCategory = 'IELTS'
    expect(category).toBe('IELTS')
  })

  it('exports the ExamEngine default from package index and keeps the optional client face dependency-free', () => {
    expect(packageDefault).toBe(ExamEngine)
    expect(clientFaceInject).toEqual([])
    expect(() => clientFaceApply({} as Context)).not.toThrow()
  })
})
