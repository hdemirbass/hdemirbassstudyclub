import type { AssistantBlock } from '../contract/snapshot.ts'

/**
 * Collect visible prose from one Assistant lifecycle.
 * @param blocks - Assistant content blocks.
 * @returns concatenated text blocks.
 */
export function assistantText(blocks: readonly AssistantBlock[]): string {
  return blocks.flatMap(block => block.kind === 'text' ? [block.text] : []).join('').replace(/\\[mood:(?:neutral|happy|sad|surprised|thinking|angry|confused|embarrassed|amused|concerned|determined|disappointed|wry|reserved|smiling|gentle|joyful|pleased|teasing|stern|annoyed|pouting|exasperated|puzzled|serious|shy|flustered|alarmed|shocked)\\]/gi, '').trim()
}
