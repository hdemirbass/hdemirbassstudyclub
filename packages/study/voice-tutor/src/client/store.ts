/** Small session-scoped bridge between the Conversation trigger and the shell-level voice overlay. */
import type { InputActions } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

export interface VoiceReplyEvent {
  readonly type?: string
  readonly data?: unknown
  readonly seq?: number
}
export interface VoiceReplySource {
  subscribe(listener: () => void): () => void
  getSnapshot(): { readonly entries: readonly unknown[] }
}
export interface VoiceCallSnapshot {
  readonly open: boolean
  readonly sessionId?: SessionId
  readonly inputActions?: InputActions
  readonly replies?: VoiceReplySource
}

let snapshot: VoiceCallSnapshot = { open: false }
const attached = new Map<SessionId, Pick<VoiceCallSnapshot, 'inputActions' | 'replies'>>()
const listeners = new Set<() => void>()
function publish(next: VoiceCallSnapshot): void {
  snapshot = next
  for (const listener of [...listeners]) listener()
}

export const voiceCallStore = {
  getSnapshot: (): VoiceCallSnapshot => snapshot,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  attach: (sessionId: SessionId, inputActions: InputActions, replies: VoiceReplySource): void => {
    attached.set(sessionId, { inputActions, replies })
    if (snapshot.open && snapshot.sessionId !== sessionId) publish({ open: false, sessionId, inputActions, replies })
    else if (snapshot.sessionId === sessionId) publish({ ...snapshot, inputActions, replies })
    else if (!snapshot.open) publish({ ...snapshot, sessionId, inputActions, replies })
  },
  detach: (sessionId: SessionId): void => {
    attached.delete(sessionId)
    if (snapshot.sessionId === sessionId) publish({ open: false })
  },
  open: (sessionId?: SessionId): void => {
    const target = sessionId === undefined ? snapshot.sessionId : sessionId
    const binding = target === undefined ? undefined : attached.get(target)
    if (target === undefined || binding === undefined) return
    publish({ open: true, sessionId: target, ...binding })
  },
  close: (): void => { publish({ ...snapshot, open: false }) },
}
