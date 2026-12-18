/** Session-specific replay of structured Study Stage tool results from the conversation event window. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'

export type StudyGraphFunction = 'sin' | 'cos' | 'square' | 'linear'
export type StudyBoardCommand =
  | { readonly kind: 'latex'; readonly value: string }
  | { readonly kind: 'draw'; readonly points: readonly { readonly x: number; readonly y: number }[] }
  | { readonly kind: 'graph'; readonly expression: StudyGraphFunction; readonly range: number }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Read only marker-owned tool results for this session; ordinary tool text is never interpreted as a command. */
export function studyBoardCommands(entries: readonly unknown[], sessionId: SessionId): readonly { readonly seq: number; readonly command: StudyBoardCommand }[] {
  const commands: { seq: number; command: StudyBoardCommand }[] = []
  for (const entry of entries) {
    if (!isRecord(entry) || entry.type !== 'event' || !isRecord(entry.event) || entry.event.type !== 'tool/result'
      || !isRecord(entry.event.data) || !isRecord(entry.event.data.message)) continue
    const content = entry.event.data.message.content
    if (!Array.isArray(content)) continue
    for (const block of content) {
      if (!isRecord(block) || block.type !== 'text' || typeof block.text !== 'string'
        || !block.text.startsWith('dsh-study-tool:v1:')) continue
      try {
        const value = JSON.parse(block.text.slice('dsh-study-tool:v1:'.length)) as Record<string, unknown>
        if (value.sessionId !== String(sessionId)) continue
        const seq = typeof entry.event.seq === 'number' ? entry.event.seq : commands.length
        if (value.kind === 'latex' && typeof value.value === 'string') commands.push({ seq, command: { kind: 'latex', value: value.value.slice(0, 1000) } })
        else if (value.kind === 'draw' && Array.isArray(value.points)) {
          const points = value.points.slice(0, 500).flatMap(point => {
            if (!isRecord(point) || typeof point.x !== 'number' || typeof point.y !== 'number'
              || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return []
            return [{ x: Math.max(0, Math.min(1, point.x)), y: Math.max(0, Math.min(1, point.y)) }]
          })
          if (points.length > 1) commands.push({ seq, command: { kind: 'draw', points } })
        } else if (value.kind === 'graph' && ['sin', 'cos', 'square', 'linear'].includes(String(value.expression))
          && typeof value.range === 'number' && Number.isFinite(value.range)) {
          commands.push({ seq, command: {
            kind: 'graph', expression: value.expression as StudyGraphFunction,
            range: Math.max(2, Math.min(20, value.range)),
          } })
        }
      } catch { /* Malformed markers stay ordinary tool output. */ }
    }
  }
  return commands
}
