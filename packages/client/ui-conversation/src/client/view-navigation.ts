/** Event bridge for shell-owned launchers that select a registered Conversation View. */
export const CONVERSATION_VIEW_SELECTION_EVENT = 'dsh:conversation-select-view'

/** Event bridge for unified titlebar chrome buttons handled by the Conversation plugin. */
export const CONVERSATION_TITLEBAR_ACTION_EVENT = 'dsh:conversation-titlebar-action'

/** Actions emitted by unified titlebar utility icons. */
export type ConversationTitlebarAction = 'toggle-sidebar' | 'search'

const PENDING_VIEW_KEY = 'dsh:pending-conversation-view'

/**
 * Queue a Conversation View to activate once the Session view tree mounts.
 * @param view - Registered `conversation.view` id to activate next.
 */
export function queueConversationView(view: string): void {
  try {
    window.sessionStorage.setItem(PENDING_VIEW_KEY, view)
  } catch {
    // Session storage can be unavailable in embedded or privacy-restricted windows.
  }
}

/**
 * Read and remove the queued Conversation View, if one was requested.
 * @returns The queued `conversation.view` id, or undefined when none is pending.
 */
export function consumeQueuedConversationView(): string | undefined {
  try {
    const value = window.sessionStorage.getItem(PENDING_VIEW_KEY)
    if (value !== null) window.sessionStorage.removeItem(PENDING_VIEW_KEY)
    return value ?? undefined
  } catch {
    return undefined
  }
}

/**
 * Drop any queued Conversation View once a live selection event fulfills it.
 */
export function clearQueuedConversationView(): void {
  try {
    window.sessionStorage.removeItem(PENDING_VIEW_KEY)
  } catch {
    // Session storage is optional.
  }
}

interface ShellViewSnapshot {
  readonly sessionId: string | undefined
  readonly view: string
}

let shellViewSnapshot: ShellViewSnapshot = { sessionId: undefined, view: 'chat' }
const shellViewListeners = new Set<() => void>()

/** Selected View id published for the mounted Session's Conversation shell. */
export const conversationShellView = {
  getSnapshot: (): ShellViewSnapshot => shellViewSnapshot,
  subscribe: (listener: () => void): (() => void) => {
    shellViewListeners.add(listener)
    return () => { shellViewListeners.delete(listener) }
  },
}

/**
 * Publish the selected Conversation View so the shell can leave the blank Hero for non-Chat views.
 * @param sessionId - Session owning the selection.
 * @param view - Selected Conversation View id.
 */
export function publishShellView(sessionId: string, view: string): void {
  if (shellViewSnapshot.sessionId === sessionId && shellViewSnapshot.view === view) return
  shellViewSnapshot = { sessionId, view }
  for (const listener of shellViewListeners) listener()
}

/**
 * Clear a published shell View selection when its Session outlet unmounts.
 * @param sessionId - Session whose outlet is unmounting.
 */
export function clearShellView(sessionId: string): void {
  if (shellViewSnapshot.sessionId !== sessionId) return
  shellViewSnapshot = { sessionId: undefined, view: 'chat' }
  for (const listener of shellViewListeners) listener()
}
