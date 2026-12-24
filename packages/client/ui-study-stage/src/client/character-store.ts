/** Offline-first tutor character metadata and IndexedDB-backed image assets. */
import { useEffect, useState } from 'react'
import { TUTOR_MOODS, type TutorMood } from '../characters.ts'

export type CharacterMood = TutorMood
export interface TutorCharacter {
  readonly id: string
  readonly name: string
  readonly bio: string
  readonly role: string
  readonly personality: string
  readonly avatar?: string
  readonly moods: Readonly<Partial<Record<CharacterMood, string>>>
  readonly voiceId?: string
}
export interface CharacterLibrary {
  readonly characters: readonly TutorCharacter[]
  readonly selectedId: string
  readonly dualIds: readonly [string, string]
  readonly mode: 'single' | 'dual' | 'none'
}

const STORAGE_KEY = 'characters/library.v1'
const DATABASE = 'dsh-study-stage-characters'
const IMAGE_STORE = 'images'
const IMAGE_REFERENCE = 'hsc-character-image:'
/** Prefix written by earlier releases; kept readable forever so saved portraits never break. */
const LEGACY_IMAGE_REFERENCE = 'dsh-character-image:'

/** Whether a reference names an IndexedDB-backed character image under either prefix era. */
export function isCharacterImageReference(value: string): boolean {
  return value.startsWith(IMAGE_REFERENCE) || value.startsWith(LEGACY_IMAGE_REFERENCE)
}

/**
 * Rewrite a legacy `dsh-character-image:` reference to the current prefix.
 * IndexedDB keys keep their original spelling, so reads fall back to the
 * alternate key (see {@link readCharacterImage}); only metadata migrates.
 */
function normalizeImageReference(value: string): string {
  return value.startsWith(LEGACY_IMAGE_REFERENCE)
    ? IMAGE_REFERENCE + value.slice(LEGACY_IMAGE_REFERENCE.length)
    : value
}

/** The same image key under the other prefix era, for fallback reads. */
function alternateImageReference(value: string): string | undefined {
  if (value.startsWith(IMAGE_REFERENCE)) return LEGACY_IMAGE_REFERENCE + value.slice(IMAGE_REFERENCE.length)
  if (value.startsWith(LEGACY_IMAGE_REFERENCE)) return IMAGE_REFERENCE + value.slice(LEGACY_IMAGE_REFERENCE.length)
  return undefined
}
const MAX_LIBRARY_CHARS = 6_000_000
const MAX_PHOTO_BYTES = 16 * 1024 * 1024
const MAX_CHARACTERS = 20
const DEFAULT_AVATAR = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"%3E%3Crect width="96" height="96" rx="48" fill="%23e6e9f2"/%3E%3Ccircle cx="48" cy="36" r="17" fill="%23818ba5"/%3E%3Cpath d="M16 88c3-20 15-30 32-30s29 10 32 30" fill="%23818ba5"/%3E%3C/svg%3E'
export const DEFAULT_CHARACTER: TutorCharacter = {
  id: 'study-guide', name: 'Study Guide', bio: 'A calm, curious partner for your learning journey.',
  role: 'Socratic study tutor', personality: '', avatar: DEFAULT_AVATAR, moods: {},
}
const DEFAULT_LIBRARY: CharacterLibrary = {
  characters: [DEFAULT_CHARACTER], selectedId: DEFAULT_CHARACTER.id,
  dualIds: [DEFAULT_CHARACTER.id, DEFAULT_CHARACTER.id], mode: 'single',
}
const CHANGE_EVENT = 'dsh-characters:changed'
let cachedLibrary: CharacterLibrary | undefined
let legacyMigration: Promise<void> | undefined
let database: Promise<IDBDatabase> | undefined

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isImageValue(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_PHOTO_BYTES * 2
    && (isCharacterImageReference(value) || value.startsWith('data:image/'))
}

function normalizeCharacter(value: unknown): TutorCharacter | undefined {
  if (!isRecord(value)
    || typeof value.id !== 'string' || value.id.length > 96
    || typeof value.name !== 'string' || value.name.length > 48
    || typeof value.bio !== 'string' || value.bio.length > 180
    || typeof value.role !== 'string' || value.role.length > 120
    || typeof value.personality !== 'string' || value.personality.length > 1500
    || !isRecord(value.moods)
    || (value.avatar !== undefined && !isImageValue(value.avatar))
    || (value.voiceId !== undefined && (typeof value.voiceId !== 'string' || value.voiceId.length > 100))) return undefined

  const moods: Partial<Record<CharacterMood, string>> = {}
  for (const [rawMood, image] of Object.entries(value.moods)) {
    const mood = rawMood === 'embrassed' ? 'embarrassed' : rawMood === 'explaining' ? 'neutral' : rawMood
    if (!TUTOR_MOODS.includes(mood as TutorMood) || !isImageValue(image)) continue
    moods[mood as CharacterMood] ??= normalizeImageReference(image)
  }
  return {
    id: value.id, name: value.name, bio: value.bio, role: value.role, personality: value.personality,
    ...(value.avatar === undefined ? {} : { avatar: normalizeImageReference(value.avatar as string) }), moods,
    ...(typeof value.voiceId === 'string' ? { voiceId: value.voiceId } : {}),
  }
}

function normalizeLibrary(value: unknown): CharacterLibrary {
  if (!isRecord(value) || !Array.isArray(value.characters)) return DEFAULT_LIBRARY
  // A stored library is authoritative, including an empty one: the built-in
  // default seeds only a missing or corrupt record (DEFAULT_LIBRARY above),
  // never re-injects after the owner explicitly deleted every character.
  const characters = value.characters.slice(0, MAX_CHARACTERS).map(normalizeCharacter).filter((item): item is TutorCharacter => item !== undefined)
  const fallbackId = characters[0]?.id ?? ''
  const selectedId = typeof value.selectedId === 'string' && characters.some(character => character.id === value.selectedId)
    ? value.selectedId : fallbackId
  const ids = Array.isArray(value.dualIds)
    ? value.dualIds.filter((id): id is string => typeof id === 'string' && characters.some(character => character.id === id))
    : []
  const storedMode = value.mode === 'dual' || value.mode === 'none' ? value.mode : 'single'
  const mode = characters.length === 0 ? 'none' : storedMode
  return { characters, selectedId, dualIds: [ids[0] ?? selectedId, ids[1] ?? selectedId], mode }
}

/**
 * Remove one character and repair the selection state around the gap: a
 * deleted selection falls back to the first remaining character, and an
 * emptied library settles on Normal mode (`mode: 'none'`, empty ids) instead
 * of pointing at a character that no longer exists.
 * @param library - the library to remove from.
 * @param characterId - the character to drop.
 * @returns the next library value to persist.
 */
export function removeCharacterFromLibrary(library: CharacterLibrary, characterId: string): CharacterLibrary {
  const characters = library.characters.filter(character => character.id !== characterId)
  const fallbackId = characters[0]?.id ?? ''
  const selectedId = library.selectedId === characterId ? fallbackId : library.selectedId
  const dualIds = library.dualIds.map(id => id === characterId ? fallbackId : id) as [string, string]
  return { characters, selectedId, dualIds, mode: characters.length === 0 ? 'none' : library.mode }
}

/** A stable external-store snapshot: identity changes only after an explicit storage notification. */
export function readCharacterLibrary(): CharacterLibrary {
  if (cachedLibrary !== undefined) return cachedLibrary
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) return cachedLibrary = DEFAULT_LIBRARY
    if (raw.length > MAX_LIBRARY_CHARS) {
      try { localStorage.removeItem(STORAGE_KEY) } catch { /* inaccessible storage is still recovered in memory */ }
      return cachedLibrary = DEFAULT_LIBRARY
    }
    const parsed: unknown = JSON.parse(raw)
    cachedLibrary = normalizeLibrary(parsed)
    if (containsLegacyInlineImages(parsed)) scheduleLegacyImageMigration(raw, parsed)
    return cachedLibrary
  } catch {
    try { localStorage.removeItem(STORAGE_KEY) } catch { /* recover in memory if storage itself is unavailable */ }
    return cachedLibrary = DEFAULT_LIBRARY
  }
}

function isLegacyInlinePhoto(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('data:image/') && !value.startsWith('data:image/svg+xml')
}

function containsLegacyInlineImages(value: unknown): boolean {
  if (!isRecord(value) || !Array.isArray(value.characters)) return false
  return value.characters.some(character => isRecord(character)
    && (isLegacyInlinePhoto(character.avatar)
      || (isRecord(character.moods) && Object.values(character.moods).some(isLegacyInlinePhoto))))
}

function dataUrlBlob(value: string): Blob {
  const match = /^data:(image\/[\w.+-]+)(;base64)?,(.*)$/su.exec(value)
  if (match === null) throw new Error('A saved character photo is not a valid image.')
  const [, type, base64, payload] = match
  const binary = base64 === undefined ? decodeURIComponent(payload!) : atob(payload!)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  if (bytes.byteLength > MAX_PHOTO_BYTES) throw new Error('A saved character photo is too large to migrate.')
  return type === undefined ? new Blob([bytes]) : new Blob([bytes], { type })
}

function scheduleLegacyImageMigration(raw: string, parsed: unknown): void {
  if (legacyMigration !== undefined) return
  legacyMigration = (async () => {
    if (!isRecord(parsed) || !Array.isArray(parsed.characters)) return
    const replacements = new Map<string, string>()
    const putImage = async (value: string): Promise<string> => {
      let reference = replacements.get(value)
      if (reference === undefined) {
        reference = await storeCharacterImage(dataUrlBlob(value))
        replacements.set(value, reference)
      }
      return reference
    }
    const characters = await Promise.all(parsed.characters.map(async value => {
      if (!isRecord(value)) return value
      const moods: Record<string, unknown> = {}
      if (isRecord(value.moods)) {
        for (const [mood, image] of Object.entries(value.moods)) {
          moods[mood] = isLegacyInlinePhoto(image) ? await putImage(image) : image
        }
      }
      return {
        ...value,
        ...(isLegacyInlinePhoto(value.avatar) ? { avatar: await putImage(value.avatar) } : {}),
        moods,
      }
    }))
    if (localStorage.getItem(STORAGE_KEY) !== raw) return
    const migrated = normalizeLibrary({ ...parsed, characters })
    localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated))
    cachedLibrary = migrated
    window.dispatchEvent(new Event(CHANGE_EVENT))
  })().catch(() => {
    // Keep the original record intact if IndexedDB is unavailable; old small
    // data URLs remain readable while newly uploaded images never use localStorage.
  }).finally(() => { legacyMigration = undefined })
}

function invalidateSnapshot(): void { cachedLibrary = undefined }

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    const storageEvent = event as StorageEvent
    if (storageEvent.key === STORAGE_KEY || storageEvent.key === null) {
      invalidateSnapshot()
      window.dispatchEvent(new Event(CHANGE_EVENT))
    }
  })
}

export function saveCharacterLibrary(value: CharacterLibrary): void {
  if (!Array.isArray(value.characters) || value.characters.length > MAX_CHARACTERS) throw new Error('Character limit reached.')
  const serialized = JSON.stringify(value)
  if (serialized.length > 250_000 || /"(?:avatar|[^"]+)":"data:image\/(?!svg\+xml)/u.test(serialized)) {
    throw new Error('Character photos are stored separately; choose a smaller text profile and try again.')
  }
  try {
    localStorage.setItem(STORAGE_KEY, serialized)
    invalidateSnapshot()
    window.dispatchEvent(new Event(CHANGE_EVENT))
  } catch {
    throw new Error('Character settings could not be saved. Free device storage and try again.')
  }
}

export function subscribeCharacterLibrary(listener: () => void): () => void {
  const onChange = (): void => { invalidateSnapshot(); listener() }
  window.addEventListener(CHANGE_EVENT, onChange)
  return () => { window.removeEventListener(CHANGE_EVENT, onChange) }
}

/** Return a mood expression, then neutral, then the profile photo. */
export function avatarFor(character: TutorCharacter, mood?: CharacterMood): string {
  return (mood && character.moods[mood]) || character.moods.neutral || character.avatar || DEFAULT_AVATAR
}

function openDatabase(): Promise<IDBDatabase> {
  if (database !== undefined) return database
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('This device does not support local character photo storage.'))
  const opening: Promise<IDBDatabase> = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(IMAGE_STORE)) request.result.createObjectStore(IMAGE_STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Could not open local character photo storage.'))
    request.onblocked = () => reject(new Error('Close other HSC windows before updating character photo storage.'))
  }).catch(error => { database = undefined; throw error })
  database = opening
  return opening
}

/** Persist one uploaded image Blob in IndexedDB and return a small metadata reference. */
export async function storeCharacterImage(file: Blob): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file.')
  if (file.size > MAX_PHOTO_BYTES) throw new Error('Choose an image smaller than 16 MB.')
  const id = `${IMAGE_REFERENCE}${crypto.randomUUID()}`
  const db = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(IMAGE_STORE, 'readwrite')
    transaction.objectStore(IMAGE_STORE).put(file, id)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not save this character photo.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('Could not save this character photo.'))
  })
  return id
}

async function readCharacterImage(reference: string): Promise<Blob | undefined> {
  if (!isCharacterImageReference(reference)) return undefined
  const db = await openDatabase()
  const readKey = async (key: string): Promise<Blob | undefined> => await new Promise<Blob | undefined>((resolve, reject) => {
    const request = db.transaction(IMAGE_STORE, 'readonly').objectStore(IMAGE_STORE).get(key)
    request.onsuccess = () => resolve(request.result instanceof Blob ? request.result : undefined)
    request.onerror = () => reject(request.error ?? new Error('Could not load this character photo.'))
  })
  const direct = await readKey(reference)
  if (direct !== undefined) return direct
  // Metadata normalized to the current prefix still resolves blobs stored
  // under the legacy key (and vice versa), so portraits never disappear.
  const alternate = alternateImageReference(reference)
  return alternate === undefined ? undefined : await readKey(alternate)
}

/** Read a stored image reference for local export without moving image bytes into metadata storage. */
export async function readCharacterImageForExport(reference: string): Promise<Blob | undefined> {
  return await readCharacterImage(reference)
}

/** Resolve an IndexedDB reference to a revocable object URL for an image element. */
export function useCharacterImage(reference: string | undefined): string | undefined {
  const [resolved, setResolved] = useState<string | undefined>(() => reference !== undefined && isCharacterImageReference(reference) ? undefined : reference)
  useEffect(() => {
    let active = true
    let objectUrl: string | undefined
    if (reference === undefined || !isCharacterImageReference(reference)) {
      setResolved(reference)
      return () => { active = false }
    }
    setResolved(undefined)
    void readCharacterImage(reference).then(blob => {
      if (!active || blob === undefined) return
      objectUrl = URL.createObjectURL(blob)
      setResolved(objectUrl)
    }).catch(() => { if (active) setResolved(undefined) })
    return () => {
      active = false
      if (objectUrl !== undefined) URL.revokeObjectURL(objectUrl)
    }
  }, [reference])
  return resolved
}


const THUMBNAIL_SIZE = 256
const THUMBNAIL_QUALITY_TIMEOUT_MS = 5_000

/** Blob-promise cache keyed by immutable stored reference — never caches object URLs. */
const thumbnailCache = new Map<string, Promise<Blob | undefined>>()

function readImageKey(db: IDBDatabase, key: string): Promise<Blob | undefined> {
  return new Promise<Blob | undefined>((resolve, reject) => {
    const request = db.transaction(IMAGE_STORE, 'readonly').objectStore(IMAGE_STORE).get(key)
    request.onsuccess = () => resolve(request.result instanceof Blob ? request.result : undefined)
    request.onerror = () => reject(request.error ?? new Error('Could not load this character photo.'))
  })
}

function writeImageKey(db: IDBDatabase, key: string, blob: Blob): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(IMAGE_STORE, 'readwrite')
    transaction.objectStore(IMAGE_STORE).put(blob, key)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not save this character photo.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('Could not save this character photo.'))
  })
}

function canvas2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  try { return canvas.getContext('2d') } catch { return null }
}

function encodeCanvas(canvas: HTMLCanvasElement, type: string): Promise<Blob | undefined> {
  return new Promise<Blob | undefined>((resolve) => {
    let settled = false
    const finish = (blob: Blob | undefined): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(blob)
    }
    const timer = setTimeout(() => finish(undefined), THUMBNAIL_QUALITY_TIMEOUT_MS)
    try {
      canvas.toBlob(blob => finish(blob ?? undefined), type)
    } catch {
      finish(undefined)
    }
  })
}

/** Square center-crop downscale to 256×256 (step halving for large images); WebP first, PNG fallback. */
async function makeThumbnailBlob(source: Blob): Promise<Blob | undefined> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return undefined
  let bitmap: ImageBitmap | undefined
  try {
    bitmap = await createImageBitmap(source)
    const width = bitmap.width
    const height = bitmap.height
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return undefined
    let side = Math.floor(Math.min(width, height))
    let sourceX = Math.max(0, Math.floor((width - side) / 2))
    let sourceY = Math.max(0, Math.floor((height - side) / 2))
    let drawable: CanvasImageSource = bitmap
    while (side > THUMBNAIL_SIZE * 2) {
      const nextSide = Math.max(THUMBNAIL_SIZE, Math.floor(side / 2))
      const stepCanvas = document.createElement('canvas')
      stepCanvas.width = nextSide
      stepCanvas.height = nextSide
      const ctx = canvas2d(stepCanvas)
      if (ctx === null) return undefined
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(drawable, sourceX, sourceY, side, side, 0, 0, nextSide, nextSide)
      drawable = stepCanvas
      sourceX = 0
      sourceY = 0
      side = nextSide
    }
    const out = document.createElement('canvas')
    out.width = THUMBNAIL_SIZE
    out.height = THUMBNAIL_SIZE
    const outCtx = canvas2d(out)
    if (outCtx === null) return undefined
    outCtx.imageSmoothingEnabled = true
    outCtx.imageSmoothingQuality = 'high'
    outCtx.drawImage(drawable, sourceX, sourceY, side, side, 0, 0, THUMBNAIL_SIZE, THUMBNAIL_SIZE)
    return (await encodeCanvas(out, 'image/webp')) ?? (await encodeCanvas(out, 'image/png'))
  } catch {
    return undefined
  } finally {
    try { bitmap?.close() } catch { /* already closed or closed by browser */ }
  }
}

/** Read the cached thumbnail from the existing store, or lazily backfill `${ref}:thumb` from the full image. */
async function loadThumbnailBlob(reference: string): Promise<Blob | undefined> {
  const thumbKey = `${reference}:thumb`
  const db = await openDatabase()
  const cached = await readImageKey(db, thumbKey)
  if (cached !== undefined) return cached
  const full = await readImageKey(db, reference)
    ?? (alternateImageReference(reference) === undefined ? undefined : await readImageKey(db, alternateImageReference(reference)!))
  if (full === undefined) return undefined
  const thumb = await makeThumbnailBlob(full)
  if (thumb === undefined) return undefined
  try { await writeImageKey(db, thumbKey, thumb) } catch { /* caching to IndexedDB is best-effort */ }
  return thumb
}

function cachedThumbnailBlob(reference: string): Promise<Blob | undefined> {
  let pending = thumbnailCache.get(reference)
  if (pending === undefined) {
    pending = loadThumbnailBlob(reference).catch(() => undefined)
    thumbnailCache.set(reference, pending)
  }
  return pending
}

/** Resolve a downscaled thumbnail object URL for small avatars, falling back to the full image when unavailable. */
export function useCharacterThumbnail(reference: string | undefined): string | undefined {
  const fullImage = useCharacterImage(reference)
  const [thumbUrl, setThumbUrl] = useState<string | undefined>(undefined)
  useEffect(() => {
    let active = true
    let objectUrl: string | undefined
    setThumbUrl(undefined)
    if (reference !== undefined && isCharacterImageReference(reference)) {
      void cachedThumbnailBlob(reference).then(blob => {
        if (!active || blob === undefined) return
        objectUrl = URL.createObjectURL(blob)
        setThumbUrl(objectUrl)
      })
    }
    return () => {
      active = false
      if (objectUrl !== undefined) URL.revokeObjectURL(objectUrl)
    }
  }, [reference])
  return thumbUrl ?? fullImage
}
