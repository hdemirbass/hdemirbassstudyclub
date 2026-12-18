/** Browser entry: register the native study-stage Conversation View. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-workspace-files/remote'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { en, NS, tr, zh } from './locales.ts'
import { StudyStageView, type StudyStageViewInjected } from './StudyStageView.tsx'
import { CharacterSelector } from './CharacterSelector.tsx'
import { TutorHeroAvatar } from './TutorHeroAvatar.tsx'
import { TutorProfilePrompt } from './TutorProfilePrompt.tsx'
import { withCharacterErrorBoundary } from './CharacterErrorBoundary.tsx'
import {
  CharacterStudioPage, CharacterStudioPanelIcon, ConversationViewShortcut, StudyStagePanelIcon,
} from './StudyShortcuts.tsx'

const SafeStudyStageView = withCharacterErrorBoundary(StudyStageView)
const SafeCharacterSelector = withCharacterErrorBoundary(CharacterSelector)
const SafeTutorHeroAvatar = withCharacterErrorBoundary(TutorHeroAvatar)
const SafeTutorProfilePrompt = withCharacterErrorBoundary(TutorProfilePrompt)
const SafeCharacterStudioPage = withCharacterErrorBoundary(CharacterStudioPage)

export const inject = ['slots', 'sessions', 'locale', 'remote', 'remote.workspaceFiles', 'layout']
export type { StudyStageKey } from './locales.ts'
export type { StudyStageViewInjected } from './StudyStageView.tsx'

/** Register the stage dictionaries and its `conversation.view` tab. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, tr }), 'ui-study-stage: dictionaries')
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('conversation.view', () => ctx.slots.register({
    name: 'conversation.view',
    id: 'study-stage',
    order: 1,
    locale: NS,
    label: () => t('view.studyStage'),
    inject: (sessionId: SessionId): StudyStageViewInjected => {
      const binding = ctx.sessions.binding(sessionId)
      if (binding === undefined) throw new Error(`ui-study-stage: session "${sessionId}" is unavailable`)
      return { replies: binding.eventSource, locale: ctx.locale, workspaceFiles: ctx.remote.workspaceFiles }
    },
  }, SafeStudyStageView))
  ctx.slots.inject('conversation.header.leading', () => ctx.slots.register({
    name: 'conversation.header.leading', locale: NS,
  }, SafeCharacterSelector))
  ctx.slots.inject('conversation.hero.brand.mark', () => ctx.slots.register({
    name: 'conversation.hero.brand.mark',
  }, SafeTutorHeroAvatar))
  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left', id: 'study-tutor-profile', locale: NS,
  }, SafeTutorProfilePrompt))

  const openConversationView = (view: string): void => {
    ctx.layout.selectPanel('conversation' as MainPanelId)
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent('dsh:conversation-select-view', { detail: { view } }))
    }, 0)
  }
  const registerViewShortcut = (id: string, order: number, labelKey: 'shortcut.studyStage', icon: typeof StudyStagePanelIcon, view: string): void => {
    const label = (): string => t(labelKey)
    const onOpen = (): void => { openConversationView(view) }
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist', id: id as MainPanelId, order, locale: NS, label,
    }, icon))
    ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main', key: id as MainPanelId, locale: NS,
      inject: () => ({ label: label(), description: t('shortcut.description'), onOpen }),
    }, ConversationViewShortcut))
  }
  // Sidebar orders are ascending; these three product actions must precede the
  // fixed Plugins destination (order 0), immediately after New Session.
  registerViewShortcut('study-stage-launcher', -3, 'shortcut.studyStage', StudyStagePanelIcon, 'study-stage')
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: 'character-studio' as MainPanelId, order: -2, locale: NS,
    label: () => t('shortcut.characters'),
  }, CharacterStudioPanelIcon))
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: 'character-studio' as MainPanelId, locale: NS,
  }, SafeCharacterStudioPage))
}
