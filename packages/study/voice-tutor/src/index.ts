/** Register the optional voice-call action card and its model-facing instruction. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-action-cards'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { z } from 'zod'

export const name = 'voice-tutor'
export const inject = ['actionCards', 'systemPrompt']
const ACTION = 'voice_tutor_call'

/** Offer a local call overlay when the learner asks to talk or hear the tutor; never auto-start microphone/audio. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.actionCards.register({
    action: ACTION,
    details: z.object({}).strict(),
    verbs: {},
    statusGuidance: 'The learner opened the local voice tutor overlay.',
    async act() { return { status: 'refused', reason: 'This local voice action has no Host-side operation.' } },
  }), 'voice-tutor: action card')
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'voice-tutor: call guidance', order: 180,
    text: `When the learner asks for a voice call or asks to hear your latest answer aloud, offer a \`voice_tutor_call\` action card at the end of the reply. Use an empty details object. Never claim that audio has already played, and never imply microphone capture starts without the learner's explicit press.`,
    interpolate: false,
  }), 'voice-tutor: model guidance')
}
