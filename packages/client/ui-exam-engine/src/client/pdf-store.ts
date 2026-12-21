/**
 * Browser IndexedDB fallback store for uploaded PDF bytes and cached exam records/progress.
 * PDF bytes are NEVER placed in localStorage or sessionStorage.
 * Every operation degrades cleanly when IndexedDB is unavailable or blocked (plain/private contexts).
 */
import type { ExamCategory, PdfExamRecord } from '@deepseek-ai/dsh-exam-engine/types'

const DB_NAME = 'dsh-study-practice-pdfs'
const DB_VERSION = 1
const PDF_STORE = 'pdfs'
const RECORD_STORE = 'records'

/** One PDF Blob persisted in IndexedDB when Host upload is unavailable. */
export interface StoredPdfBlob {
  readonly fileName: string
  readonly title: string
  readonly category: ExamCategory
  readonly size: number
  readonly updatedAt: number
  readonly blob: Blob
}

/** Metadata projection safe to merge into list rows. */
export interface IndexedDbPdfSummaryMeta {
  readonly fileName: string
  readonly title: string
  readonly category: ExamCategory
  readonly size: number
  readonly updatedAt: number
}

let openPromise: Promise<IDBDatabase> | undefined

/**
 * Whether a global IndexedDB factory is present.
 * @returns - whether the condition holds
 */
export function hasIndexedDb(): boolean {
  return typeof globalThis.indexedDB !== 'undefined' && globalThis.indexedDB !== null
}

function openDatabase(): Promise<IDBDatabase> {
  if (openPromise !== undefined) return openPromise
  openPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (!hasIndexedDb()) { reject(new Error('IndexedDB unavailable')) ; return }
    const request = globalThis.indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(PDF_STORE)) db.createObjectStore(PDF_STORE, { keyPath: 'fileName' })
      if (!db.objectStoreNames.contains(RECORD_STORE)) db.createObjectStore(RECORD_STORE, { keyPath: 'key' })
    }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => db.close()
      resolve(db)
    }
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'))
    request.onblocked = () => reject(new Error('IndexedDB open blocked'))
  }).catch((error: unknown) => {
    openPromise = undefined
    throw error
  })
  return openPromise
}

async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDatabase()
  return await new Promise<T>((resolve, reject) => {
    let tx: IDBTransaction
    try { tx = db.transaction(storeName, mode) } catch (error) { reject(error); return }
    const store = tx.objectStore(storeName)
    const request = run(store)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
  })
}

/**
 * Read all PDFs stored in IndexedDB (empty array when unavailable or corrupt).
 * @returns - promise resolving to the operation result
 */
export async function listStoredPdfs(): Promise<StoredPdfBlob[]> {
  try {
    const rows = await withStore<StoredPdfBlob[]>(PDF_STORE, 'readonly', store => store.getAll() as IDBRequest<StoredPdfBlob[]>)
    return rows.filter(row => typeof row?.fileName === 'string' && row.blob !== undefined)
  } catch {
    return []
  }
}

/**
 * Metadata-only list of IndexedDB PDFs for building library rows cheaply.
 * Uses a key-range cursor over value objects without materializing Blob payloads in JS memory.
 * @returns - promise resolving to the operation result
 */
export async function listStoredPdfMetas(): Promise<IndexedDbPdfSummaryMeta[]> {
  try {
    const db = await openDatabase()
    return await new Promise<IndexedDbPdfSummaryMeta[]>((resolve, reject) => {
      const out: IndexedDbPdfSummaryMeta[] = []
      const tx = db.transaction(PDF_STORE, 'readonly')
      const request = tx.objectStore(PDF_STORE).openCursor()
      request.onsuccess = () => {
        const cursor = request.result
        if (cursor === null) { resolve(out); return }
        const value = cursor.value as StoredPdfBlob
        if (typeof value?.fileName === 'string') {
          out.push({
            fileName: value.fileName, title: value.title, category: value.category,
            size: value.size, updatedAt: value.updatedAt,
          })
        }
        cursor.continue()
      }
      request.onerror = () => reject(request.error ?? new Error('IndexedDB cursor failed'))
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
    })
  } catch {
    return []
  }
}

/**
 * Save an uploaded PDF `Blob` into IndexedDB fallback. Returns true on success.
 * @param entry - PDF file entry with name and byte content
 * @returns - promise resolving to the operation result
 */
export async function saveStoredPdf(entry: StoredPdfBlob): Promise<boolean> {
  try {
    await withStore(PDF_STORE, 'readwrite', store => store.put(entry))
    return true
  } catch {
    return false
  }
}

/**
 * Read the PDF bytes for one IndexedDB-stored upload (`null` when not found).
 * @param fileName - exam file name
 * @returns - promise resolving to the operation result
 */
export async function readStoredPdfBytes(fileName: string): Promise<Uint8Array | null> {
  try {
    const entry = await withStore<StoredPdfBlob | undefined>(
      PDF_STORE,
      'readonly',
      store => store.get(fileName) as IDBRequest<StoredPdfBlob | undefined>,
    )
    if (entry === undefined || entry.blob === undefined) return null
    return new Uint8Array(await entry.blob.arrayBuffer())
  } catch {
    return null
  }
}

/**
 * Remove one IndexedDB PDF Blob record.
 * @param fileName - exam file name
 * @returns - promise resolving to the operation result
 */
export async function deleteStoredPdf(fileName: string): Promise<boolean> {
  try {
    await withStore(PDF_STORE, 'readwrite', store => store.delete(fileName))
    return true
  } catch {
    return false
  }
}

/**
 * Read cached PDF records (progress + metadata) from IndexedDB.
 * @returns - promise resolving to the operation result
 */
export async function listCachedPdfRecords(): Promise<PdfExamRecord[]> {
  try {
    const rows = await withStore<PdfExamRecord[]>(RECORD_STORE, 'readonly', store => store.getAll() as IDBRequest<PdfExamRecord[]>)
    return rows.filter(row => typeof row?.key === 'string' && typeof row.fileName === 'string')
  } catch {
    return []
  }
}

/**
 * Cache one PDF record in IndexedDB (called alongside Host auto-save and used on IndexedDB fallback).
 * @param record - PDF exam record to store or merge
 * @returns - promise resolving to the operation result
 */
export async function cachePdfRecord(record: PdfExamRecord): Promise<boolean> {
  try {
    await withStore(RECORD_STORE, 'readwrite', store => store.put(record))
    return true
  } catch {
    return false
  }
}

/**
 * Remove a cached PDF record from IndexedDB.
 * @param key - record or storage key
 * @returns - promise resolving to the operation result
 */
export async function deleteCachedPdfRecord(key: string): Promise<boolean> {
  try {
    await withStore(RECORD_STORE, 'readwrite', store => store.delete(key))
    return true
  } catch {
    return false
  }
}

/**
 * Wrap bytes in an `application/pdf` Blob without `Uint8Array<ArrayBufferLike>` type friction.
 * @param bytes - raw file bytes
 * @returns - PDF Blob constructed from the bytes
 */
export function pdfBytesToBlob(bytes: Uint8Array): Blob {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength))
  copy.set(bytes)
  return new Blob([copy.buffer], { type: 'application/pdf' })
}
