/** Session event reads for the study stage's mood-aware assistant replies. */
import { parseMoodTags } from '../mood.ts'
import type { TutorMood } from '../characters.ts'

/** Minimal observable window the stage reads from a Session binding. */
export interface EventStore {
  getSnapshot(): { readonly entries: readonly unknown[]; readonly revision: number }
  subscribe(listener: () => void): () => void
}

/** Minimal locale face the stage reads to choose `en` or `tr` pack text. */
export interface LocaleStore {
  getSnapshot(): { readonly active: string }
  subscribe(listener: () => void): () => void
}

/** One visible assistant reply with its stripped mood tag. */
export interface StudyStageReply {
  readonly id: string
  readonly text: string
  readonly mood?: TutorMood
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isTextBlock(value: unknown): value is { type: 'text'; text: string } {
  return isRecord(value) && value.type === 'text' && typeof value.text === 'string'
}

function assistantText(entry: unknown): string | undefined {
  if (!isRecord(entry) || entry.type !== 'event') return undefined
  const event = entry.event
  if (!isRecord(event) || event.type !== 'assistant/message') return undefined
  const data = event.data
  if (!isRecord(data)) return undefined
  const message = data.message
  if (!isRecord(message) || !Array.isArray(message.content)) return undefined
  return message.content.filter(isTextBlock).map(block => block.text).join('')
}

/** Parse durable assistant messages into visible stage notes, dropping mood tags from the text. */
export function parseAssistantReplies(entries: readonly unknown[]): readonly StudyStageReply[] {
  const replies: StudyStageReply[] = []
  for (const [index, entry] of entries.entries()) {
    const raw = assistantText(entry)
    if (raw === undefined) continue
    const parsed = parseMoodTags(raw)
    if (parsed.text === '') continue
    const seq = isRecord(entry) && isRecord(entry.event) && typeof entry.event.seq === 'number'
      ? String(entry.event.seq)
      : String(index)
    replies.push({
      id: seq,
      text: parsed.text,
      ...parsed.mood === undefined ? {} : { mood: parsed.mood },
    })
  }
  return replies
}
