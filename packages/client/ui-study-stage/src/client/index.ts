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
import { withCharacterErrorBoundary } from './CharacterErrorBoundary.tsx'
import {
  CharacterStudioPage, CharacterStudioPanelIcon, ConversationViewShortcut, GraphingPanelIcon,
  ReadingDeskPanelIcon, StudyStagePanelIcon, WhiteboardPanelIcon,
} from './StudyShortcuts.tsx'
import { requestStudyToolTab, STUDY_TOOL_TAB_EVENT, type StudyToolTabId } from './tool-navigation.ts'

const SafeStudyStageView = withCharacterErrorBoundary(StudyStageView)
const SafeCharacterSelector = withCharacterErrorBoundary(CharacterSelector)
const SafeTutorHeroAvatar = withCharacterErrorBoundary(TutorHeroAvatar)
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
  ctx.slots.inject('conversation.composer.tutor', () => ctx.slots.register({
    name: 'conversation.composer.tutor', locale: NS,
  }, SafeCharacterSelector))
  ctx.slots.inject('conversation.hero.brand.mark', () => ctx.slots.register({
    name: 'conversation.hero.brand.mark',
  }, SafeTutorHeroAvatar))
  const openConversationView = (view: string): void => {
    try { window.sessionStorage.setItem('dsh:pending-conversation-view', view) } catch { /* storage optional */ }
    ctx.layout.selectPanel(null)
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent('dsh:conversation-select-view', { detail: { view } }))
    }, 80)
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
  registerViewShortcut('study-stage-launcher', -4, 'shortcut.studyStage', StudyStagePanelIcon, 'study-stage')
  const registerStudyToolLauncher = (
    id: string, tab: StudyToolTabId, label: () => string, icon: typeof ReadingDeskPanelIcon, order: number,
  ): void => {
    const onOpen = (): void => {
      requestStudyToolTab(tab)
      openConversationView('study-stage')
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent(STUDY_TOOL_TAB_EVENT, { detail: { tab } }))
      }, 60)
    }
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist', id: id as MainPanelId, order, locale: NS, label,
    }, icon))
    ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main', key: id as MainPanelId, locale: NS,
      inject: () => ({ label: label(), description: t('shortcut.description'), onOpen }),
    }, ConversationViewShortcut))
  }
  registerStudyToolLauncher('study-reading-desk', 'reading', () => t('tools.reading'), ReadingDeskPanelIcon, -7)
  registerStudyToolLauncher('study-whiteboard', 'whiteboard', () => t('tools.whiteboard'), WhiteboardPanelIcon, -6)
  registerStudyToolLauncher('study-graphing', 'graph', () => t('tools.graph'), GraphingPanelIcon, -5)
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: 'character-studio' as MainPanelId, order: -2, locale: NS,
    label: () => t('shortcut.characters'),
  }, CharacterStudioPanelIcon))
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: 'character-studio' as MainPanelId, locale: NS,
  }, SafeCharacterStudioPage))
}
