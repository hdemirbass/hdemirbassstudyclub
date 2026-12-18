import { TUTOR_MOODS, type TutorMood } from './characters.ts'

/** Normalize supported legacy aliases before validating an assistant mood tag. */
export function normalizeTutorMood(value: string): TutorMood | undefined {
  const normalized = value.toLowerCase()
  const candidate = normalized === 'embrassed' ? 'embarrassed' : normalized === 'explaining' ? 'neutral' : normalized
  return (TUTOR_MOODS as readonly string[]).includes(candidate) ? candidate as TutorMood : undefined
}

/** Narrow a lower-case tag value to a supported tutor mood. */
export function isTutorMood(value: string): value is TutorMood {
  return normalizeTutorMood(value) !== undefined
}
