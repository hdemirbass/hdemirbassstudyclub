// @vitest-environment jsdom

import { describe, expect, it } from 'vitest'
import { mergeTurnRailItems } from '../src/client/chat/turn-rail-items.ts'
import { assistantText } from '../src/client/chat/turn-assistant.ts'
import { visibleAssistantText } from '../src/client/chat/visible-assistant-text.ts'
import type { AssistantBlock, TurnNavigationItem } from '../src/client/contract/snapshot.ts'

describe('turn-rail hover preview mood stripping', () => {
  it('strips [mood:...] tags from loaded and outline prompt/response previews and tidies leftover spaces', () => {
    const loaded: TurnNavigationItem[] = [
      { turn: 1, anchorKey: 'a1', prompt: '[mood:happy]  Help me review', response: '[mood:thinking] Let us start [mood:happy]' },
      { turn: 2, anchorKey: 'a2', prompt: 'Plain prompt', response: 'Plain response' },
    ]
    const outline = [
      { turn: 3, seq: 12, prompt: '[MOOD:Shy] Outline ask [mood:gentle]', response: '  Answer [mood:wry] text  ' },
      { turn: 4, seq: 20, prompt: 'untouched', response: 'unchanged' },
    ]
    expect(mergeTurnRailItems(loaded, outline)).toEqual([
      { turn: 1, prompt: 'Help me review', response: 'Let us start', anchor: { kind: 'loaded', key: 'a1' } },
      { turn: 2, prompt: 'Plain prompt', response: 'Plain response', anchor: { kind: 'loaded', key: 'a2' } },
      { turn: 3, prompt: 'Outline ask', response: 'Answer text', anchor: { kind: 'unloaded', seq: 12 } },
      { turn: 4, prompt: 'untouched', response: 'unchanged', anchor: { kind: 'unloaded', seq: 20 } },
    ])
  })

  it('reduces a tag-only preview to an empty string so the rail falls back to its turn label', () => {
    const [item] = mergeTurnRailItems([], [{ turn: 5, seq: 30, prompt: '[mood:shy]', response: '[mood:neutral]' }])
    expect(item?.prompt).toBe('')
    expect(item?.response).toBe('')
  })

  it('strips every canonical mood tag from assistant prose for copy/actions via assistantText', () => {
    const blocks: AssistantBlock[] = [
      { kind: 'text', text: '[mood:disappointed] Try the denominator again.\n' } as unknown as AssistantBlock,
      { kind: 'text', text: '[mood:happy] Next step [mood:joyful]' } as unknown as AssistantBlock,
    ]
    expect(visibleAssistantText('[mood:happy] Clean line\n[mood:serious] Second line'))
      .toBe('Clean line\nSecond line')
    expect(assistantText(blocks)).toBe('Try the denominator again.\nNext step')
  })
})
