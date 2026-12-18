import { describe, expect, it } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { studyBoardCommands } from '../src/client/study-tool-events.ts'

const sessionId = 'session-study' as SessionId
function result(seq: number, text: string): unknown {
  return { type: 'event', event: { type: 'tool/result', seq, data: { message: { content: [{ type: 'text', text }] } } } }
}

describe('Study Stage structured tool result replay', () => {
  it('accepts only bounded commands marked for the current session', () => {
    const marker = 'dsh-study-tool:v1:'
    const commands = studyBoardCommands([
      result(1, `${marker}${JSON.stringify({ sessionId, kind: 'latex', value: '\\frac{1}{2}' })}`),
      result(2, `${marker}${JSON.stringify({ sessionId: 'another-session', kind: 'latex', value: 'ignored' })}`),
      result(3, `${marker}${JSON.stringify({ sessionId, kind: 'draw', points: [{ x: -1, y: 0.3 }, { x: 1.5, y: 0.8 }] })}`),
      result(4, `${marker}${JSON.stringify({ sessionId, kind: 'graph', expression: 'sin', range: 99 })}`),
      result(5, 'ordinary tool output'),
    ], sessionId)
    expect(commands).toEqual([
      { seq: 1, command: { kind: 'latex', value: '\\frac{1}{2}' } },
      { seq: 3, command: { kind: 'draw', points: [{ x: 0, y: 0.3 }, { x: 1, y: 0.8 }] } },
      { seq: 4, command: { kind: 'graph', expression: 'sin', range: 20 } },
    ])
  })

  it('ignores malformed payloads and invalid graphs or underspecified strokes', () => {
    const marker = 'dsh-study-tool:v1:'
    expect(studyBoardCommands([
      result(1, `${marker}{bad json`),
      result(2, `${marker}${JSON.stringify({ sessionId, kind: 'draw', points: [{ x: 0, y: 0 }] })}`),
      result(3, `${marker}${JSON.stringify({ sessionId, kind: 'graph', expression: 'arbitrary-code', range: 5 })}`),
    ], sessionId)).toEqual([])
  })
})
