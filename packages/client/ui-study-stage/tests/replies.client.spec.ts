import { describe, expect, it } from 'vitest'
import { parseAssistantReplies } from '../src/client/replies.ts'

function assistant(seq: number, text: string): unknown {
  return {
    type: 'event',
    event: {
      type: 'assistant/message',
      seq,
      data: { message: { content: [{ type: 'text', text }] } },
    },
  }
}

describe('study stage assistant replies', () => {
  it('keeps visible text, strips mood tags, and ignores non-assistant entries', () => {
    const replies = parseAssistantReplies([
      { type: 'event', event: { type: 'user/message', seq: 1, data: {} } },
      assistant(2, '[mood:explaining] Think about the denominator.'),
      assistant(3, '[mood:surprised] Now check the edge case.'),
      { type: 'transient', event: { type: 'assistant/delta' } },
    ])
    expect(replies).toEqual([
      { id: '2', text: 'Think about the denominator.', mood: 'neutral' },
      { id: '3', text: 'Now check the edge case.', mood: 'surprised' },
    ])
  })
})
