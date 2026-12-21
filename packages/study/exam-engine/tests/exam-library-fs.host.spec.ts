import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ExamEngineDefault from '../src/index.ts'
import ExamEngine from '../src/ExamEngine.ts'
import {
  DEFAULT_EXAMS_FOLDER_LABEL, EXAMS_FOLDER, ExamLibraryError, ExamLibraryStore, MAX_PDF_BYTES,
  STUDY_WORKSPACE_FOLDER, isPdfBytes, resolveStudyExamsRoot,
} from '../src/exam-library.ts'

const hooks = vi.hoisted(() => ({
  attempts: new Map<string, number>(),
  realpath: undefined as undefined | ((target: string, next: () => Promise<string>) => Promise<string>),
  rename: undefined as undefined | ((from: string, to: string, attempt: number, next: () => Promise<void>) => Promise<void>),
  open: undefined as undefined | ((target: string, next: () => Promise<unknown>) => Promise<unknown>),
}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    realpath: (async (target: string) => {
      const t = String(target)
      if (hooks.realpath !== undefined) return hooks.realpath(t, () => actual.realpath(t))
      return actual.realpath(t)
    }) as never,
    rename: (async (from: string, to: string) => {
      const f = String(from)
      const t = String(to)
      const attempt = (hooks.attempts.get(t) ?? 0) + 1
      hooks.attempts.set(t, attempt)
      if (hooks.rename !== undefined) return hooks.rename(f, t, attempt, () => actual.rename(f, t))
      return actual.rename(f, t)
    }) as never,
    open: (async (target: string, flags?: string, mode?: number) => {
      const t = String(target)
      if (hooks.open !== undefined && !path.basename(t).startsWith('.exam-write-')) {
        return hooks.open(t, () => actual.open(t, flags ?? 'r'))
      }
      if (flags === undefined) return actual.open(t)
      if (mode === undefined) return actual.open(t, flags)
      return actual.open(t, flags, mode)
    }) as never,
  }
})

const PDF_BYTES = new TextEncoder().encode('%PDF-1.7\n%fs spec fixture\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF\n')

let tempRoot = ''

beforeEach(async () => {
  hooks.attempts.clear()
  hooks.realpath = undefined
  hooks.rename = undefined
  hooks.open = undefined
  tempRoot = await mkdtemp(path.join(os.tmpdir(), 'exam-library-fs-'))
})

afterEach(async () => {
  hooks.realpath = undefined
  hooks.rename = undefined
  hooks.open = undefined
  vi.unstubAllEnvs()
  await rm(tempRoot, { recursive: true, force: true })
})

describe('ExamLibraryStore sandbox and filesystem edge paths', () => {
  it('exports the ExamEngine service default and constants from the package barrel', () => {
    expect(ExamEngineDefault).toBe(ExamEngine)
    expect(typeof ExamEngineDefault).toBe('function')
    expect(DEFAULT_EXAMS_FOLDER_LABEL).toBe(`Documents/${STUDY_WORKSPACE_FOLDER}/${EXAMS_FOLDER}`)
  })

  it('resolveStudyExamsRoot falls back to homedir or homeDir and honors process.env workspace root', () => {
    const expectedHome = path.join(path.resolve(homedir()), 'Documents', STUDY_WORKSPACE_FOLDER, EXAMS_FOLDER)
    expect(resolveStudyExamsRoot({ env: {} })).toBe(expectedHome)
    expect(resolveStudyExamsRoot({ homeDir: '/custom-user', env: {} }))
      .toBe(path.join('/custom-user', 'Documents', STUDY_WORKSPACE_FOLDER, EXAMS_FOLDER))

    const envWs = path.join(tempRoot, 'desktop-ws')
    vi.stubEnv('DSH_DESKTOP_WORKSPACE_ROOT', envWs)
    expect(resolveStudyExamsRoot()).toBe(path.join(path.resolve(envWs), EXAMS_FOLDER))
  })

  it('readPdf enforces realpath containment against sibling escapes and outside directories', async () => {
    const store = new ExamLibraryStore(path.join(tempRoot, 'sandbox'))
    await mkdir(store.rootDir, { recursive: true })
    const full = path.join(store.rootDir, 'contained.pdf')
    await writeFile(full, PDF_BYTES)
    const rootReal = await realpath(store.rootDir)

    // Normal read succeeds when realpath matches rootReal + name.
    const ok = await store.readPdf('contained.pdf')
    expect(isPdfBytes(ok)).toBe(true)

    // 1) realpath resolves outside rootReal (dirname differs).
    hooks.realpath = async (target, next) => {
      if (target === full) return path.join(tempRoot, 'outside', 'contained.pdf')
      return next()
    }
    await expect(store.readPdf('contained.pdf')).rejects.toMatchObject({ code: 'outside-sandbox' })

    // 2) realpath stays under rootReal but resolves to a different file name (path.resolve(real) !== path.resolve(full)).
    hooks.realpath = async (target, next) => {
      if (target === full) return path.join(rootReal, 'other.pdf')
      return next()
    }
    await expect(store.readPdf('contained.pdf')).rejects.toMatchObject({ code: 'outside-sandbox' })
  })

  it('savePdf retries atomic rename on EEXIST and EPERM and propagates other rename failures', async () => {
    // EEXIST first rename failure -> unlink missing full (real ENOENT swallowed by catch) -> second rename succeeds.
    const storeA = new ExamLibraryStore(path.join(tempRoot, 'a'))
    hooks.rename = async (_from, _to, attempt, next) => {
      if (attempt === 1) throw Object.assign(new Error('file exists'), { code: 'EEXIST' })
      return next()
    }
    const savedA = await storeA.savePdf('overwrite.pdf', PDF_BYTES)
    expect(savedA.name).toBe('overwrite.pdf')
    expect(savedA.size).toBe(PDF_BYTES.byteLength)
    expect(new Uint8Array(await readFile(path.join(storeA.rootDir, 'overwrite.pdf')))).toEqual(PDF_BYTES)

    // EPERM first rename failure covers the second arm of `isErrno(EEXIST) || isErrno(EPERM)`.
    hooks.attempts.clear()
    const storeB = new ExamLibraryStore(path.join(tempRoot, 'b'))
    hooks.rename = async (_from, _to, attempt, next) => {
      if (attempt === 1) throw Object.assign(new Error('permission denied'), { code: 'EPERM' })
      return next()
    }
    const savedB = await storeB.savePdf('eperm.pdf', PDF_BYTES)
    expect(savedB.name).toBe('eperm.pdf')

    // Non-EEXIST / non-EPERM rename error -> `else throw error`, mapped to unavailable by mapFsError, temp cleaned up.
    hooks.attempts.clear()
    const storeC = new ExamLibraryStore(path.join(tempRoot, 'c'))
    hooks.rename = async () => {
      throw Object.assign(new Error('no space left'), { code: 'ENOSPC' })
    }
    await expect(storeC.savePdf('nospace.pdf', PDF_BYTES)).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('saveNewPdf surfaces non-EEXIST open failures as unavailable without infinite retries', async () => {
    const store = new ExamLibraryStore(path.join(tempRoot, 'uploads'))
    hooks.open = async (target, next) => {
      if (path.basename(target) === 'locked.pdf') throw Object.assign(new Error('access denied'), { code: 'EACCES' })
      return next()
    }
    await expect(store.saveNewPdf('locked.pdf', PDF_BYTES)).rejects.toBeInstanceOf(ExamLibraryError)
    await expect(store.saveNewPdf('locked.pdf', PDF_BYTES)).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('readPdf reports too-large for oversize files and invalid-pdf for empty files', async () => {
    const store = new ExamLibraryStore(path.join(tempRoot, 'sizes'))
    await mkdir(store.rootDir, { recursive: true })
    await writeFile(path.join(store.rootDir, 'empty.pdf'), '')
    await expect(store.readPdf('empty.pdf')).rejects.toMatchObject({ code: 'invalid-pdf' })

    const huge = path.join(store.rootDir, 'huge.pdf')
    await writeFile(huge, PDF_BYTES)
    const { truncate } = await import('node:fs/promises')
    await truncate(huge, MAX_PDF_BYTES + 1)
    await expect(store.readPdf('huge.pdf')).rejects.toMatchObject({ code: 'too-large' })
  })
})
