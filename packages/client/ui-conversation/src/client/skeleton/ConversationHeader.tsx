/** Resident unified 52px conversation header and Session-specific chrome. */
import { useSyncExternalStore } from 'react'
import clsx from 'clsx'
import {
  IconFullscreenOutlineRegular, IconPanelLeftOutlineRegular, IconSearchOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ConversationHeaderProps } from '../contract/slots.ts'
import { conversationPhase } from '../contract/snapshot.ts'
import { CONVERSATION_TITLEBAR_ACTION_EVENT, conversationShellView, type ConversationTitlebarAction } from '../view-navigation.ts'
import { DEFAULT_VIEW_ID } from '../view-selection.ts'
import css from './ConversationRoot.module.css'

/** Notify the owning Conversation plugin to run a window/sidebar chrome action. */
function emitTitlebarAction(action: ConversationTitlebarAction): void {
  window.dispatchEvent(new CustomEvent(CONVERSATION_TITLEBAR_ACTION_EVENT, { detail: { action } }))
}

/** Toggle native window fullscreen for the unified expand control. */
function toggleWindowFullscreen(): void {
  if (typeof document === 'undefined') return
  if (document.fullscreenElement !== null) {
    void document.exitFullscreen?.().catch(() => {})
    return
  }
  void document.documentElement.requestFullscreen?.().catch(() => {})
}

/**
 * Render the unified single-row conversation header. The left sidebar toggle and the
 * subtle Standard mode label sit on the left (the only visible Standard mode label;
 * AgentPresetLabel skips 'standard'), the session slot contributes view tabs and
 * session actions without a second stacked row, and search and Expand sit on the right.
 * @param props - Session sources, locale seat, and child slot render shares.
 * @returns The persistent 52px header row.
 */
export function ConversationHeader({ sessionId, useSession, useConversation, renderSlot, t }: ConversationHeaderProps) {
  const session = useSession(s => s)
  const conversation = useConversation(s => s)
  const shellViewId = useSyncExternalStore(
    conversationShellView.subscribe,
    () => {
      const snap = conversationShellView.getSnapshot()
      return sessionId !== undefined && snap.sessionId === sessionId ? snap.view : DEFAULT_VIEW_ID
    },
    () => DEFAULT_VIEW_ID,
  )
  const toolViewSelected = sessionId !== undefined && shellViewId !== DEFAULT_VIEW_ID
  const blank = !toolViewSelected && (session === undefined || conversation === undefined
    || (session.blank && conversationPhase(session, conversation) === 'blank'))
  return (
    <header className={clsx(css.header, blank && css.headerBlank)} data-window-drag>
      <div className={css.headerToolbarLeading}>
        <button
          type="button"
          className={css.headerIconButton}
          aria-label={t('header.toggleSidebar')}
          title={t('header.toggleSidebar')}
          onClick={() => { emitTitlebarAction('toggle-sidebar') }}
        >
          <IconPanelLeftOutlineRegular size={16} />
        </button>
        <span className={css.standardModeLabel}>{t('header.standardMode')}</span>
      </div>
      <div className={css.headerLeading} data-conversation-header-leading="">
        {renderSlot('conversation.header.leading', {})}
      </div>
      {sessionId === undefined
        ? <div className={css.titleRow} />
        : renderSlot('conversation.session.header', { hideChrome: blank })}
      <div className={css.headerTrailingBar}>
        <button
          type="button"
          className={css.headerIconButton}
          aria-label={t('header.search')}
          title={t('header.search')}
          onClick={() => { emitTitlebarAction('search') }}
        >
          <IconSearchOutlineRegular size={16} />
        </button>
        <button
          type="button"
          className={css.headerIconButton}
          aria-label={t('header.expand')}
          title={t('header.expand')}
          onClick={toggleWindowFullscreen}
        >
          <IconFullscreenOutlineRegular size={16} />
        </button>
      </div>
    </header>
  )
}
