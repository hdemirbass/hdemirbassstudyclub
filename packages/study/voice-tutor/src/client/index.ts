/** Register the voice-call activity and its frame-wide Study Stage overlay. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-action-cards/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import { en, NS, tr, zh, type VoiceTutorKey } from './locales.ts'
import { VoiceCallActionCard, VoiceCallOverlay, VoiceCallTrigger, type VoiceCallTriggerInjected } from './VoiceCall.tsx'

export const inject = ['slots', 'locale', 'sessions', 'actionCards']

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { voiceTutor: VoiceTutorKey }
}

/** Install localized PTT controls and a shell-level call overlay for each active Conversation Session. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { en, tr, zh }), 'voice-tutor: locale')
  ctx.effect(() => ctx.actionCards.register({ action: 'voice_tutor_call', locale: NS, Body: VoiceCallActionCard }), 'voice-tutor: action-card body')
  ctx.slots.inject('conversation.input.activity', () => ctx.slots.register({
    name: 'conversation.input.activity', locale: NS, priority: -1,
    inject: (sessionId: SessionId): VoiceCallTriggerInjected => {
      const binding = ctx.sessions.binding(sessionId)
      if (binding === undefined) throw new Error(`voice-tutor: session "${sessionId}" is unavailable`)
      return { replies: binding.eventSource }
    },
  }, VoiceCallTrigger))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'voice-tutor.call', locale: NS,
  }, VoiceCallOverlay))
}
