/** Modular character-pack loader for the native study stage. */
import pack from './client/assets/characters/characters.json'

/** Canonical expression set; `explaining` is a legacy tag alias for `neutral`. */
export const TUTOR_MOODS = [
  'neutral', 'happy', 'sad', 'surprised', 'thinking', 'angry', 'confused', 'embarrassed',
  'amused', 'concerned', 'determined', 'disappointed', 'wry', 'reserved', 'smiling', 'gentle', 'joyful',
  'pleased', 'teasing', 'stern', 'annoyed', 'pouting', 'exasperated', 'puzzled', 'serious',
  'shy', 'flustered', 'alarmed', 'shocked',
] as const
export type TutorMood = typeof TUTOR_MOODS[number]

/** Product-language text carried by a character pack. */
export interface LocalizedText {
  readonly en: string
  readonly tr: string
  readonly zh: string
}

/** One original placeholder tutor persona and its customizable sprite slots. */
export interface CharacterPersona {
  readonly id: string
  readonly name: LocalizedText
  readonly role: LocalizedText
  readonly description: LocalizedText
  readonly accent: string
  readonly live2d?: string
  readonly fallbackSvg: string
  readonly sprites: Readonly<Partial<Record<TutorMood, string>>>
}

/** A customizable character pack: PNG/Live2D slots plus fallback SVG visuals. */
export interface CharacterPack {
  readonly id: string
  readonly version: number
  readonly moods: readonly TutorMood[]
  readonly defaultSingle: string
  readonly defaultDual: readonly [string, string]
  readonly personas: readonly CharacterPersona[]
}

/** Imported fallback SVG URLs, keyed by persona id and mood. */
export type SpriteAssets = Readonly<Record<string, Readonly<Partial<Record<TutorMood, string>>>>>

/** Resolved visual for one persona in one mood. */
export interface ResolvedSprite {
  readonly url: string
  readonly fallbackUrl: string
  readonly isFallback: boolean
  readonly live2d?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isLocalizedText(value: unknown): value is LocalizedText {
  return isRecord(value) && typeof value.en === 'string' && typeof value.tr === 'string' && typeof value.zh === 'string'
}

function isTutorMood(value: unknown): value is TutorMood {
  return typeof value === 'string' && (TUTOR_MOODS as readonly string[]).includes(value)
}

function isSpriteSlots(value: unknown): value is Readonly<Partial<Record<TutorMood, string>>> {
  if (!isRecord(value)) return false
  return Object.entries(value).every(([key, slot]) => isTutorMood(key) && typeof slot === 'string')
}

function isPersona(value: unknown): value is CharacterPersona {
  if (!isRecord(value)) return false
  return typeof value.id === 'string'
    && isLocalizedText(value.name)
    && isLocalizedText(value.role)
    && isLocalizedText(value.description)
    && typeof value.accent === 'string'
    && (value.live2d === undefined || typeof value.live2d === 'string')
    && typeof value.fallbackSvg === 'string'
    && isSpriteSlots(value.sprites)
}

/** Validate and return one character-pack configuration. */
export function loadCharacterPack(source: unknown = pack): CharacterPack {
  if (!isRecord(source)
    || typeof source.id !== 'string'
    || typeof source.version !== 'number'
    || !Array.isArray(source.moods)
    || !source.moods.every(isTutorMood)
    || typeof source.defaultSingle !== 'string'
    || !Array.isArray(source.defaultDual)
    || source.defaultDual.length !== 2
    || !source.defaultDual.every((id): id is string => typeof id === 'string')
    || !Array.isArray(source.personas)
    || source.personas.length < 1
    || source.personas.length > 20
    || !source.personas.every(isPersona)) {
    throw new Error('study-stage: invalid character pack')
  }
  return {
    id: source.id,
    version: source.version,
    moods: [...source.moods],
    defaultSingle: source.defaultSingle,
    defaultDual: [source.defaultDual[0]!, source.defaultDual[1]!],
    personas: [...source.personas],
  }
}

/** The shipped pack; a deployment may replace it through the loader's source argument. */
export const DEFAULT_CHARACTER_PACK = loadCharacterPack(pack)

/** Resolve a persona expression, falling back to its neutral/profile portrait. */
export function resolveCharacterSprite(
  persona: CharacterPersona,
  mood: TutorMood,
  assets: SpriteAssets,
): ResolvedSprite {
  const moodAssets = assets[persona.id]
  const fallbackUrl = moodAssets?.neutral ?? moodAssets?.[mood] ?? persona.fallbackSvg
  const url = persona.sprites[mood] ?? (mood === 'neutral' ? undefined : persona.sprites.neutral) ?? fallbackUrl
  return {
    url,
    fallbackUrl,
    isFallback: persona.sprites[mood] === undefined,
    ...persona.live2d === undefined ? {} : { live2d: persona.live2d },
  }
}
