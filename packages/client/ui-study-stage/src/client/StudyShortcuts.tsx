import { useEffect, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import {
  Button, IconDataOutlineRegular, IconEditOutlineRegular, IconListPenOutlineRegular,
  IconThinkOutlineRegular, IconUserOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { CharacterStudio } from './CharacterStudio.tsx'
import { readCharacterLibrary, subscribeCharacterLibrary } from './character-store.ts'
import css from './StudyStage.module.css'

/** Study Stage launcher icon shown in the global panel list. */
export function StudyStagePanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconThinkOutlineRegular size={size} />
}

/** Character Studio launcher icon shown in the global panel list. */
export function CharacterStudioPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconUserOutlineRegular size={size} />
}

/** Reading Desk launcher icon shown inside Study Tools. */
export function ReadingDeskPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconListPenOutlineRegular size={size} />
}

/** Whiteboard launcher icon shown inside Study Tools. */
export function WhiteboardPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconEditOutlineRegular size={size} />
}

/** Graphing Calculator launcher icon shown inside Study Tools. */
export function GraphingPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconDataOutlineRegular size={size} />
}

/** Props for a root-panel shortcut that opens a Session-bound Conversation View. */
export interface ConversationViewShortcutInjected {
  readonly label: string
  readonly description: string
  readonly onOpen: () => void
}

/** Brief panel state while the launcher routes to the selected Session's real View. */
export function ConversationViewShortcut({ label, description, onOpen, t }: PropsRuntime<'main'>
  & InjectFace<ConversationViewShortcutInjected> & PropsLocale<'studyStage'>): ReactNode {
  useEffect(() => { onOpen() }, [onOpen])
  return <section className={css.shortcutPage} aria-label={label}>
    <h1>{label}</h1><p>{description}</p>
    <Button variant="primary" onClick={onOpen}>{t('shortcut.open')}</Button>
  </section>
}

/** Full-page local character editor reached directly from the sidebar. */
export function CharacterStudioPage({ t }: PropsRuntime<'main'> & PropsLocale<'studyStage'>): ReactNode {
  const library = useSyncExternalStore(subscribeCharacterLibrary, readCharacterLibrary, readCharacterLibrary)
  return <CharacterStudio open onClose={() => {}} library={library} t={t} embedded />
}
