/**
 * Pure library-merging, filtering, status, trend, mistake, and TSV helpers for Study Practice.
 * All functions are deterministic and side-effect free so every state is directly testable.
 */
import type {
  ExamCategory, ExamOrigin, ExamPack, Flashcard, LibraryExamSummary, PdfExamConfig, PdfExamRecord, PdfExamResult, PracticeState,
} from '@deepseek-ai/dsh-exam-engine/types'
import { countAnswered, DEFAULT_QUESTION_COUNT, normalizeChoiceCount } from './optical.ts'

/** Row status filter values corresponding to All | Not started | In progress | Completed. */
export const LIBRARY_FILTERS = ['all', 'not-started', 'in-progress', 'completed'] as const
/** Filter tab identifier for narrowing library rows by origin or state. */
export type LibraryFilter = (typeof LIBRARY_FILTERS)[number]

/**
 * Map a library row's storage source and badge to its persisted PDF exam origin.
 * @param row - library summary row to inspect
 * @returns - origin classification of the row
 */
export function examOriginForRow(row: Pick<LibraryExamSummary, 'storage' | 'badge'>): ExamOrigin {
  if (row.storage === 'indexeddb') return 'indexeddb'
  return row.badge === 'uploaded' ? 'uploaded' : 'local'
}

/** Compact IndexedDB metadata used to project IndexedDB-stored uploads into library rows without Blob copies. */
export interface IndexedDbPdfMeta {
  readonly fileName: string
  readonly title: string
  readonly category: ExamCategory
  readonly size: number
  readonly updatedAt: number
}

/** One unresolved wrong or blank question from a completed PDF exam result. */
export interface UnresolvedMistake {
  readonly id: string
  readonly key: string
  readonly fileName: string
  readonly examTitle: string
  readonly category: ExamCategory
  readonly question: number
  readonly kind: 'wrong' | 'blank'
  readonly chosen: string | undefined
  readonly correct: string | undefined
  readonly completedAt: number
}

/** Count of unresolved mistakes inside one exam category or topic group. */
export interface WeakCategoryCount {
  readonly category: ExamCategory
  readonly count: number
}

/**
 * Merge Host records with IndexedDB-cached records by `key`, keeping the most recently updated record.
 * @param hostRecords - PDF records from the host engine
 * @param cachedRecords - PDF records cached locally
 * @returns - merged PDF exam records
 */
export function mergePdfExamRecords(
  hostRecords: readonly PdfExamRecord[],
  cachedRecords: readonly PdfExamRecord[],
): PdfExamRecord[] {
  const byKey = new Map<string, PdfExamRecord>()
  for (const record of hostRecords) byKey.set(record.key, record)
  for (const cached of cachedRecords) {
    const prior = byKey.get(cached.key)
    if (prior === undefined || cached.updatedAt >= prior.updatedAt) byKey.set(cached.key, cached)
  }
  return [...byKey.values()]
}

/**
 * Build the stable record-key used for IndexedDB-only uploads.
 * @param fileName - exam file name
 * @returns - formatted result string
 */
export function indexedDbPdfKey(fileName: string): string {
  return `idb:${fileName}`
}

function applyRecordToSummary(summary: LibraryExamSummary, record: PdfExamRecord | undefined): LibraryExamSummary {
  if (record === undefined) return summary
  const choiceCount = record.config?.choiceCount ?? 5
  const questionCount = record.config?.questionCount ?? summary.questionCount
  const progress = record.progress
  return {
    ...summary,
    title: record.title,
    category: record.category,
    status: record.status,
    questionCount,
    answeredCount: progress === undefined ? 0 : countAnswered(progress.answers, questionCount, choiceCount),
    updatedAt: record.updatedAt,
    config: record.config ?? summary.config,
    progress,
    lastResult: record.lastResult ?? summary.lastResult,
  }
}

function defaultPdfSummaryForIndexedDb(meta: IndexedDbPdfMeta, record: PdfExamRecord | undefined): LibraryExamSummary {
  const config: PdfExamConfig | undefined = record?.config
  const questionCount = config?.questionCount ?? DEFAULT_QUESTION_COUNT
  const choiceCount = config?.choiceCount ?? 5
  const progress = record?.progress
  return {
    key: record?.key ?? indexedDbPdfKey(meta.fileName),
    fileName: meta.fileName,
    title: record?.title ?? meta.title,
    category: record?.category ?? meta.category,
    badge: 'uploaded',
    storage: 'indexeddb',
    kind: 'pdf',
    size: meta.size,
    status: record?.status ?? 'not-started',
    questionCount,
    answeredCount: progress === undefined ? 0 : countAnswered(progress.answers, questionCount, choiceCount),
    updatedAt: record?.updatedAt ?? meta.updatedAt,
    ...(config !== undefined ? { config } : {}),
    ...(progress !== undefined ? { progress } : {}),
    ...(record?.lastResult !== undefined ? { lastResult: record.lastResult } : {}),
  }
}

function packToLibraryRow(pack: ExamPack): LibraryExamSummary {
  return {
    key: `pack:${pack.id}`,
    fileName: pack.id,
    title: pack.title,
    category: pack.language === 'tr' ? 'YKS/TYT' : 'IELTS',
    badge: 'json',
    storage: 'indexeddb',
    kind: 'json',
    size: 0,
    status: 'not-started',
    questionCount: pack.questions.length,
    answeredCount: 0,
    updatedAt: 0,
    pack,
  }
}

/**
 * Merge:
 * - Host sandbox `.pdf` files and validated Host `.json` exam packs (`hostSummaries`);
 * - PDFs uploaded via IndexedDB fallback (`indexedDbPdfs`), deduplicated by `fileName`;
 * - Workspace PDF records (`records`) for status, metadata, and progress;
 * - Bundled `samplePacks` and Workspace-imported JSON packs (`customPacks`), deduplicated by `pack.id`.
 * No PDF rows are fabricated: every PDF row corresponds to a real Host or IndexedDB file.
 * @param input - optical grading input and answer key
 * @returns - merged or filtered library rows
 */
export function mergeLibraryRows(input: {
  readonly hostSummaries: readonly LibraryExamSummary[]
  readonly indexedDbPdfs?: readonly IndexedDbPdfMeta[]
  readonly records?: readonly PdfExamRecord[]
  readonly samplePacks?: readonly ExamPack[]
  readonly customPacks?: readonly ExamPack[]
}): LibraryExamSummary[] {
  const recordsByKey = new Map<string, PdfExamRecord>()
  for (const record of input.records ?? []) recordsByKey.set(record.key, record)

  const result: LibraryExamSummary[] = []
  const seenPdfFiles = new Set<string>()
  const seenPackIds = new Set<string>()

  for (const summary of input.hostSummaries) {
    if (summary.kind === 'json') {
      const packId = summary.pack?.id ?? summary.fileName
      if (seenPackIds.has(packId)) continue
      seenPackIds.add(packId)
      result.push({ ...summary, kind: 'json', badge: 'json' })
      continue
    }
    if (seenPdfFiles.has(summary.fileName)) continue
    seenPdfFiles.add(summary.fileName)
    result.push(applyRecordToSummary(summary, recordsByKey.get(summary.key)))
  }

  for (const meta of input.indexedDbPdfs ?? []) {
    if (seenPdfFiles.has(meta.fileName)) continue
    seenPdfFiles.add(meta.fileName)
    const key = indexedDbPdfKey(meta.fileName)
    result.push(defaultPdfSummaryForIndexedDb(meta, recordsByKey.get(key)))
  }

  const appendPack = (pack: ExamPack): void => {
    if (seenPackIds.has(pack.id)) return
    seenPackIds.add(pack.id)
    result.push(packToLibraryRow(pack))
  }
  for (const pack of input.samplePacks ?? []) appendPack(pack)
  for (const pack of input.customPacks ?? []) appendPack(pack)
  return result
}

/**
 * Filter library rows by the four status chips and a case-insensitive search query.
 * @param rows - library rows to filter
 * @param filter - library filter selection
 * @param query - search text to match against titles and names
 * @returns - merged or filtered library rows
 */
export function filterLibraryRows(
  rows: readonly LibraryExamSummary[],
  filter: LibraryFilter,
  query: string,
): LibraryExamSummary[] {
  const needle = query.trim().toLowerCase()
  return rows.filter(row => {
    if (filter !== 'all' && row.status !== filter) return false
    if (needle === '') return true
    return row.title.toLowerCase().includes(needle)
      || row.fileName.toLowerCase().includes(needle)
      || row.category.toLowerCase().includes(needle)
  })
}

/** Status subtext variant + values rendered beneath the exam name on a library row. */
export type RowStatusDetail =
  | { readonly kind: 'not-started'; readonly total: number }
  | { readonly kind: 'in-progress'; readonly answered: number; readonly total: number }
  | { readonly kind: 'completed'; readonly net: number }

/**
 * Compute the row status subtext data from a row's real progress or latest graded result.
 * @param row - library summary row to inspect
 * @returns - status detail descriptor for the row
 */
export function rowStatusDetail(row: LibraryExamSummary): RowStatusDetail {
  if (row.kind === 'json') return { kind: 'not-started', total: row.questionCount }
  const config = row.config
  const total = config?.questionCount ?? row.questionCount
  if (row.status === 'completed' && row.lastResult !== undefined) return { kind: 'completed', net: row.lastResult.net }
  if (row.status === 'in-progress') {
    const answered = row.progress !== undefined
      ? countAnswered(row.progress.answers, total, config?.choiceCount ?? 5)
      : row.answeredCount
    return { kind: 'in-progress', answered, total }
  }
  return { kind: 'not-started', total }
}

/**
 * Action button kind for a row (`Start`, `Resume`, `Review` for PDFs; `Start` for JSON packs).
 * @param row - library summary row to inspect
 * @returns - message or action key matching the row
 */
export function rowPrimaryAction(row: LibraryExamSummary): 'start' | 'resume' | 'review' {
  if (row.kind === 'json') return 'start'
  if (row.status === 'completed') return 'review'
  if (row.status === 'in-progress') return 'resume'
  return 'start'
}

/**
 * Locale key used for the row's small muted source badge (`Local PDF`, `Uploaded`, or `JSON`).
 * @param row - library summary row to inspect
 * @returns - message or action key matching the row
 */
export function rowBadgeLabelKey(row: LibraryExamSummary): 'pdf.sourceLocal' | 'pdf.sourceUploaded' | 'pdf.sourceJson' {
  if (row.badge === 'local') return 'pdf.sourceLocal'
  if (row.badge === 'uploaded') return 'pdf.sourceUploaded'
  return 'pdf.sourceJson'
}

/**
 * Category label key for localized category rendering (`Other` is localized, exam acronyms stay exact).
 * @param category - exam category to label
 * @returns - message or action key matching the row
 */
export function categoryLabelKey(category: ExamCategory): 'pdf.catTyt' | 'pdf.catAyt' | 'pdf.catIelts' | 'pdf.catOther' {
  switch (category) {
    case 'YKS/TYT': return 'pdf.catTyt'
    case 'YKS/AYT': return 'pdf.catAyt'
    case 'IELTS': return 'pdf.catIelts'
    default: return 'pdf.catOther'
  }
}

/**
 * Format whole seconds as `MM:SS` or `HH:MM:SS` when an hour or more has elapsed.
 * @param totalSeconds - duration in seconds
 * @returns - formatted result string
 */
export function formatTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const secs = safe % 60
  const mm = String(minutes).padStart(2, '0')
  const ss = String(secs).padStart(2, '0')
  return hours > 0 ? `${String(hours).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`
}

/**
 * Format a net score cleanly (`24`, `24.5`, `28.25`) without trailing zero noise.
 * @param net - computed net score
 * @returns - formatted result string
 */
export function formatNet(net: number): string {
  const rounded = Math.round(net * 100) / 100
  return Number.isInteger(rounded) ? String(rounded) : String(Number(rounded.toFixed(2)))
}

/**
 * Collect completed net scores across completed PDF sessions in chronological order.
 * @param records - PDF exam records to analyze
 * @returns - net scores in chronological order
 */
export function netTrendScores(records: readonly PdfExamRecord[]): number[] {
  const points: { completedAt: number; net: number }[] = []
  for (const record of records) {
    if (record.history !== undefined && record.history.length > 0) {
      for (const point of record.history) points.push({ completedAt: point.completedAt, net: point.net })
    } else if (record.status === 'completed' && record.lastResult !== undefined) {
      points.push({ completedAt: record.lastResult.completedAt, net: record.lastResult.net })
    }
  }
  points.sort((left, right) => left.completedAt - right.completedAt)
  return points.slice(-30).map(point => point.net)
}

/**
 * Build `<polyline>` `points` coordinates for a net series inside a `width × height` box.
 * @param scores - series of net scores
 * @param width - chart width in pixels
 * @param height - chart height in pixels
 * @param padding - inner chart padding in pixels
 * @returns - formatted result string
 */
export function netPolylinePoints(scores: readonly number[], width: number, height: number, padding = 6): string {
  if (scores.length === 0) return ''
  if (scores.length === 1) {
    const y = Math.round(height / 2 * 100) / 100
    return `0,${y} ${Math.round(width * 100) / 100},${y}`
  }
  const min = Math.min(...scores)
  const max = Math.max(...scores)
  const span = max - min
  const usableWidth = Math.max(1, width - padding * 2)
  const usableHeight = Math.max(1, height - padding * 2)
  const lastIndex = scores.length - 1
  return scores.map((score, index) => {
    const x = Math.round((padding + (index / lastIndex) * usableWidth) * 100) / 100
    const y = span === 0
      ? Math.round(height / 2 * 100) / 100
      : Math.round((padding + (1 - (score - min) / span) * usableHeight) * 100) / 100
    return `${x},${y}`
  }).join(' ')
}

function pdfMistakeItemsFor(records: readonly PdfExamRecord[], resolvedOnly: boolean): UnresolvedMistake[] {
  const completed = records.filter((record): record is PdfExamRecord & { lastResult: PdfExamResult } => record.lastResult !== undefined)
  completed.sort((left, right) => right.lastResult.completedAt - left.lastResult.completedAt)
  const items: UnresolvedMistake[] = []
  for (const record of completed) {
    const result = record.lastResult
    const resolved = new Set(result.resolvedItems ?? [])
    const numbers = [...new Set([...result.wrongItems, ...result.blankItems])].sort((left, right) => left - right)
    for (const question of numbers) {
      if (resolved.has(question) !== resolvedOnly) continue
      const wrongSet = result.wrongItems.includes(question)
      items.push({
        id: `${record.key}#${String(question)}`,
        key: record.key,
        fileName: record.fileName,
        examTitle: record.title,
        category: result.category,
        question,
        kind: wrongSet ? 'wrong' : 'blank',
        chosen: result.answers[String(question)],
        correct: result.answerKey[String(question)],
        completedAt: result.completedAt,
      })
    }
  }
  return items
}

/**
 * Unresolved wrong and blank items from each exam's latest graded result, newest exams first.
 * @param records - PDF exam records to analyze
 * @returns - computed result of the operation
 */
export function unresolvedPdfMistakes(records: readonly PdfExamRecord[]): UnresolvedMistake[] {
  return pdfMistakeItemsFor(records, false)
}

/**
 * Resolved wrong and blank items (marked resolved via `setPdfMistakeResolved`), newest exams first.
 * @param records - PDF exam records to analyze
 * @returns - computed result of the operation
 */
export function resolvedPdfMistakes(records: readonly PdfExamRecord[]): UnresolvedMistake[] {
  return pdfMistakeItemsFor(records, true)
}

/**
 * Top categories by unresolved mistake count (largest first).
 * @param records - PDF exam records to analyze
 * @param limit - maximum number of items to keep or return
 * @returns - computed result of the operation
 */
export function weakCategories(records: readonly PdfExamRecord[], limit = 4): WeakCategoryCount[] {
  const counts = new Map<ExamCategory, number>()
  for (const item of unresolvedPdfMistakes(records)) {
    counts.set(item.category, (counts.get(item.category) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([category, count]) => ({ category, count }))
    .sort((left, right) => right.count - left.count || left.category.localeCompare(right.category))
    .slice(0, Math.max(0, limit))
}

/** Default daily review target for flashcards (used with actual session-reviewed progress). */
export const DAILY_FLASHCARD_GOAL = 30

/**
 * Count flashcards currently due for review.
 * @param cards - flashcards to process
 * @param now - current Unix timestamp in milliseconds
 * @returns - flashcards currently due for review
 */
export function dueFlashcards(cards: readonly Flashcard[], now: number): Flashcard[] {
  return cards.filter(card => card.dueAt <= now)
}

/**
 * Serialize flashcards to AnkiDroid-friendly `front<TAB>back` TSV.
 * Tabs, carriage returns, and newlines inside a field become single spaces so columns and rows never split.
 * @param cards - flashcards to process
 * @returns - formatted result string
 */
export function flashcardsToTsv(cards: readonly Pick<Flashcard, 'front' | 'back'>[]): string {
  const clean = (value: string): string => value.replace(/\t/g, ' ').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
  const lines = cards.map(card => `${clean(card.front)}\t${clean(card.back)}`)
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`
}

/**
 * Merge `PracticeState` with extra PDF records (from IndexedDB cache/fallback) without altering flashcards/XP.
 * @param base - base practice state to merge into
 * @param records - PDF exam records to analyze
 * @returns - updated practice state
 */
export function practiceStateWithRecords(base: PracticeState, records: readonly PdfExamRecord[]): PracticeState {
  return { ...base, pdfExams: records }
}

/**
 * Convert `Uint8Array` bytes to base64 in bounded chunks (safe for large PDF buffers).
 * @param bytes - raw file bytes
 * @returns - formatted result string
 */
export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000
  const parts: string[] = []
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length))
    let binary = ''
    chunk.forEach(byte => { binary += String.fromCharCode(byte) })
    parts.push(binary)
  }
  return btoa(parts.join(''))
}

/**
 * Convert base64 returned from Host upload/read or IndexedDB into a fresh `Uint8Array`.
 * @param base64 - base64-encoded text
 * @returns - decoded bytes
 */
export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/**
 * Read a browser `File` into bytes (works with File.arrayBuffer and Blob fallbacks).
 * @param file - browser file selected by the user
 * @returns - promise resolving to the operation result
 */
export async function readBrowserFileBytes(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer())
}

/** Choice options for setup buttons: 4 (`A–D`) or 5 (`A–E`). */
export const CHOICE_COUNT_OPTIONS = [4, 5] as const

export { normalizeChoiceCount }

/**
 * True when the first 1024 bytes contain the PDF magic signature `%PDF-`.
 * @param bytes - raw file bytes
 * @returns - whether the condition holds
 */
export function looksLikePdfBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 5) return false
  const limit = Math.min(bytes.byteLength - 5, 1024)
  for (let index = 0; index <= limit; index += 1) {
    if (bytes[index] === 37 && bytes[index + 1] === 80 && bytes[index + 2] === 68 && bytes[index + 3] === 70 && bytes[index + 4] === 45) {
      return true
    }
  }
  return false
}

/**
 * Keep IndexedDB fallback uploads collision-free when Host already holds a PDF with the same file name.
 * @param fileName - exam file name
 * @param takenNames - file names already in use
 * @returns - formatted result string
 */
export function uniqueUploadName(fileName: string, takenNames: ReadonlySet<string>): string {
  const clean = fileName.split(/[\\/]/).pop() || 'exam.pdf'
  if (!takenNames.has(clean)) return clean
  const stem = clean.replace(/\.pdf$/iu, '') || 'exam'
  for (let suffix = 2; suffix <= 10000; suffix += 1) {
    const candidate = `${stem}-${String(suffix)}.pdf`
    if (!takenNames.has(candidate)) return candidate
  }
  return `${stem}-${String(Date.now())}.pdf`
}
