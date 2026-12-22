import type {
  ExamCategory, ExamPack, Flashcard, LibraryExamSummary, PdfExamConfig, PdfExamProgress, PdfExamRecord,
  PdfExamResult, PracticeState,
} from '@deepseek-ai/dsh-exam-engine/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ANKI_TSV_HEADERS, base64ToBytes, bytesToBase64, categoryLabelKey, CHOICE_COUNT_OPTIONS, DAILY_FLASHCARD_GOAL,
  discoveredFlashcardTags, dueFlashcards, examOriginForRow, filterFlashcards, filterLibraryRows,
  flashcardDuplicateKey, flashcardDueStatus, flashcardsToAnkiTsv, formatNet, formatTimer, indexedDbPdfKey,
  LIBRARY_FILTERS, looksLikePdfBytes, mergeLibraryRows, mergePdfExamRecords, netPolylinePoints, netTrendScores,
  normalizeChoiceCount, parseAnkiTsv, practiceStateWithRecords, readBrowserFileBytes, resolvedPdfMistakes,
  rowBadgeLabelKey, rowPrimaryAction, rowStatusDetail, uniqueUploadName, unresolvedPdfMistakes, weakCategories,
  type IndexedDbPdfMeta,
} from '../src/client/pdf-model.ts'
import { en as examEn, tr as examTr, zh as examZh } from '../src/client/locales.ts'

const config = (overrides: Partial<PdfExamConfig> = {}): PdfExamConfig => ({
  questionCount: 4, choiceCount: 5, timerMode: 'countdown', durationSeconds: 600, yksPenalty: true, ...overrides,
})

const progress = (overrides: Partial<PdfExamProgress> = {}): PdfExamProgress => ({
  answers: { '1': 'A', '2': 'E' }, flags: [1], page: 2, elapsedSeconds: 40, paused: false,
  startedAt: 100, updatedAt: 120, ...overrides,
})

const result = (overrides: Partial<PdfExamResult> = {}): PdfExamResult => ({
  correct: 2, wrong: 1, blank: 1, net: 1.75, wrongItems: [2], blankItems: [3],
  answers: { '1': 'A', '2': 'C', '3': 'B' }, answerKey: { '1': 'A', '2': 'B', '4': 'D' },
  resolvedItems: [2], category: 'YKS/TYT', completedAt: 1000, ...overrides,
})

const pdfSummary = (overrides: Partial<LibraryExamSummary> = {}): LibraryExamSummary => ({
  key: 'host:a.pdf', fileName: 'a.pdf', title: 'Alpha Exam', category: 'YKS/TYT',
  badge: 'local', storage: 'host', kind: 'pdf', size: 500, status: 'not-started',
  questionCount: 10, answeredCount: 0, updatedAt: 10, ...overrides,
})

const record = (overrides: Partial<PdfExamRecord> = {}): PdfExamRecord => ({
  key: 'host:a.pdf', fileName: 'a.pdf', title: 'Record A', category: 'YKS/TYT',
  origin: 'local', size: 500, status: 'in-progress', updatedAt: 200, ...overrides,
})

const meta = (overrides: Partial<IndexedDbPdfMeta> = {}): IndexedDbPdfMeta => ({
  fileName: 'local.pdf', title: 'Local PDF', category: 'Other', size: 1234, updatedAt: 500, ...overrides,
})

const pack = (overrides: Partial<ExamPack> = {}): ExamPack => ({
  id: 'pack-a', title: 'Pack A', language: 'tr', mode: 'exam', durationSeconds: 60, questionTimeSeconds: 15,
  questions: [{ id: 'q1', section: 'S', prompt: 'P', options: ['x', 'y'], answerIndex: 0 }], ...overrides,
})

const card = (overrides: Partial<Flashcard> = {}): Flashcard => ({
  id: 'c1', front: 'f', back: 'b', tags: [], createdAt: 1, dueAt: 10, intervalDays: 1, repetitions: 0, lapses: 0,
  ...overrides,
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('examOriginForRow and constants', () => {
  it('maps storage and badge to origin', () => {
    expect(examOriginForRow({ storage: 'indexeddb', badge: 'uploaded' })).toBe('indexeddb')
    expect(examOriginForRow({ storage: 'host', badge: 'uploaded' })).toBe('uploaded')
    expect(examOriginForRow({ storage: 'host', badge: 'local' })).toBe('local')
    expect(examOriginForRow({ storage: 'host', badge: 'json' })).toBe('local')
    expect(indexedDbPdfKey('x.pdf')).toBe('idb:x.pdf')
    expect(LIBRARY_FILTERS).toEqual(['all', 'not-started', 'in-progress', 'completed'])
    expect(CHOICE_COUNT_OPTIONS).toEqual([4, 5])
    expect(normalizeChoiceCount(4)).toBe(4)
    expect(DAILY_FLASHCARD_GOAL).toBe(30)
  })
})

describe('mergePdfExamRecords', () => {
  it('merges by key preferring newer or equal cached timestamps and appending unseen keys', () => {
    const host = [record({ key: 'a', updatedAt: 100, title: 'host-a' }), record({ key: 'b', updatedAt: 100, title: 'host-b' })]
    const cached = [
      record({ key: 'a', updatedAt: 90, title: 'older-a' }),
      record({ key: 'b', updatedAt: 100, title: 'equal-b' }),
      record({ key: 'c', updatedAt: 50, title: 'new-c' }),
    ]
    const merged = mergePdfExamRecords(host, cached)
    expect(merged).toHaveLength(3)
    expect(merged.find(r => r.key === 'a')?.title).toBe('host-a')
    expect(merged.find(r => r.key === 'b')?.title).toBe('equal-b')
    expect(merged.find(r => r.key === 'c')?.title).toBe('new-c')
  })
})

describe('mergeLibraryRows', () => {
  it('deduplicates JSON packs, PDF filenames, and IndexedDB metas, and applies matching records', () => {
    const hostJson = pdfSummary({
      key: 'pack:pack-tyt', kind: 'json', fileName: 'pack-tyt', title: 'Host JSON', badge: 'json', questionCount: 1,
    })
    const hostJsonWithPack = {
      ...pdfSummary({ key: 'pack:embedded', kind: 'json', fileName: 'embedded.pdf.json', badge: 'json' }),
      pack: pack({ id: 'host-pack-id' }),
    }
    const hostJsonNoPackDup = pdfSummary({ key: 'pack:host-pack-id', kind: 'json', fileName: 'host-pack-id', badge: 'json' })
    const dupFileNamePdf = pdfSummary({ key: 'host:other.pdf', fileName: 'a.pdf' })
    const hostPdf = pdfSummary({ key: 'host:a.pdf', fileName: 'a.pdf', title: 'Host Title', config: config({ questionCount: 9 }) })

    const appliedRecord = record({
      key: 'host:a.pdf', title: 'Rec Title', category: 'IELTS', status: 'in-progress',
      config: config({ questionCount: 4, choiceCount: 4 }), progress: progress({ answers: { '1': 'A', '2': 'E' } }),
      lastResult: result({ net: 3.5 }), updatedAt: 999,
    })

    const idbDupMeta = meta({ fileName: 'a.pdf', title: 'Should skip' })
    const idbNewMeta = meta({ fileName: 'idb-only.pdf', title: 'IDB Only' })
    const idbOtherMeta = meta({ fileName: 'idb-rec.pdf', title: 'IDB Rec Default' })

    const idbRecConfig = config({ questionCount: 2, choiceCount: 4 })
    const idbRecordWithAll = record({
      key: indexedDbPdfKey('idb-rec.pdf'), fileName: 'idb-rec.pdf', title: 'IDB Rec', category: 'YKS/AYT',
      origin: 'indexeddb', status: 'completed', config: idbRecConfig,
      progress: progress({ answers: { '1': 'A' } }), lastResult: result(), updatedAt: 777,
    })
    const idbRecordBare = record({
      key: 'custom-idb-key', fileName: 'idb-bare.pdf', title: 'IDB Bare', category: 'IELTS',
      origin: 'indexeddb', status: 'completed', updatedAt: 888,
    })
    // Key 'custom-idb-key' differs from indexedDbPdfKey('idb-bare.pdf'), so records map won't match it;
    // give an explicit record keyed by idb:<fileName> without config/progress/lastResult to test fallbacks.
    const idbBareByIdbKey = record({
      key: indexedDbPdfKey('idb-bare.pdf'), fileName: 'idb-bare.pdf', title: 'IDB Bare', category: 'IELTS',
      origin: 'indexeddb', status: 'completed', updatedAt: 888,
    })

    const rows = mergeLibraryRows({
      hostSummaries: [hostJson, hostJsonWithPack, hostJsonNoPackDup, hostPdf, dupFileNamePdf, pdfSummary({ key: 'host:b.pdf', fileName: 'b.pdf' })],
      indexedDbPdfs: [idbDupMeta, idbNewMeta, idbOtherMeta, meta({ fileName: 'idb-bare.pdf' })],
      records: [appliedRecord, idbRecordWithAll, idbRecordBare, idbBareByIdbKey],
      customPacks: [pack({ id: 'tyt-pack', title: 'Duplicate Sample' }), pack({ id: 'custom-1', language: 'en' })],
    })

    const keys = rows.map(r => r.key)
    expect(rows.filter(r => r.kind === 'json').map(r => r.pack?.id ?? r.fileName)).toEqual([
      'pack-tyt', 'host-pack-id', 'tyt-pack', 'custom-1',
    ])
    // Built-in sample packs no longer exist: JSON rows come only from host JSON and customPacks.
    expect(keys).not.toContain('ielts-pack')
    expect(rows.filter(r => r.fileName === 'a.pdf')).toHaveLength(1)
    expect(keys).not.toContain('host:other.pdf')
    expect(rows.some(r => r.fileName === 'b.pdf')).toBe(true)

    const applied = rows.find(r => r.key === 'host:a.pdf')
    expect(applied).toMatchObject({
      title: 'Rec Title', category: 'IELTS', status: 'in-progress', questionCount: 4, updatedAt: 999,
    })
    expect(applied?.answeredCount).toBe(1)
    expect(applied?.lastResult?.net).toBe(3.5)
    expect(applied?.config?.choiceCount).toBe(4)

    expect(rows.find(r => r.key === 'host:b.pdf')?.title).toBe('Alpha Exam')

    // Host PDF matched with a record lacking config/lastResult -> falls back to summary config and lastResult.
    const hostPdf2 = pdfSummary({
      key: 'host:c.pdf', fileName: 'c.pdf', config: config({ choiceCount: 4 }), lastResult: result({ net: 5 }),
      status: 'not-started', title: 'C',
    })
    const recForC = record({ key: 'host:c.pdf', title: 'Rec C', status: 'completed', config: undefined, updatedAt: 12 })
    const recForCNoProgress = record({ key: 'host:c.pdf', title: 'Rec C No Prog', updatedAt: 13 })
    const rows2 = mergeLibraryRows({
      hostSummaries: [hostPdf2, pdfSummary({ key: 'host:d.pdf', fileName: 'd.pdf', title: 'D', questionCount: 7 })],
      records: [recForCNoProgress],
    })
    expect(rows2.find(r => r.key === 'host:c.pdf')).toMatchObject({
      title: 'Rec C No Prog', answeredCount: 0, questionCount: 10,
    })
    expect(rows2.find(r => r.key === 'host:d.pdf')?.questionCount).toBe(7)

    const rows3 = mergeLibraryRows({ hostSummaries: [hostPdf2, pdfSummary({ key: 'host:c.pdf', fileName: 'c.pdf' })], records: [recForC] })
    expect(rows3.find(r => r.key === 'host:c.pdf')?.config?.choiceCount).toBe(4)
    expect(rows3.find(r => r.key === 'host:c.pdf')?.lastResult?.net).toBe(5)

    // IndexedDB rows: one matched with full record and one (via host key match in recordsByKey? No: by key indexedDbPdfKey) fallback.
    expect(rows.find(r => r.key === indexedDbPdfKey('idb-rec.pdf'))).toMatchObject({
      title: 'IDB Rec', category: 'YKS/AYT', status: 'completed', questionCount: 2, updatedAt: 777,
    })
    expect(rows.find(r => r.key === indexedDbPdfKey('idb-rec.pdf'))?.lastResult?.net).toBeDefined()

    const idbBareRow = rows.find(r => r.key === indexedDbPdfKey('idb-bare.pdf'))
    expect(idbBareRow).toMatchObject({
      title: 'IDB Bare', category: 'IELTS', status: 'completed', questionCount: 40, answeredCount: 0, updatedAt: 888,
    })
    expect(idbBareRow).not.toHaveProperty('config')
    expect(idbBareRow).not.toHaveProperty('progress')
    expect(idbBareRow).not.toHaveProperty('lastResult')

    const idbFresh = mergeLibraryRows({ hostSummaries: [], indexedDbPdfs: [meta({ fileName: 'fresh.pdf', title: 'Fresh' })] })
    expect(idbFresh[0]).toMatchObject({
      key: 'idb:fresh.pdf', title: 'Fresh', storage: 'indexeddb', badge: 'uploaded', kind: 'pdf',
      status: 'not-started', questionCount: 40, answeredCount: 0, size: 1234,
    })

    const r4 = mergeLibraryRows({
      hostSummaries: [pdfSummary({ key: 'host:p.pdf', fileName: 'p.pdf', config: undefined, questionCount: 6 })],
      records: [record({ key: 'host:p.pdf', config: undefined, progress: progress({ answers: { '1': 'A' } }) })],
    })
    expect(r4[0]).toMatchObject({ questionCount: 6, answeredCount: 1 })
    expect(r4[0]?.config).toBeUndefined()
  })

  it('defaults progress and status fields when IndexedDB record omits or supplies partial pieces', () => {
    // record defined for key idb:x.pdf (matches lookup), with config defined but questionCount omitted? config requires questionCount;
    // supply config present and record.progress undefined / present, and meta defaults.
    const rNoConfig = record({ key: 'idb:x.pdf', fileName: 'x.pdf', title: 'Title from rec', category: 'Other', status: 'not-started' })
    const rowsA = mergeLibraryRows({
      hostSummaries: [],
      indexedDbPdfs: [meta({ fileName: 'x.pdf' })],
      records: [rNoConfig],
    })
    expect(rowsA[0]).toMatchObject({ key: 'idb:x.pdf', questionCount: 40, answeredCount: 0, title: 'Title from rec' })

    const rPartialProgress = record({
      key: 'idb:y.pdf', fileName: 'y.pdf', title: 'Y', category: 'YKS/TYT', status: 'in-progress',
      progress: progress({ answers: { '1': 'B' } }),
    })
    const rowsB = mergeLibraryRows({
      hostSummaries: [],
      indexedDbPdfs: [meta({ fileName: 'y.pdf' })],
      records: [rPartialProgress],
    })
    expect(rowsB[0]).toMatchObject({ answeredCount: 1, progress: rPartialProgress.progress })
    expect(rowsB[0]?.config).toBeUndefined()

    const sProg = pdfSummary({ key: 'host:sp.pdf', fileName: 'sp.pdf', questionCount: 8, config: undefined })
    const rProgOnly = record({ key: 'host:sp.pdf', progress: progress({ answers: { '1': 'C' } }) })
    expect(mergeLibraryRows({ hostSummaries: [sProg], records: [rProgOnly] })[0]).toMatchObject({ questionCount: 8, answeredCount: 1 })
  })
})

describe('filterLibraryRows and row helpers', () => {
  const rows = [
    pdfSummary({ key: '1', title: 'TYT Deneme', fileName: 'tyt.pdf', category: 'YKS/TYT', status: 'completed' }),
    pdfSummary({ key: '2', title: 'Reading Test', fileName: 'reading.pdf', category: 'IELTS', status: 'in-progress' }),
    pdfSummary({ key: '3', title: 'Blank', fileName: 'AYT-set.pdf', category: 'YKS/AYT', status: 'not-started' }),
  ]

  it('filters by status and case-insensitive title/fileName/category queries', () => {
    expect(filterLibraryRows(rows, 'all', '   ')).toHaveLength(3)
    expect(filterLibraryRows(rows, 'completed', '')).toHaveLength(1)
    expect(filterLibraryRows(rows, 'completed', 'reading')).toEqual([])
    expect(filterLibraryRows(rows, 'all', '  tyt deneme ')).toHaveLength(1)
    expect(filterLibraryRows(rows, 'all', 'AYT-SET').map(r => r.key)).toEqual(['3'])
    expect(filterLibraryRows(rows, 'all', 'ielts').map(r => r.key)).toEqual(['2'])
    expect(filterLibraryRows(rows, 'all', 'zzz')).toEqual([])
  })

  it('computes row status details across all statuses and config fallbacks', () => {
    expect(rowStatusDetail(pdfSummary({ kind: 'json', questionCount: 12 }))).toEqual({ kind: 'not-started', total: 12 })
    expect(rowStatusDetail(pdfSummary({ status: 'completed', lastResult: result({ net: 7.5 }), config: config({ questionCount: 15 }) })))
      .toEqual({ kind: 'completed', net: 7.5 })
    expect(rowStatusDetail(pdfSummary({ status: 'completed', lastResult: undefined, questionCount: 6 })))
      .toEqual({ kind: 'not-started', total: 6 })
    expect(rowStatusDetail(pdfSummary({ status: 'in-progress', config: config({ questionCount: 4, choiceCount: 4 }), progress: progress({ answers: { '1': 'A' } }) })))
      .toEqual({ kind: 'in-progress', answered: 1, total: 4 })
    expect(rowStatusDetail(pdfSummary({ status: 'in-progress', questionCount: 9, answeredCount: 3, config: undefined, progress: undefined })))
      .toEqual({ kind: 'in-progress', answered: 3, total: 9 })
    expect(rowStatusDetail(pdfSummary({ status: 'not-started', questionCount: 20 }))).toEqual({ kind: 'not-started', total: 20 })
    expect(rowStatusDetail(pdfSummary({ status: 'in-progress', questionCount: 4, progress: progress({ answers: { '1': 'A', '2': 'E' } }), config: undefined }))).toEqual({ kind: 'in-progress', answered: 2, total: 4 })
    expect(rowStatusDetail(pdfSummary({ status: 'not-started', questionCount: 4, config: config({ questionCount: 22 }) })))
      .toEqual({ kind: 'not-started', total: 22 })
  })

  it('maps primary actions, badge labels, and category labels', () => {
    expect(rowPrimaryAction(pdfSummary({ kind: 'json', status: 'completed' }))).toBe('start')
    expect(rowPrimaryAction(pdfSummary({ status: 'completed' }))).toBe('review')
    expect(rowPrimaryAction(pdfSummary({ status: 'in-progress' }))).toBe('resume')
    expect(rowPrimaryAction(pdfSummary({ status: 'not-started' }))).toBe('start')

    expect(rowBadgeLabelKey(pdfSummary({ badge: 'local' }))).toBe('pdf.sourceLocal')
    expect(rowBadgeLabelKey(pdfSummary({ badge: 'uploaded' }))).toBe('pdf.sourceUploaded')
    expect(rowBadgeLabelKey(pdfSummary({ badge: 'json' }))).toBe('pdf.sourceJson')

    expect(categoryLabelKey('YKS/TYT')).toBe('pdf.catTyt')
    expect(categoryLabelKey('YKS/AYT')).toBe('pdf.catAyt')
    expect(categoryLabelKey('IELTS')).toBe('pdf.catIelts')
    const cats: readonly ExamCategory[] = ['YKS/TYT', 'YKS/AYT', 'IELTS', 'Other']
    expect(cats.map(categoryLabelKey)).toEqual(['pdf.catTyt', 'pdf.catAyt', 'pdf.catIelts', 'pdf.catOther'])
    expect(categoryLabelKey(cats[3] as ExamCategory)).toBe('pdf.catOther')
  })

  it('formats timer strings and net scores', () => {
    expect(formatTimer(-5)).toBe('00:00')
    expect(formatTimer(59.9)).toBe('00:59')
    expect(formatTimer(605)).toBe('10:05')
    expect(formatTimer(3665)).toBe('01:01:05')
    expect(formatNet(24)).toBe('24')
    expect(formatNet(24.5)).toBe('24.5')
    expect(formatNet(-1.25)).toBe('-1.25')
    expect(formatNet(24.256)).toBe('24.26')
  })
})

describe('trends and polyline points', () => {
  it('collects history points or fallback lastResult in chronological order capped at 30', () => {
    const records: PdfExamRecord[] = [
      record({
        key: 'a',
        history: [{ completedAt: 300, correct: 3, wrong: 0, blank: 0, net: 3 }, { completedAt: 100, correct: 1, wrong: 0, blank: 0, net: 1 }],
      }),
      record({ key: 'b', status: 'completed', lastResult: result({ completedAt: 200, net: 2 }), history: [] }),
      record({ key: 'c', status: 'in-progress', lastResult: undefined }),
      record({ key: 'd', status: 'not-started', lastResult: result({ net: 99 }) }),
      record({ key: 'e', history: undefined, status: 'in-progress', lastResult: undefined }),
    ]
    expect(netTrendScores(records)).toEqual([1, 2, 3])
    expect(netTrendScores([])).toEqual([])

    const many: PdfExamRecord[] = Array.from({ length: 35 }, (_, i) => record({
      key: `k${i}`, history: [{ completedAt: i, correct: i, wrong: 0, blank: 0, net: i }],
    }))
    const trend = netTrendScores(many)
    expect(trend).toHaveLength(30)
    expect(trend[0]).toBe(5)
    expect(trend[trend.length - 1]).toBe(34)
  })

  it('builds polyline strings for 0, 1, flat, and varying series with default and custom padding', () => {
    expect(netPolylinePoints([], 100, 40)).toBe('')
    expect(netPolylinePoints([5], 120.5, 40)).toBe('0,20 120.5,20')
    const flat = netPolylinePoints([5, 5, 5], 100, 40, 4).split(' ')
    expect(flat).toHaveLength(3)
    expect(flat[0]).toBe('4,20')
    expect(netPolylinePoints([2, 10], 100, 50, 10)).toBe('10,40 90,10')
  })
})

describe('mistakes, weak categories, flashcards, practice state', () => {
  it('collects unresolved and resolved wrong/blank items newest first with dedup and sorting', () => {
    const r1 = record({
      key: 'k1', fileName: 'one.pdf', title: 'One', updatedAt: 10,
      lastResult: result({
        completedAt: 1000, category: 'YKS/TYT', wrongItems: [2, 5], blankItems: [3, 5],
        resolvedItems: [2], answers: { '1': 'A', '3': 'B' }, answerKey: { '2': 'B', '5': 'E' },
      }),
    })
    const r2 = record({
      key: 'k2', fileName: 'two.pdf', title: 'Two', updatedAt: 20,
      lastResult: result({
        completedAt: 2000, category: 'IELTS', wrongItems: [1], blankItems: [2],
        answers: { '2': 'C' }, answerKey: { '1': 'B', '2': 'A' },
      }),
    })
    // r2's resolvedItems is undefined -> ?? [] fallback in pdfMistakeItemsFor
    const r2NoResolved = record({
      key: r2.key, fileName: r2.fileName, title: r2.title, updatedAt: 20,
      lastResult: {
        correct: 0, wrong: 1, blank: 1, net: -0.25, wrongItems: [1], blankItems: [2],
        answers: { '2': 'C' }, answerKey: { '1': 'B', '2': 'A' }, category: 'IELTS', completedAt: 2000,
      },
    })

    const input = [r1, record({ key: 'no-result', lastResult: undefined }), r2NoResolved]
    const unresolved = unresolvedPdfMistakes(input)
    expect(unresolved.map(u => u.id)).toEqual(['k2#1', 'k2#2', 'k1#3', 'k1#5'])
    expect(unresolved[0]).toMatchObject({ kind: 'wrong', chosen: undefined, correct: 'B', examTitle: 'Two' })
    expect(unresolved[1]).toMatchObject({ kind: 'blank', chosen: 'C', correct: 'A' })
    expect(unresolved[2]).toMatchObject({ kind: 'blank', chosen: 'B', correct: undefined })

    const resolved = resolvedPdfMistakes(input)
    expect(resolved).toHaveLength(1)
    expect(resolved[0]).toMatchObject({ id: 'k1#2', kind: 'wrong', correct: 'B' })
    expect(unresolvedPdfMistakes([])).toEqual([])
    expect(resolvedPdfMistakes([])).toEqual([])
  })

  it('aggregates weak categories with tie-breaking locale sort and limits', () => {
    const make = (cat: ExamCategory, count: number, offset: number): PdfExamRecord => record({
      key: `${cat}-${offset}`,
      lastResult: result({
        category: cat, wrongItems: Array.from({ length: count }, (_, i) => i + 1 + offset * 50), blankItems: [], completedAt: 100, resolvedItems: [],
      }),
    })
    const records = [make('YKS/AYT', 1, 0), make('IELTS', 2, 0), make('YKS/TYT', 2, 0)]
    const all = weakCategories(records)
    expect(all.map(x => x.count)).toEqual([2, 2, 1])
    expect(new Set([all[0]?.category, all[1]?.category])).toEqual(new Set(['IELTS', 'YKS/TYT']))
    expect(all[2]?.category).toBe('YKS/AYT')
    expect(weakCategories(records, 2)).toEqual(all.slice(0, 2))
    expect(weakCategories(records, -3)).toEqual([])
    expect(weakCategories([])).toEqual([])
  })

  it('filters due flashcards, chips, and search queries', () => {
    const cards = [card({ id: 'a', dueAt: 10 }), card({ id: 'b', dueAt: 20 }), card({ id: 'c', dueAt: 5 })]
    expect(dueFlashcards(cards, 10).map(c => c.id)).toEqual(['a', 'c'])
    expect(DAILY_FLASHCARD_GOAL).toBe(30)

    const tagged = [
      card({ id: '1', front: 'Mitochondria', back: 'Powerhouse', tags: ['biology'], deck: 'Science' }),
      card({ id: '2', front: ' derivatives', back: 'rates of change', tags: ['math', 'calculus'] }),
      card({ id: '3', front: 'Derivative rule', back: 'chain rule', tags: ['MATH'] }),
    ]
    expect(discoveredFlashcardTags(tagged)).toEqual(['biology', 'calculus', 'math', 'MATH'])
    expect(filterFlashcards(tagged, '', '')).toHaveLength(3)
    expect(filterFlashcards(tagged, 'math', '').map(c => c.id)).toEqual(['2'])
    expect(filterFlashcards(tagged, 'Science', '').map(c => c.id)).toEqual(['1'])
    expect(filterFlashcards(tagged, '', 'CHAIN').map(c => c.id)).toEqual(['3'])
    expect(filterFlashcards(tagged, '', 'biology').map(c => c.id)).toEqual(['1'])

    const now = 10 * 24 * 60 * 60 * 1000
    expect(flashcardDueStatus(card({ dueAt: now - 1 }), now)).toEqual({ due: true, days: 0 })
    expect(flashcardDueStatus(card({ dueAt: now }), now)).toEqual({ due: true, days: 0 })
    expect(flashcardDueStatus(card({ dueAt: now + 2 * 24 * 60 * 60 * 1000 + 1 }), now)).toEqual({ due: false, days: 3 })
  })

  it('exports AnkiDroid TSV with native headers and safe quoting', () => {
    expect(flashcardsToAnkiTsv([])).toBe(`${ANKI_TSV_HEADERS.join('\n')}\n`)
    const exported = flashcardsToAnkiTsv([
      card({ front: '  hello\tworld  ', back: 'line1\r\nline2\n  end', tags: ['math'], deck: 'School' }),
      card({ front: 'B', back: 'C' }),
    ])
    const lines = ['#separator:tab', '#html:true', '#deck column:1', '#tags column:4', '#notetype:Basic']
    // The multiline back stays CSV-quoted, so it spans physical lines by design.
    expect(exported).toBe(
      [
        ...lines,
        'School\t"  hello\tworld  "\t"line1\r\nline2\n  end"\tmath',
        '\tB\tC\t',
        '',
      ].join('\n'),
    )
    // \(...\) and \[...\] math delimiters survive without escaping.
    const mathRow = flashcardsToAnkiTsv([card({ front: '\\(x^2\\)', back: '\\[\\frac{1}{2}\\]' })]).split('\n')[5]
    expect(mathRow).toBe('\t\\(x^2\\)\t\\[\\frac{1}{2}\\]\t')
  })

  it('keeps singular and plural card-count copy distinct in en, tr, and zh', () => {
    for (const dict of [examEn, examTr, examZh]) {
      expect(dict['cards.totalOne']).not.toBe(dict['cards.total'])
      expect(dict['cards.totalOne']).toContain('1')
      expect(dict['cards.total']).toContain('{count}')
      expect(dict['cards.importedNoticeOne']).not.toBe(dict['cards.importedNotice'])
      expect(dict['cards.importedNoticeOne']).toContain('1')
      expect(dict['cards.importedNotice']).toContain('{count}')
      expect(dict['cards.importDetectedOne']).toContain('1')
      expect(dict['cards.importConfirmOne']).toContain('1')
    }
    expect(examEn['cards.totalOne']).toBe('1 card')
    expect(examEn['cards.importedNoticeOne']).toBe('Imported 1 new card.')
  })

  it('pins the Basic note type so AnkiDroid creates single front-to-back cards', () => {
    expect(ANKI_TSV_HEADERS).toContain('#notetype:Basic')
    expect(flashcardsToAnkiTsv([card({ front: 'Q', back: 'A' })]).split('\n')[4]).toBe('#notetype:Basic')
    // The parser skips the header on the way back in (round trip below covers it too).
    expect(parseAnkiTsv('#separator:tab\n#notetype:Basic\nFront\tBack').cards)
      .toEqual([{ deck: undefined, front: 'Front', back: 'Back', tags: [] }])
  })

  it('round-trips AnkiDroid TSV exports through the parser', () => {
    const original = [
      card({ front: 'Hello world', back: 'line1\nline2 end', tags: ['math'], deck: 'School' }),
      card({ front: 'B', back: 'C' }),
    ]
    const parsed = parseAnkiTsv(flashcardsToAnkiTsv(original))
    expect(parsed.error).toBeUndefined()
    expect(parsed.separator).toBe('\t')
    expect(parsed.cards).toHaveLength(2)
    expect(parsed.cards[0]).toEqual({ deck: 'School', front: 'Hello world', back: 'line1\nline2 end', tags: ['math'] })
    expect(parsed.cards[1]).toEqual({ deck: undefined, front: 'B', back: 'C', tags: [] })
  })

  it('parses Anki headers, quoted multiline fields, and 2/3/4-column layouts', () => {
    const fourCol = parseAnkiTsv('Science\tWhat is 1+1?\tTwo\tmath easy')
    expect(fourCol.cards[0]).toEqual({ deck: 'Science', front: 'What is 1+1?', back: 'Two', tags: ['math', 'easy'] })

    const threeCol = parseAnkiTsv('Front,Back,Tags\nA,B,bio\n"x, y","z; w",')
    expect(threeCol.separator).toBe(',')
    expect(threeCol.cards[0]).toEqual({ deck: undefined, front: 'A', back: 'B', tags: ['bio'] })
    expect(threeCol.cards[1]).toEqual({ deck: undefined, front: 'x, y', back: 'z; w', tags: [] })

    const twoCol = parseAnkiTsv('plain front\tplain back\n\n# a skipped comment')
    expect(twoCol.cards).toEqual([{ deck: undefined, front: 'plain front', back: 'plain back', tags: [] }])

    const deckHeader = parseAnkiTsv('#separator:Pipe\n#deck column:1\n#tags column:4\nmydeck|q|extra|mytags')
    expect(deckHeader.separator).toBe('|')
    expect(deckHeader.cards[0]).toEqual({ deck: 'mydeck', front: 'q', back: 'extra', tags: ['mytags'] })
  })

  it('reports typed errors for empty and card-less TSV input', () => {
    expect(parseAnkiTsv('')).toEqual({ cards: [], separator: '\t', error: 'empty' })
    expect(parseAnkiTsv('   \n')).toEqual({ cards: [], separator: '\t', error: 'empty' })
    expect(parseAnkiTsv('#separator:tab\n#html:true\n').error).toBe('no-cards')
    expect(parseAnkiTsv('#separator:tab\n\n\t\t\n').error).toBe('no-cards')
  })

  it('builds stable duplicate keys and clamps oversized parsed fields', () => {
    expect(flashcardDuplicateKey('  Hello   World ', 'Back')).toBe('hello world\u241fback')
    expect(flashcardDuplicateKey('HELLO WORLD', 'back')).toBe(flashcardDuplicateKey('hello world', 'Back'))

    const longFront = 'x'.repeat(2100)
    const manyTags = Array.from({ length: 20 }, (_, i) => `tag${i}`).join(' ')
    const parsed = parseAnkiTsv(`Alpha\tBeta\t${manyTags}`)
    expect(parsed.cards).toHaveLength(1)
    expect(parsed.cards[0]?.tags).toHaveLength(12)
    // Oversized fronts are clamped to the Host limit, not dropped.
    const clamped = parseAnkiTsv(`${longFront}\tBack`)
    expect(clamped.cards).toHaveLength(1)
    expect(clamped.cards[0]?.front).toHaveLength(2000)
  })

  it('merges practice state with records preserving xp and flashcards', () => {
    const base: PracticeState = {
      xp: 120, dailyXp: 30, dailyStreak: 4, hearts: 4, lastActiveDate: '2026-12-20',
      flashcards: [card()], exams: [pack()], pdfExams: [],
    }
    const extra = [record()]
    const next = practiceStateWithRecords(base, extra)
    expect(next.pdfExams).toEqual(extra)
    expect(next.xp).toBe(120)
    expect(next.flashcards).toHaveLength(1)
  })
})

describe('base64, file bytes, PDF magic and unique names', () => {
  it('round-trips bytes across chunk boundaries and handles empty buffers', () => {
    expect(bytesToBase64(new Uint8Array(0))).toBe('')
    expect(base64ToBytes('')).toEqual(new Uint8Array(0))
    const big = new Uint8Array(0x8000 + 257)
    for (let i = 0; i < big.length; i += 1) big[i] = (i * 31) % 256
    const encoded = bytesToBase64(big)
    expect(base64ToBytes(encoded)).toEqual(big)
    expect(Array.from(base64ToBytes(btoa('PDF-1.4')))).toEqual([80, 68, 70, 45, 49, 46, 52])
  })

  it('reads browser File bytes into a Uint8Array', async () => {
    const f = new File([Uint8Array.from([1, 2, 3, 4])], 'test.pdf', { type: 'application/pdf' })
    const bytes = await readBrowserFileBytes(f)
    expect(bytes).toBeInstanceOf(Uint8Array)
    expect(Array.from(bytes)).toEqual([1, 2, 3, 4])
  })

  it('detects %PDF- within the search window and rejects non-PDF bytes', () => {
    expect(looksLikePdfBytes(Uint8Array.from([37, 80, 68]))).toBe(false)
    expect(looksLikePdfBytes(Uint8Array.from([37, 80, 68, 70, 45]))).toBe(true)
    expect(looksLikePdfBytes(Uint8Array.from([0, 0, 37, 80, 68, 70, 45, 10]))).toBe(true)

    // Fail at each of the five consecutive byte comparisons in the && chain.
    const baseBytes = [37, 80, 68, 70, 45]
    for (let pos = 0; pos < 5; pos += 1) {
      const seq = [...baseBytes]
      seq[pos] = 0
      expect(looksLikePdfBytes(Uint8Array.from([...seq, 0, 0, 0, 0, 0, 0]))).toBe(false)
    }

    const far = new Uint8Array(1030)
    far.set([37, 80, 68, 70, 45], 1024)
    expect(looksLikePdfBytes(far)).toBe(true)

    const tooFar = new Uint8Array(1100)
    tooFar.set([37, 80, 68, 70, 45], 1026)
    expect(looksLikePdfBytes(tooFar)).toBe(false)
    expect(looksLikePdfBytes(new Uint8Array(1100))).toBe(false)
  })

  it('generates collision-free upload names including extensionless and fallback stems', () => {
    expect(uniqueUploadName('folder/sub/name.pdf', new Set())).toBe('name.pdf')
    expect(uniqueUploadName('C:\\docs\\win.pdf', new Set())).toBe('win.pdf')
    expect(uniqueUploadName('', new Set())).toBe('exam.pdf')
    expect(uniqueUploadName('exam.pdf', new Set(['exam.pdf', 'exam-2.pdf']))).toBe('exam-3.pdf')
    expect(uniqueUploadName('a/b/exam.pdf', new Set(['exam.pdf']))).toBe('exam-2.pdf')

    vi.spyOn(Date, 'now').mockReturnValue(424242)
    expect(uniqueUploadName('.pdf', new Set(['.pdf', 'exam-2.pdf']))).toBe('exam-3.pdf')
    const allTaken = new Set<string>(['exam.pdf'])
    for (let s = 2; s <= 10000; s += 1) allTaken.add(`exam-${s}.pdf`)
    expect(uniqueUploadName('exam.pdf', allTaken)).toBe('exam-424242.pdf')
  })
})
