import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { Button, IconDeliverDocRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './PracticeView.module.css'

/** Practice launcher icon for the global sidebar. */
export function PracticePanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconDeliverDocRegular size={size} />
}

/** Injected action for the root-panel shortcut. */
export interface PracticeShortcutInjected {
  readonly onOpen: () => void
}

/** Redirect the global-panel shortcut to the actual Session-bound practice view. */
export function PracticeShortcut({ onOpen, t }: PropsRuntime<'main'>
  & InjectFace<PracticeShortcutInjected> & PropsLocale<'examEngine'>): ReactNode {
  useEffect(() => { onOpen() }, [onOpen])
  return <section className={css.shortcutPage} aria-label={t('sidebar.title')}>
    <h1>{t('sidebar.title')}</h1>
    <p>{t('sidebar.description')}</p>
    <Button variant="primary" onClick={onOpen}>{t('sidebar.open')}</Button>
  </section>
}
