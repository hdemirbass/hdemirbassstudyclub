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
 * - Workspace-imported JSON packs (`customPacks`), deduplicated by `pack.id`.
 * No PDF rows are fabricated: every PDF row corresponds to a real Host or IndexedDB file.
 * Built-in sample packs no longer exist; only learner-added exams are listed.
 * @param input - merged library inputs
 * @returns - merged or filtered library rows
 */
export function mergeLibraryRows(input: {
  readonly hostSummaries: readonly LibraryExamSummary[]
  readonly indexedDbPdfs?: readonly IndexedDbPdfMeta[]
  readonly records?: readonly PdfExamRecord[]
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

  for (const pack of input.customPacks ?? []) {
    if (seenPackIds.has(pack.id)) continue
    seenPackIds.add(pack.id)
    result.push(packToLibraryRow(pack))
  }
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
 * Serialize flashcards to an AnkiDroid/Anki-importable TSV document.
 * Emits Anki's native import headers (`#separator:tab`, `#html:true`, `#deck column:1`, `#tags column:4`,
 * `#notetype:Basic`)
 * with `Deck<TAB>Front<TAB>Back<TAB>Tags` rows. Tabs, quotes, and newlines inside a field are
 * CSV-style quoted so multiline answers and `\(...\)` / `\[...\]` math delimiters survive the round trip.
 * @param cards - flashcards to process
 * @returns - formatted result string
 */
export function flashcardsToAnkiTsv(cards: readonly Flashcard[]): string {
  const lines = cards.map(card => [
    ankiTsvField(card.deck ?? ''),
    ankiTsvField(card.front),
    ankiTsvField(card.back),
    ankiTsvField(card.tags.join(' ')),
  ].join('\t'))
  return [...ANKI_TSV_HEADERS, ...lines].join('\n') + '\n'
}

/** Anki native import headers emitted before the first data row. */
export const ANKI_TSV_HEADERS = ['#separator:tab', '#html:true', '#deck column:1', '#tags column:4', '#notetype:Basic'] as const

/**
 * Quote one TSV field when it contains a tab, quote, carriage return, or newline (CSV-style `""` escape).
 * @param value - raw field text
 * @returns - formatted result string
 */
export function ankiTsvField(value: string): string {
  if (/[\t"\r\n]/u.test(value)) return `"${value.replace(/"/gu, '""')}"`
  return value
}

/** One flashcard draft parsed from an Anki/TSV/CSV file, before the Host assigns identity. */
export interface ParsedFlashcardDraft {
  readonly deck: string | undefined
  readonly front: string
  readonly back: string
  readonly tags: readonly string[]
}

/** Outcome of parsing an Anki/TSV/CSV flashcard file. */
export interface AnkiTsvParseResult {
  readonly cards: readonly ParsedFlashcardDraft[]
  readonly separator: '\t' | ',' | ';' | '|' | ':' | ' '
  readonly error?: 'empty' | 'no-cards'
}

/**
 * Detect the separator declared by Anki's `#separator:` header (or defaults for plain exports).
 * @param line - raw header line
 * @returns - normalized separator character or undefined when undeclared
 */
export function ankiSeparatorFromHeader(line: string): AnkiTsvParseResult['separator'] | undefined {
  const value = line.slice('#separator:'.length).trim().toLowerCase()
  switch (value) {
    case 'tab': return '\t'
    case 'comma': return ','
    case 'semicolon': return ';'
    case 'pipe': return '|'
    case 'colon': return ':'
    case 'space': return ' '
    default: return undefined
  }
}

/**
 * Split one physical TSV/CSV line on a separator, honoring CSV `""` quote escaping
 * and joining continued lines for quoted multiline fields.
 * @param text - full file text
 * @param separator - field separator character
 * @returns - array of logical rows, each an array of unescaped fields
 */
export function splitAnkiRows(text: string, separator: string): string[][] {
  const rows: string[][] = []
  let fields: string[] = []
  let field = ''
  let inQuotes = false
  let fieldStarted = false
  const pushField = (): void => {
    fields.push(field)
    field = ''
    fieldStarted = false
  }
  const pushRow = (): void => {
    if (fields.length > 1 || fields[0] !== '') {
      pushField()
      rows.push(fields)
      fields = []
    } else {
      fields = []
      field = ''
      fieldStarted = false
    }
  }
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] as string
    if (inQuotes) {
      if (char === '"') {
        const next = text[index + 1]
        if (next === '"') { field += '"'; index += 1 }
        else inQuotes = false
      } else field += char
      continue
    }
    if (char === '"' && (field === '' || !fieldStarted)) { inQuotes = true; fieldStarted = true; continue }
    if (separator !== ' ' && char === separator) { fieldStarted = true; pushField(); continue }
    if (separator === ' ' && char === ' ' && field !== '') { pushField(); continue }
    if (char === '\n') { pushRow(); continue }
    if (char === '\r') continue
    fieldStarted = true
    field += char
  }
  if (field !== '' || fields.length > 0) pushRow()
  return rows
}

/** Clamp parsed flashcard text to the same limits the Host enforces on saved cards. */
function cleanParsedField(value: string, max: number): string {
  return value.trim().slice(0, max)
}

/**
 * Infer the field separator of a header-less TSV/CSV export from its first data line.
 * @param line - first non-header data line of the file
 * @returns - best-guess separator character, defaulting to tab
 */
function inferAnkiSeparator(line: string): AnkiTsvParseResult['separator'] {
  if (line.includes('\t')) return '\t'
  if (line.includes(',')) return ','
  if (line.includes(';')) return ';'
  if (line.includes('|')) return '|'
  if (line.includes(':')) return ':'
  return '\t'
}

/**
 * Parse an AnkiDroid/Anki/spreadsheet flashcard export:
 * `#separator:` (`tab`/`comma`/`semicolon`/...), `#deck column:`, `#tags column:`, `#notetype:` headers,
 * quoted multiline fields, and 2/3/4-column layouts (`Front, Back`, `Front, Back, Tags`,
 * `Deck, Front, Back, Tags`). Header rows beginning with `#` are skipped.
 * @param text - raw file text
 * @returns - parsed drafts plus the effective separator, or a typed error
 */
export function parseAnkiTsv(text: string): AnkiTsvParseResult {
  const firstLineEnd = text.indexOf('\n')
  const firstLine = (firstLineEnd === -1 ? text : text.slice(0, firstLineEnd)).trim()
  const declared = firstLine.toLowerCase().startsWith('#separator:')
    ? ankiSeparatorFromHeader(firstLine)
    : undefined
  // Spreadsheet exports carry no Anki header; infer the separator from the first data line.
  const probeLine = text.split('\n').map(line => line.trim()).find(line => line !== '' && !line.startsWith('#')) ?? ''
  const separator = declared ?? inferAnkiSeparator(probeLine)

  let deckColumn: number | undefined
  let tagsColumn: number | undefined
  const rows: string[][] = []
  for (const rawLine of splitAnkiRows(text, separator)) {
    if (rawLine.every(field => field.trim() === '')) continue
    const first = rawLine[0]?.trim() ?? ''
    if (first.startsWith('#')) {
      const lowered = first.toLowerCase()
      if (lowered.startsWith('#deck column:')) deckColumn = Math.max(1, Number.parseInt(first.slice('#deck column:'.length).trim(), 10) || 1)
      if (lowered.startsWith('#tags column:')) tagsColumn = Math.max(1, Number.parseInt(first.slice('#tags column:'.length).trim(), 10) || 1)
      continue
    }
    rows.push(rawLine)
  }

  const cards: ParsedFlashcardDraft[] = []
  let sawDataRow = false
  for (const fields of rows) {
    // Spreadsheet exports lead with a field-name row (`Front,Back,Tags`); Anki skips it on import.
    if (!sawDataRow) {
      sawDataRow = true
      const normalized = fields.map(field => field.trim().toLowerCase())
      const frontIdx = deckColumn !== undefined || tagsColumn !== undefined || normalized.length >= 4 ? 1 : 0
      if (normalized[frontIdx] === 'front' && normalized[frontIdx + 1] === 'back') continue
    }
    const width = fields.length
    let deck: string | undefined
    let tags: string[] = []
    let front = ''
    let back = ''
    if (deckColumn !== undefined || tagsColumn !== undefined) {
      front = fields[1] ?? ''
      back = fields[2] ?? ''
      if (deckColumn !== undefined) deck = fields[deckColumn - 1] ?? undefined
      const tagSource = tagsColumn !== undefined ? (fields[tagsColumn - 1] ?? '') : ''
      tags = tagSource === '' ? [] : tagSource.split(/\s+/u)
    } else if (width >= 4) {
      deck = fields[0]
      front = fields[1] ?? ''
      back = fields[2] ?? ''
      tags = (fields[3] ?? '').split(/\s+/u)
    } else if (width === 3) {
      front = fields[0] ?? ''
      back = fields[1] ?? ''
      tags = (fields[2] ?? '').split(/\s+/u)
    } else {
      front = fields[0] ?? ''
      back = fields[1] ?? ''
    }
    const cleanFront = cleanParsedField(front, 2000)
    const cleanBack = cleanParsedField(back, 4000)
    if (!cleanFront || !cleanBack) continue
    const cleanDeck = cleanParsedField(deck ?? '', 64)
    cards.push({
      deck: cleanDeck !== '' ? cleanDeck : undefined,
      front: cleanFront,
      back: cleanBack,
      tags: [...new Set(tags.map(tag => cleanParsedField(tag, 48)).filter(Boolean))].slice(0, 12),
    })
  }

  if (text.trim() === '') return { cards: [], separator, error: 'empty' }
  if (cards.length === 0) return { cards: [], separator, error: 'no-cards' }
  return { cards, separator }
}

/**
 * Stable duplicate key for a flashcard: normalized front + back pair.
 * @param front - card front text
 * @param back - card back text
 * @returns - formatted result string
 */
export function flashcardDuplicateKey(front: string, back: string): string {
  return `${front.replace(/\s+/gu, ' ').trim().toLowerCase()}\u241f${back.replace(/\s+/gu, ' ').trim().toLowerCase()}`
}

/** Ordered unique tags discovered across a deck (used for filter chips). */
export function discoveredFlashcardTags(cards: readonly Flashcard[]): string[] {
  const tags = new Set<string>()
  for (const card of cards) for (const tag of card.tags) tags.add(tag)
  return [...tags].sort((left, right) => left.localeCompare(right))
}

/** Ordered unique deck names discovered across the collection (used for filter chips). */
export function discoveredFlashcardDecks(cards: readonly Flashcard[]): string[] {
  const decks = new Set<string>()
  for (const card of cards) if (card.deck !== undefined && card.deck !== '') decks.add(card.deck)
  return [...decks].sort((left, right) => left.localeCompare(right))
}

/**
 * Filter flashcards by a tag/deck chip (empty string = All), plus a case-insensitive front/back/tag query.
 * @param cards - flashcards to filter
 * @param filter - selected tag or deck name, or '' for all cards
 * @param query - search text
 * @returns - filtered flashcards
 */
export function filterFlashcards(cards: readonly Flashcard[], filter: string, query: string): Flashcard[] {
  const needle = query.trim().toLowerCase()
  return cards.filter(card => {
    if (filter !== '' && card.deck !== filter && !card.tags.includes(filter)) return false
    if (needle === '') return true
    return card.front.toLowerCase().includes(needle)
      || card.back.toLowerCase().includes(needle)
      || card.tags.some(tag => tag.toLowerCase().includes(needle))
      || (card.deck ?? '').toLowerCase().includes(needle)
  })
}

/** Review-position status rendered on a card-library row. */
export interface FlashcardDueStatus {
  readonly due: boolean
  /** Whole days until the next review; 0 while due. */
  readonly days: number
}

/**
 * Compute the due/next-review status of one card against `now`.
 * @param card - flashcard to inspect
 * @param now - current Unix timestamp in milliseconds
 * @returns - due status of the card
 */
export function flashcardDueStatus(card: Flashcard, now: number): FlashcardDueStatus {
  if (card.dueAt <= now) return { due: true, days: 0 }
  return { due: false, days: Math.max(0, Math.ceil((card.dueAt - now) / (24 * 60 * 60 * 1000))) }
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

/**
 * Viewport-relative `transform-origin` for an entrance animation, computed from the trigger button's
 * center so panels visually grow out of the control that opened them.
 * @param trigger - the control that opened the animated surface
 * @returns - CSS `transform-origin` value
 */
export function originFromTrigger(trigger: HTMLElement | null): string {
  if (trigger === null || typeof trigger.getBoundingClientRect !== 'function') return 'center center'
  const rect = trigger.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return 'center center'
  if (typeof window === 'undefined') return 'center center'
  const x = Math.max(4, Math.min(96, Math.round(((rect.left + rect.width / 2) / window.innerWidth) * 100)))
  const y = Math.max(4, Math.min(96, Math.round(((rect.top + rect.height / 2) / window.innerHeight) * 100)))
  return `${x}% ${y}%`
}

/**
 * Unwrap a Typert `{ ok, value }` envelope while tolerating direct (non-enveloped) payloads,
 * which also keeps test mocks that return bare records working.
 * @param response - raw remote response
 * @returns - unwrapped payload, or undefined when the response was refused or empty
 */
export function unwrapRemote<T>(response: unknown): T | undefined {
  if (typeof response !== 'object' || response === null) return undefined
  const record = response as Record<string, unknown>
  if (record.ok === false) return undefined
  if ('value' in record && record.value !== undefined) return record.value as T
  return response as T
}
