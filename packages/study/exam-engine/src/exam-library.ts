/**
 * Host-only filesystem store for local PDF exams under `Documents/hdemirbassstudyclub-workspace/exams/`.
 * Every read, write, list, and delete is bounded to direct children of that sandbox directory:
 * path separators, traversal segments, absolute paths, dotfiles, and symlinks are refused.
 */
import { lstat, mkdir, open, readdir, readFile, realpath, rename, stat, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import path from 'node:path'
import { examPackSchema } from './exam-validation.ts'
import type { ExamPack } from './types.ts'

/** Workspace folder created by the desktop shell inside the user's Documents folder. */
export const STUDY_WORKSPACE_FOLDER = 'hdemirbassstudyclub-workspace' as const

/** Subfolder that holds local `.pdf` and validated `.json` exams. */
export const EXAMS_FOLDER = 'exams' as const

/** Subfolder that holds question-free study PDFs (notes, worksheets, reference sheets). */
export const STUDY_SHEETS_FOLDER = 'study-sheets' as const

/** Readable display label for the default sandbox exam directory. */
export const DEFAULT_EXAMS_FOLDER_LABEL = 'Documents/hdemirbassstudyclub-workspace/exams' as const

/** Readable display label for the default sandbox study-sheet directory. */
export const DEFAULT_STUDY_SHEETS_FOLDER_LABEL = 'Documents/hdemirbassstudyclub-workspace/study-sheets' as const

/** Maximum accepted PDF size (64 MiB), comfortably inside the Gateway's RPC body budget. */
export const MAX_PDF_BYTES = 64 * 1024 * 1024

/** Maximum size of a local JSON exam pack read from the sandbox folder (4 MiB). */
export const MAX_JSON_FILE_BYTES = 4 * 1024 * 1024

/** Stable failure codes thrown by the sandbox store so the service can map them to Remote errors. */
export type ExamLibraryFailureCode =
  | 'invalid-name'
  | 'invalid-extension'
  | 'invalid-pdf'
  | 'invalid-json'
  | 'too-large'
  | 'not-found'
  | 'outside-sandbox'
  | 'unavailable'

/** Error raised by {@link ExamLibraryStore} without leaking filesystem paths. */
export class ExamLibraryError extends Error {
  /** Stable machine-readable error code for library failures. */
  readonly code: ExamLibraryFailureCode

  constructor(code: ExamLibraryFailureCode, message: string, cause?: unknown) {
    super(message)
    this.name = 'ExamLibraryError'
    this.code = code
    if (cause !== undefined) this.cause = cause
  }
}

/**
 * Resolve the absolute `.../hdemirbassstudyclub-workspace/exams` directory on the Host.
 * `DSH_DESKTOP_WORKSPACE_ROOT` (injected by the desktop shell into the Host process) wins
 * when set to an absolute path; otherwise the default `~/Documents/hdemirbassstudyclub-workspace` is used.
 * @param options - path resolution options
 * @returns - formatted result string
 */
export function resolveStudyExamsRoot(options: {
  readonly workspaceRoot?: string
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly homeDir?: string
} = {}): string {
  const env = options.env ?? process.env
  const raw = options.workspaceRoot ?? env.DSH_DESKTOP_WORKSPACE_ROOT
  let workspaceDir: string
  if (raw !== undefined && raw.trim() !== '' && !raw.includes('\0') && path.isAbsolute(raw.trim())) {
    workspaceDir = path.resolve(raw.trim())
  } else {
    workspaceDir = path.resolve(path.join(options.homeDir ?? homedir(), 'Documents', STUDY_WORKSPACE_FOLDER))
  }
  return path.join(workspaceDir, EXAMS_FOLDER)
}

/**
 * Resolve the absolute `.../hdemirbassstudyclub-workspace/study-sheets` directory on the Host.
 * Shares the desktop workspace root with `resolveStudyExamsRoot` and follows the same rules.
 * @param options - path resolution options
 * @returns - formatted result string
 */
export function resolveStudySheetsRoot(options: {
  readonly workspaceRoot?: string
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly homeDir?: string
} = {}): string {
  return path.join(
    path.dirname(resolveStudyExamsRoot(options)),
    STUDY_SHEETS_FOLDER,
  )
}

/** Characters forbidden in file names on both Windows and POSIX hosts. */
// oxlint-disable-next-line no-control-regex -- intentionally matches forbidden control characters in file names
const UNSAFE_FILENAME_CHARS = /[\\/:*?"<>|\u0000-\u001f\u007f]/u
const WINDOWS_DEVICE_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu

/**
 * Validate a single flat file name (never a path) ending in `.pdf` or `.json` as requested.
 * Rejects traversal (`..`, `../x.pdf`, `..\\x.pdf`), absolute paths, subdirectories, dotfiles,
 * hidden segments, and Windows device names.
 * @param name - exam file name in the library
 * @param kind - expected exam file kind
 * @returns - formatted result string
 */
export function assertSafeExamFileName(name: unknown, kind: 'pdf' | 'json' | 'any' = 'any'): string {
  if (typeof name !== 'string') throw new ExamLibraryError('invalid-name', 'Exam file name must be a string.')
  if (name.length < 5 || name.length > 160 || name.trim() !== name) {
    throw new ExamLibraryError('invalid-name', 'Exam file name length or spacing is not allowed.')
  }
  if (name.startsWith('.') || name === '.' || name === '..') {
    throw new ExamLibraryError('invalid-name', 'Hidden or relative dot file names are not allowed.')
  }
  if (UNSAFE_FILENAME_CHARS.test(name) || WINDOWS_DEVICE_NAME.test(name)) {
    throw new ExamLibraryError('invalid-name', 'Exam file name contains characters that are not allowed.')
  }
  const lower = name.toLowerCase()
  if (kind === 'pdf' && !lower.endsWith('.pdf')) {
    throw new ExamLibraryError('invalid-extension', 'Only .pdf files are accepted here.')
  }
  if (kind === 'json' && !lower.endsWith('.json')) {
    throw new ExamLibraryError('invalid-extension', 'Only .json files are accepted here.')
  }
  if (kind === 'any' && !lower.endsWith('.pdf') && !lower.endsWith('.json')) {
    throw new ExamLibraryError('invalid-extension', 'Only .pdf and .json files belong in the exam library.')
  }
  return name
}

/**
 * True when the buffer begins with the `%PDF-` signature within its first 1024 bytes (PDF spec).
 * @param bytes - raw file bytes
 * @returns - whether the condition holds
 */
export function isPdfBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 5) return false
  const limit = Math.min(bytes.byteLength - 5, 1024)
  for (let index = 0; index <= limit; index += 1) {
    if (
      bytes[index] === 0x25
      && bytes[index + 1] === 0x50
      && bytes[index + 2] === 0x44
      && bytes[index + 3] === 0x46
      && bytes[index + 4] === 0x2d
    ) {
      return true
    }
  }
  return false
}

/**
 * Turn any uploaded `File.name` (including fake paths) into a clean, flat `.pdf` basename.
 * @param fileName - exam file name
 * @returns - formatted result string
 */
export function sanitizeUploadPdfName(fileName: unknown): string {
  const tail = typeof fileName === 'string' ? fileName.replace(/^.*[\\/]/u, '') : ''
  const withoutExt = tail.replace(/\.pdf$/iu, '')
  const cleaned = withoutExt
    .replace(/[^\p{L}\p{N}._ ()+\-–—]/gu, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .replace(/[. ]+$/u, '')
    .trim()
  let stem = cleaned.length > 0 ? cleaned : 'exam-pdf'
  if (stem.startsWith('.') || WINDOWS_DEVICE_NAME.test(stem)) stem = `exam-${stem}`
  const candidate = `${stem}.pdf`
  return assertSafeExamFileName(candidate, 'pdf')
}

/**
 * Human-friendly title for a file row before the learner renames it.
 * @param fileName - exam file name
 * @returns - formatted result string
 */
export function examTitleFromFileName(fileName: string): string {
  return fileName.replace(/\.(?:pdf|json)$/iu, '').trim() || fileName
}

/** One local exam file discovered inside the sandbox `exams/` folder. */
export interface LocalExamFileEntry {
  readonly name: string
  readonly kind: 'pdf' | 'json'
  readonly size: number
  readonly modifiedAt: number
  readonly pack?: ExamPack
}

function isErrno(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code
}

function mapFsError(error: unknown): ExamLibraryError {
  if (error instanceof ExamLibraryError) return error
  if (isErrno(error, 'ENOENT')) return new ExamLibraryError('not-found', 'The requested exam file was not found.', error)
  return new ExamLibraryError('unavailable', 'The exam library folder could not complete that operation.', error)
}

/** Filesystem facade over one canonical sandbox `exams/` (or `study-sheets/`) directory. */
export class ExamLibraryStore {
  /** Resolved absolute root folder of the study exam library. */
  readonly rootDir: string
  /** Whether schema-valid `.json` exam packs are listed (disabled for the question-free sheets folder). */
  readonly jsonPacks: boolean
  private rootPromise: Promise<string> | undefined

  constructor(rootDir: string, options: { readonly jsonPacks?: boolean } = {}) {
    this.rootDir = path.resolve(rootDir)
    this.jsonPacks = options.jsonPacks ?? true
  }

  /** Create (if needed) and canonicalize the sandbox root once per instance. */
  private realRoot(): Promise<string> {
    if (this.rootPromise === undefined) {
      this.rootPromise = (async () => {
        await mkdir(this.rootDir, { recursive: true })
        return await realpath(this.rootDir)
      })().catch((error: unknown) => {
        this.rootPromise = undefined
        throw mapFsError(error)
      })
    }
    return this.rootPromise
  }

  /** Validate a flat file name and prove its resolved path is a direct child of the canonical root. */
  private async targetPath(name: string, kind: 'pdf' | 'json' | 'any' = 'any'): Promise<{ rootReal: string; full: string }> {
    assertSafeExamFileName(name, kind)
    const rootReal = await this.realRoot()
    const full = path.join(rootReal, name)
    return { rootReal, full }
  }

  /** Confirm an existing target is a regular non-symlink file physically inside `rootReal`. */
  private async assertContainedRegularFile(rootReal: string, full: string): Promise<void> {
    try {
      const info = await lstat(full)
      if (info.isSymbolicLink() || !info.isFile()) {
        throw new ExamLibraryError('outside-sandbox', 'Symbolic links and non-regular files are not allowed in the exam library.')
      }
      const real = await realpath(full)
      if (path.dirname(real) !== rootReal || path.resolve(real) !== path.resolve(full)) {
        throw new ExamLibraryError('outside-sandbox', 'Exam file resolves outside the sandbox exams folder.')
      }
    } catch (error) {
      throw mapFsError(error)
    }
  }

  /**
   * List `.pdf` files (and schema-valid `.json` exam packs when enabled) directly inside the sandbox root.
   * Subfolders, symlinks, hidden files, and oversized or invalid JSON files are ignored.
   * @returns - promise resolving to the operation result
   */
  async list(): Promise<LocalExamFileEntry[]> {
    try {
      const rootReal = await this.realRoot()
      const dirents = await readdir(rootReal, { withFileTypes: true })
      const items: LocalExamFileEntry[] = []
      for (const dirent of dirents) {
        if (!dirent.isFile()) continue
        const name = dirent.name
        try { assertSafeExamFileName(name, 'any') } catch { continue }
        const full = path.join(rootReal, name)
        try {
          const info = await stat(full)
          if (name.toLowerCase().endsWith('.pdf')) {
            items.push({ name, kind: 'pdf', size: info.size, modifiedAt: Math.round(info.mtimeMs) })
            continue
          }
          if (!this.jsonPacks) continue
          if (info.size <= 0 || info.size > MAX_JSON_FILE_BYTES) continue
          const text = await readFile(full, 'utf8')
          const decoded: unknown = JSON.parse(text)
          const parsed = examPackSchema.safeParse(decoded)
          if (!parsed.success) continue
          items.push({ name, kind: 'json', size: info.size, modifiedAt: Math.round(info.mtimeMs), pack: parsed.data as ExamPack })
        } catch (_entryError) {
          // Skip unreadable entries without exposing partial filesystem state.
          continue
        }
      }
      items.sort((left, right) => left.name.localeCompare(right.name))
      return items
    } catch (error) {
      throw mapFsError(error)
    }
  }

  /**
   * Read PDF bytes from the sandbox folder after containment and size checks.
   * @param name - exam file name in the library
   * @returns - promise resolving to the operation result
   */
  async readPdf(name: string): Promise<Uint8Array> {
    try {
      const { rootReal, full } = await this.targetPath(name, 'pdf')
      await this.assertContainedRegularFile(rootReal, full)
      const info = await stat(full)
      if (info.size <= 0) throw new ExamLibraryError('invalid-pdf', 'The PDF file is empty.')
      if (info.size > MAX_PDF_BYTES) throw new ExamLibraryError('too-large', 'This PDF exceeds the 64 MiB limit.')
      const buffer = await readFile(full)
      return new Uint8Array(buffer)
    } catch (error) {
      throw mapFsError(error)
    }
  }

  /**
   * Read and validate one local `.json` exam pack from the sandbox folder.
   * @param name - exam file name in the library
   * @returns - promise resolving to the operation result
   */
  async readPack(name: string): Promise<ExamPack> {
    try {
      const { rootReal, full } = await this.targetPath(name, 'json')
      await this.assertContainedRegularFile(rootReal, full)
      const info = await stat(full)
      if (info.size <= 0 || info.size > MAX_JSON_FILE_BYTES) {
        throw new ExamLibraryError('too-large', 'This JSON exam pack exceeds the allowed size.')
      }
      const parsed = examPackSchema.safeParse(JSON.parse(await readFile(full, 'utf8')))
      if (!parsed.success) throw new ExamLibraryError('invalid-json', 'The file is not a valid exam pack.')
      return parsed.data as ExamPack
    } catch (error) {
      if (error instanceof SyntaxError) throw new ExamLibraryError('invalid-json', 'The file is not valid JSON.', error)
      throw mapFsError(error)
    }
  }

  /** Validate PDF bytes before any write happens. */
  private validatePdfPayload(bytes: Uint8Array): void {
    if (bytes.byteLength === 0 || !isPdfBytes(bytes)) {
      throw new ExamLibraryError('invalid-pdf', 'The uploaded file does not contain a PDF header.')
    }
    if (bytes.byteLength > MAX_PDF_BYTES) {
      throw new ExamLibraryError('too-large', 'This PDF exceeds the 64 MiB upload limit.')
    }
  }

  /**
   * Save PDF bytes under an exact safe `.pdf` name inside the sandbox.
   * Refuses symlink destinations and writes atomically through a private temp file inside `exams/`.
   * @param name - exam file name in the library
   * @param bytes - raw file bytes
   * @returns - promise resolving to the operation result
   */
  async savePdf(name: string, bytes: Uint8Array): Promise<{ name: string; size: number; modifiedAt: number }> {
    this.validatePdfPayload(bytes)
    try {
      const { rootReal, full } = await this.targetPath(name, 'pdf')
      try {
        const info = await lstat(full)
        if (info.isSymbolicLink() || !info.isFile()) {
          throw new ExamLibraryError('outside-sandbox', 'Refusing to overwrite a link or non-regular entry.')
        }
      } catch (error) {
        if (!isErrno(error, 'ENOENT')) throw error
      }
      const temp = path.join(rootReal, `.exam-write-${randomUUID()}.tmp`)
      try {
        const handle = await open(temp, 'wx')
        try { await handle.writeFile(bytes) } finally { await handle.close() }
        try {
          await rename(temp, full)
        } catch (error) {
          if (isErrno(error, 'EEXIST') || isErrno(error, 'EPERM')) {
            await unlink(full).catch(() => {})
            await rename(temp, full)
          } else throw error
        }
      } finally {
        await unlink(temp).catch(() => {})
      }
      const info = await stat(full)
      return { name, size: info.size, modifiedAt: Math.round(info.mtimeMs) }
    } catch (error) {
      throw mapFsError(error)
    }
  }

  /**
   * Store an uploaded PDF without ever overwriting an existing file on disk:
   * chooses `name.pdf`, `name-2.pdf`, ... using exclusive `wx` creation.
   * @param fileName - exam file name
   * @param bytes - raw file bytes
   * @returns - promise resolving to the operation result
   */
  async saveNewPdf(fileName: string, bytes: Uint8Array): Promise<{ name: string; size: number; modifiedAt: number }> {
    this.validatePdfPayload(bytes)
    const safeBase = sanitizeUploadPdfName(fileName)
    const stem = safeBase.slice(0, -4)
    try {
      const rootReal = await this.realRoot()
      for (let suffix = 1; suffix <= 1000; suffix += 1) {
        const candidate = suffix === 1 ? safeBase : `${stem}-${String(suffix)}.pdf`
        assertSafeExamFileName(candidate, 'pdf')
        const full = path.join(rootReal, candidate)
        try {
          const handle = await open(full, 'wx')
          try {
            await handle.writeFile(bytes)
          } finally {
            await handle.close()
          }
          const info = await stat(full)
          return { name: candidate, size: info.size, modifiedAt: Math.round(info.mtimeMs) }
        } catch (error) {
          if (isErrno(error, 'EEXIST')) continue
          throw error
        }
      }
      throw new ExamLibraryError('too-large', 'Too many PDFs share this file name in the exams folder.')
    } catch (error) {
      throw mapFsError(error)
    }
  }

  /**
   * Delete one confirmed `.pdf` or `.json` file inside the sandbox folder.
   * Never follows or removes symlinks or directories; missing files are treated as already deleted.
   * @param name - exam file name in the library
   */
  async deleteFile(name: string): Promise<void> {
    try {
      const { full } = await this.targetPath(name, 'any')
      try {
        const info = await lstat(full)
        if (info.isSymbolicLink() || !info.isFile()) {
          throw new ExamLibraryError('outside-sandbox', 'Refusing to delete a link or non-regular entry.')
        }
        await unlink(full)
      } catch (error) {
        if (isErrno(error, 'ENOENT')) return
        throw error
      }
    } catch (error) {
      throw mapFsError(error)
    }
  }
}
