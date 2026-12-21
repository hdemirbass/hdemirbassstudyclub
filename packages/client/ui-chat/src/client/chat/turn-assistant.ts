import type { AssistantBlock } from '../contract/snapshot.ts'
import { visibleAssistantText } from './visible-assistant-text.ts'

/**
 * Collect visible prose from one Assistant lifecycle.
 * @param blocks - Assistant content blocks.
 * @returns concatenated text blocks.
 */
export function assistantText(blocks: readonly AssistantBlock[]): string {
  return visibleAssistantText(blocks.flatMap(block => block.kind === 'text' ? [block.text] : []).join('')).trim()
}
