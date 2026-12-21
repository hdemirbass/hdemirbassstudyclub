import { useEffect, useSyncExternalStore } from 'react'
import type { ConversationSlotProps } from '../contract/slots.ts'
import { conversationPhase } from '../contract/snapshot.ts'
import {
  CONVERSATION_VIEW_SELECTION_EVENT, conversationShellView, queueConversationView,
} from '../view-navigation.ts'
import { DEFAULT_VIEW_ID } from '../view-selection.ts'
import { ConversationWidthControls } from './ConversationWidthControls.tsx'
import css from './ConversationRoot.module.css'

const CONTENT_SLOTS = { widthControls: ConversationWidthControls }

/**
 * Render the existing main Conversation frame around the extracted content.
 * @param props - the original `main.conversation` Slot props.
 * @returns the unchanged root, Header, content, and width-control subtree.
 */
export function ConversationMainPanel(props: ConversationSlotProps) {
  const { sessionId, useSession, useSessions, useConversation, renderSlot, renderFactorySlot, openWorkspace, startSession } = props
  const shellViewId = useSyncExternalStore(
    conversationShellView.subscribe,
    () => {
      const snap = conversationShellView.getSnapshot()
      return sessionId !== undefined && snap.sessionId === sessionId ? snap.view : DEFAULT_VIEW_ID
    },
    () => DEFAULT_VIEW_ID,
  )
  const toolViewSelected = sessionId !== undefined && shellViewId !== DEFAULT_VIEW_ID

  // Launchers that select a study view while no Session exists yet open a blank Session first.
  useEffect(() => {
    const onViewRequest = (event: Event): void => {
      const requested = (event as CustomEvent<{ view?: unknown }>).detail?.view
      if (typeof requested !== 'string' || sessionId !== undefined) return
      queueConversationView(requested)
      if (requested !== DEFAULT_VIEW_ID) startSession?.()
    }
    window.addEventListener(CONVERSATION_VIEW_SELECTION_EVENT, onViewRequest)
    return () => { window.removeEventListener(CONVERSATION_VIEW_SELECTION_EVENT, onViewRequest) }
  }, [sessionId, startSession])

  // When a session-less launcher had already queued a view, start a Session on arrival.
  useEffect(() => {
    if (sessionId !== undefined) return
    let pending = false
    try { pending = window.sessionStorage.getItem('dsh:pending-conversation-view') !== null } catch { pending = false }
    if (pending) startSession?.()
  }, [sessionId, startSession])
  const session = useSession(s => s)
  const conversation = useConversation(s => s)
  const shellPhase = session === undefined || conversation === undefined
    ? 'blank'
    : conversationPhase(session, conversation)
  const openState = session?.openState
  const summaryBlank = useSessions(s => sessionId === undefined ? undefined : s.byId[sessionId]?.blank)

  // While a session is still replaying (loading + blank) the hero/docked
  // choice is unknowable — render the composer hidden instead of flashing
  // the centered hero and snapping to the docked bar (or vice versa).
  // Exemption: a session the list summary already proves blank can only
  // land on the hero, so hiding would blank the column for the whole
  // history round-trip (the startup auto-selection flash) for nothing.
  // The exemption is deliberately open-state-wide, not loading-only: a
  // summary-blank session is the hero before its open starts (`cold`) and
  // after one fails (`error`) for the same reason — there is no history.
  const settling = sessionId !== undefined && shellPhase === 'blank' && openState === 'loading' && summaryBlank !== true
  const hero = !toolViewSelected && (sessionId === undefined
    || (shellPhase === 'blank' && (openState === 'open' || summaryBlank === true)))
  const phase = toolViewSelected ? 'active' : settling ? 'settling' : hero ? 'hero' : 'active'

  return (
    <div className={css.root} data-phase={phase}>
      {renderSlot('conversation.header', {})}
      {renderFactorySlot('conversation.content', {
        variant: 'main',
        phase,
        hero,
        onWorkspaceSelected: openWorkspace,
      }, {
        slots: CONTENT_SLOTS,
      })}
    </div>
  )
}
