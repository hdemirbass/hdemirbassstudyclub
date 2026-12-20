const MOOD_TAG = /\[mood:[a-z]+\]/giu
const LINE_EDGE_SPACES = /^[ \t]+|[ \t]+$/gmu

/** Tutor control tags are model metadata, not user-visible conversation prose. */
export function visibleAssistantText(text: string): string {
  return text.replace(MOOD_TAG, '').replace(LINE_EDGE_SPACES, '')
}
